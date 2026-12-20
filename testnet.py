"""Testnet-only transparent transfer adapter. No keys, no mainnet endpoints."""
import base64
import hashlib
import struct
from payments import BASE58, valid_address

# Public Zcash Foundation Testnet lightwalletd; TLS only, no fallback to mainnet.
TARGET='testnet.lwd.zfnd.org:443'
SERVICE='/cash.z.wallet.sdk.rpc.CompactTxStreamer/'
MAX_VALUE=2_100_000_000_000_000
INTERNAL_SCAN=10
class TestnetError(ValueError):pass

def var(n):
    out=bytearray()
    while n>=128:out.append((n&127)|128);n>>=7
    out.append(n)
    return bytes(out)
def fnum(f,n):return var(f*8)+var(n)
def fbytes(f,b):
    if isinstance(b,str):b=b.encode('ascii')
    return var(f*8+2)+var(len(b))+b
class Reader:
    def __init__(self,b):self.b=b;self.at=0
    def take(self,n):
        if n<0 or self.at+n>len(self.b):raise TestnetError('Неполные данные.')
        x=self.b[self.at:self.at+n];self.at+=n;return x
    def var(self):
        n=0
        for i in range(10):
            b=self.take(1)[0];n|=(b&127)<<(7*i)
            if b<128:return n
        raise TestnetError('Некорректное число.')
    def compact(self):
        b=self.take(1)[0]
        if b<253:return b
        n=int.from_bytes(self.take({253:2,254:4,255:8}[b]),'little')
        if n<{253:253,254:65536,255:4294967296}[b]:raise TestnetError('Неканонический CompactSize.')
        return n
    def done(self):return self.at==len(self.b)
def fields(b):
    r=Reader(b);out={}
    while not r.done():
        t=r.var();f,w=t>>3,t&7
        if f<1:raise TestnetError('Некорректный protobuf.')
        if w==0:x=r.var()
        elif w==2:x=r.take(r.var())
        elif w in (1,5):r.take(8 if w==1 else 4);continue
        else:raise TestnetError('Некорректный protobuf.')
        out.setdefault(f,[]).append(x)
    return out
def first(m,f,default=None):return m.get(f,[default])[0]

def transparent_address(a):
    return isinstance(a,str) and a.startswith(('tm','t2')) and valid_address(a,'testnet')
def address_script(a):
    if not transparent_address(a):raise TestnetError('Нужен прозрачный адрес Testnet.')
    n=0
    for c in a:n=n*58+BASE58.index(c)
    raw=n.to_bytes((n.bit_length()+7)//8,'big');h=raw[2:22]
    return b'\x76\xa9\x14'+h+b'\x88\xac' if a.startswith('tm') else b'\xa9\x14'+h+b'\x87'
def checked_int(v,lo,hi):
    if type(v) is not int or not lo<=v<=hi:raise TestnetError('Некорректные данные Testnet.')
    return v

class Lightwallet:
    def __init__(self,target=TARGET):
        if target!=TARGET:raise TestnetError('Разрешён только фиксированный Testnet сервер.')
        self.target=target
    def __enter__(self):
        import grpc
        self.grpc=grpc
        self.channel=grpc.secure_channel(self.target,grpc.ssl_channel_credentials(),options=[('grpc.max_receive_message_length',8*1024*1024)])
        return self
    def __exit__(self,*args):self.channel.close()
    def call(self,method,request=b''):
        try:return fields(self.channel.unary_unary(SERVICE+method)(request,timeout=20))
        except self.grpc.RpcError as exc:raise TestnetError('Testnet lightwalletd: '+exc.code().name+'. Проверьте сеть.') from None
    def height(self):
        m=self.call('GetLightdInfo')
        chains=[x.decode('ascii','ignore').strip().lower() for vals in m.values() for x in vals if isinstance(x,bytes)]
        # Reject missing, mixed or mainnet chain declarations.
        if (set(chains)&{'main','test'})!={'test'}:raise TestnetError('Сервер не подтвердил Testnet.')
        return checked_int(first(self.call('GetLatestBlock'),1),1,100_000_000)
    def utxos_many(self,sources,tip):
        # The public Testnet node receives only explicitly consented addresses.
        # Preserve the wallet-derived scope/index for each returned outpoint.
        if not 1<=len(sources)<=INTERNAL_SCAN+1:raise TestnetError('Некорректные адреса поиска UTXO.')
        allowed={}
        for source in sources:
            address=source['address'];scope=source['scope'];index=source['address_index']
            if not transparent_address(address) or not address.startswith('tm') or scope not in ('external','internal'):raise TestnetError('Нужен Testnet P2PKH адрес tm…')
            checked_int(index,0,INTERNAL_SCAN-1 if scope=='internal' else 2**31-1)
            if address.encode('ascii') in allowed:raise TestnetError('Некорректные адреса поиска UTXO.')
            allowed[address.encode('ascii')]=source
        m=self.call('GetAddressUtxos',b''.join(fbytes(1,a) for a in allowed));out=[];seen=set()
        for raw in m.get(1,[]):
            if not isinstance(raw,bytes):raise TestnetError('Некорректный UTXO.')
            u=fields(raw);tx=first(u,1);i=checked_int(first(u,2,0),0,2**32-1);value=checked_int(first(u,4),0,MAX_VALUE);h=checked_int(first(u,5),1,tip);address=first(u,6)
            if not isinstance(tx,bytes) or len(tx)!=32 or not isinstance(address,bytes) or address not in allowed:raise TestnetError('UTXO другого адреса.')
            txid=tx[::-1].hex();k=(txid,i)
            if k in seen:raise TestnetError('Повторный UTXO.')
            seen.add(k)
            if value:out.append({**allowed[address],'txid':txid,'index':i,'value':value,'height':h})
        if len(out)>100 or sum(x['value'] for x in out)>MAX_VALUE:raise TestnetError('Слишком много UTXO для тестовой версии.')
        return out
    def utxos(self,source,index,tip):
        return self.utxos_many([{'address':source,'scope':'external','address_index':index}],tip)
    def unused(self,address,tip):
        if not transparent_address(address):raise TestnetError('Некорректный адрес сдачи.')
        start=fnum(1,1);end=fnum(1,tip);request=fbytes(1,address)+fbytes(2,fbytes(1,start)+fbytes(2,end))
        stream=self.channel.unary_stream(SERVICE+'GetTaddressTransactions')(request,timeout=20)
        try:
            for _ in stream:return False
            return True
        except self.grpc.RpcError as exc:raise TestnetError('Не удалось проверить историю адреса сдачи: '+exc.code().name) from None
        finally:stream.cancel()
    def snapshot(self,source,index,candidates):
        tip=self.height()
        sources=[{'address':source,'scope':'external','address_index':index}]+[
            {'address':c['address'],'scope':'internal','address_index':c['index']} for c in candidates]
        utxos=self.utxos_many(sources,tip)
        if not utxos:raise TestnetError('Нет подтверждённых Testnet UTXO на текущем и проверенных внутренних адресах.')
        funded={u['address'] for u in utxos}
        for candidate in sorted(candidates,key=lambda c:c['index']):
            if candidate['address'] not in funded and self.unused(candidate['address'],tip):
                return {'tip':tip,'utxos':utxos,'change':candidate}
        raise TestnetError('Не найден свободный внутренний адрес сдачи.')
    def transaction_status(self,txid):
        # TxFilter.hash uses internal (little-endian) bytes, not display hex.
        import re
        if not isinstance(txid,str) or not re.fullmatch(r'[0-9a-f]{64}',txid):
            raise TestnetError('Некорректный TXID.')
        tip=self.height()  # fixed TLS endpoint; verifies Testnet before lookup
        try:
            response=self.channel.unary_unary(SERVICE+'GetTransaction')(
                fbytes(3,bytes.fromhex(txid)[::-1]),timeout=20)
            m=fields(response)
        except self.grpc.RpcError as exc:
            if exc.code()==self.grpc.StatusCode.NOT_FOUND:
                return {'txid':txid,'status':'not_found','confirmations':None,'block_height':None,'tip':tip}
            raise TestnetError('Не удалось проверить Testnet TXID: '+exc.code().name+'.') from None
        raw=first(m,1);height=first(m,2,0)
        if not isinstance(raw,bytes) or not 20<len(raw)<=8*1024*1024 or type(height) is not int:
            raise TestnetError('Узел вернул неполные данные транзакции.')
        # lightwallet-protocol RawTransaction.height sentinel values:
        # 0 = mempool; uint64 max = mined on a non-best-chain fork.
        if height==0:status,confirmations,block='mempool',0,None
        elif height==2**64-1:status,confirmations,block='fork',0,None
        elif 1<=height<=tip:status,confirmations,block='confirmed',tip-height+1,height
        else:
            raise TestnetError('Высота транзакции не согласуется с высотой Testnet; повторите проверку.')
        return {'txid':txid,'status':status,'confirmations':confirmations,'block_height':block,'tip':tip}
    def send(self,raw):
        # No retries: a lost response may mean the transaction was already accepted.
        try:
            b=self.channel.unary_unary(SERVICE+'SendTransaction')(fbytes(1,raw),timeout=45)
            m=fields(b);code=first(m,1,0)
            if code!=0:raise TestnetError('Testnet узел отклонил транзакцию (код '+str(code)+').')
        except self.grpc.RpcError as exc:raise TestnetError('Результат отправки неизвестен: '+exc.code().name+'. Не повторяйте автоматически; проверьте txid.') from None
        return True

def validate_signed(raw,snapshot,recipient,amount,fee,tip):
    """Independently check transparent-only v5 wire data against authorized snapshot."""
    if not isinstance(raw,bytes) or not 30<len(raw)<=100_000:raise TestnetError('Некорректная длина подписанной транзакции.')
    r=Reader(raw)
    version,group,branch,locktime,expiry=struct.unpack('<IIIII',r.take(20))
    if version!=0x80000005 or group!=0x26A7270A:raise TestnetError('Эта версия поддерживает только прозрачную v5 транзакцию.')
    # zcore targets snapshot.tip + 1. Its standard expiry delta is 40 blocks
    # before NU7 and 120 from NU7 onward (including NU8's transparent v5).
    # Check against the immutable, authorized snapshot, not a rolling cap on
    # the latest tip. A future or expired transaction must still be rejected.
    planned_tip=checked_int(snapshot['tip'],1,100_000_000)
    checked_int(tip,1,100_000_000)
    if tip<planned_tip:
        raise TestnetError(f'Узел Testnet отстаёт от плана: узел {tip}, план {planned_tip}. Подготовьте новый план.')
    if expiry<=tip:
        raise TestnetError(f'Транзакция истекла: срок {expiry}, высота Testnet {tip}. Подготовьте новый план.')
    expected_expiry=planned_tip+(121 if branch in (0x77190AD9,0x42E13092) else 41)
    if expiry!=expected_expiry:
        raise TestnetError(f'Срок не соответствует плану Testnet: план {planned_tip}, срок {expiry}, ожидается {expected_expiry}.')
    count=r.compact()
    if not 1<=count<=100:raise TestnetError('Некорректное число входов.')
    available={(u['txid'],u['index']):u['value'] for u in snapshot['utxos']}
    seen=set();total=0
    for _ in range(count):
        key=(r.take(32)[::-1].hex(),int.from_bytes(r.take(4),'little'))
        if key in seen or key not in available:raise TestnetError('Вход не входит в проверенный снимок.')
        seen.add(key);total+=available[key]
        n=r.compact()
        if not 1<=n<=1024:raise TestnetError('Нет стандартной подписи входа.')
        r.take(n);r.take(4)
    outputs=r.compact()
    if not 1<=outputs<=2:raise TestnetError('Разрешены только получатель и сдача.')
    got={}
    for _ in range(outputs):
        value=int.from_bytes(r.take(8),'little');n=r.compact()
        if n not in (23,25) or not 0<value<=MAX_VALUE:raise TestnetError('Некорректный прозрачный выход.')
        script=r.take(n)
        if script in got:raise TestnetError('Повторный выход.')
        got[script]=value
    # No Sapling spends, Sapling outputs or Orchard actions; no further bytes.
    if r.take(3)!=b'\x00\x00\x00' or not r.done():raise TestnetError('Разрешена только прозрачная транзакция без shielded-частей.')
    change=total-amount-fee
    ds=address_script(recipient);cs=address_script(snapshot['change']['address'])
    if ds==cs or change<0:raise TestnetError('Некорректная сдача.')
    expected={ds:amount}
    if change:expected[cs]=change
    if got!=expected:raise TestnetError('Сумма, комиссия или получатели отличаются от подтверждённых.')
    return seen,expiry

class TransferFlow:
    """Server-side ephemeral plans, bound to current authenticated session and biometric completion."""
    def __init__(self,factory,clock):
        import threading
        self.factory=factory;self.clock=clock;self.lock=threading.RLock();self.records={}
    def clear(self,owner):
        with self.lock:
            self.records={k:v for k,v in self.records.items() if v['owner']!=owner}
    def get(self,id,owner,phases):
        with self.lock:
            r=self.records.get(id)
            if not r or r['owner']!=owner or r['until']<=self.clock() or r['phase'] not in phases:
                raise TestnetError('План не существует, использован или истёк. Подготовьте новый.')
            return r
    def prepare(self,owner,fp,source,index,candidates,recipient,amount):
        import secrets
        if not source.startswith('tm') or not transparent_address(source) or not transparent_address(recipient) or source==recipient:raise TestnetError('Поддерживаются разные прозрачные Testnet адреса.')
        checked_int(index,0,2**31-1)
        if not 1<=len(candidates)<=INTERNAL_SCAN or len({c['address'] for c in candidates})!=len(candidates) or len({c['index'] for c in candidates})!=len(candidates):raise TestnetError('Некорректные адреса сдачи.')
        for c in candidates:
            checked_int(c['index'],0,INTERNAL_SCAN-1)
            if not c['address'].startswith('tm') or not transparent_address(c['address']) or c['address'] in (source,recipient):raise TestnetError('Некорректный адрес сдачи.')
        with self.factory() as client:snapshot=client.snapshot(source,index,candidates)
        if sum(u['value'] for u in snapshot['utxos'])<amount:raise TestnetError('Недостаточно тестовых средств.')
        plan=secrets.token_urlsafe(32)
        with self.lock:
            self.records={k:v for k,v in self.records.items() if v['until']>self.clock() and v['owner']!=owner}
            self.records[plan]={'owner':owner,'fp':fp,'source':source,'index':index,'recipient':recipient,'amount':amount,'snapshot':snapshot,'until':self.clock()+300,'phase':'prepared'}
        return {'plan_id':plan,'snapshot':snapshot}
    def start(self,id,owner,recipient,amount,fee):
        with self.lock:
            r=self.get(id,owner,('prepared','challenging'))
            checked_int(fee,1,100_000)
            if r['recipient']!=recipient or r['amount']!=amount or sum(u['value'] for u in r['snapshot']['utxos'])<amount+fee:raise TestnetError('Данные плана изменились или недостаточно средств.')
            r['phase']='challenging';r['fee']=fee
        return r
    def confirm(self,id,owner):
        with self.lock:
            r=self.get(id,owner,('challenging',));r['phase']='authorized';return r
    def signing(self,id,owner):
        with self.lock:
            r=self.get(id,owner,('authorized',));r['phase']='signing';return r
    def broadcast(self,id,owner,raw64,still_authorized):
        import binascii
        try:raw=base64.b64decode(raw64,validate=True)
        except (ValueError,binascii.Error):raise TestnetError('Некорректная подписанная транзакция.') from None
        with self.lock:
            r=self.get(id,owner,('signing',));r['phase']='used'
        # No retry on an uncertain network result, even if the client repeats the request.
        if not still_authorized(r):raise TestnetError('Сессия или привязка завершена.')
        with self.factory() as client:
            tip=client.height()
            seen,expiry=validate_signed(raw,r['snapshot'],r['recipient'],r['amount'],r['fee'],tip)
            old={(x['txid'],x['index']):x for x in r['snapshot']['utxos']}
            # Re-query every actually spent address, not only the external one.
            sources={old[k]['address']:{f:old[k][f] for f in ('address','scope','address_index')} for k in seen}
            live=client.utxos_many(list(sources.values()),tip)
            current={(x['txid'],x['index']):x for x in live}
            if any(k not in current or any(current[k][f]!=old[k][f] for f in ('value','address','scope','address_index')) for k in seen):raise TestnetError('Один из выбранных UTXO больше недоступен.')
            if not client.unused(r['snapshot']['change']['address'],tip):raise TestnetError('Адрес сдачи уже использован; нужен новый план.')
            if not still_authorized(r):raise TestnetError('Сессия или привязка завершена.')
            client.send(raw)
        return {'submitted':True,'network':'testnet'}
