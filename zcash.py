"""Optional real read-only zcashd RPC, testnet only. No spending methods."""
import base64, json, os, urllib.request, urllib.error
from decimal import Decimal
from pathlib import Path

class ZcashError(Exception):
    pass

class Zcash:
    def __init__(self, path):
        self.path = Path(path)

    def configured(self):
        return self.path.is_file()

    def read(self):
        if not self.configured():
            return {'mode':'demo','network':'simulation','height':None,'address':'Демонстрационные данные','received':'1.25000000','transactions':[{'txid':'demo-example-01','amount':'1.00000000','confirmations':12},{'txid':'demo-example-02','amount':'0.25000000','confirmations':6}]}
        try:
            cfg = json.loads(self.path.read_text(encoding='utf-8'))
            port = int(cfg.get('port',18232))
            if not 1 <= port <= 65535:
                raise ValueError()
            address = cfg['address']
            if not isinstance(address,str) or not address.startswith('ztestsapling'):
                raise ValueError()
            user, password = cfg['rpcuser'], cfg['rpcpassword']
            auth = base64.b64encode(f'{user}:{password}'.encode()).decode()
        except (ValueError, KeyError, TypeError, OSError):
            raise ZcashError('Проверьте конфигурацию zcash.local.json (только testnet Sapling).') from None
        # Ignore proxy environment; requests never leave loopback. No redirect.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self,*args,**kwargs):
                return None
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
        def rpc(method,params):
            if method not in {'getblockchaininfo','z_listreceivedbyaddress'}:
                raise ZcashError('RPC не разрешён.')
            body=json.dumps({'jsonrpc':'1.0','id':'zface','method':method,'params':params}).encode()
            req=urllib.request.Request(f'http://127.0.0.1:{port}/',data=body,headers={'Authorization':'Basic '+auth,'Content-Type':'application/json'})
            try:
                with opener.open(req,timeout=8) as response:
                    raw=response.read(5_000_001)
                if len(raw)>5_000_000: raise ValueError()
                obj=json.loads(raw,parse_float=Decimal)
                if obj.get('error'): raise ValueError()
                return obj['result']
            except (OSError,ValueError,KeyError,TypeError):
                raise ZcashError('Не удалось прочитать RPC. Проверьте узел, учётные данные и импорт viewing key.') from None
        info=rpc('getblockchaininfo',[])
        if info.get('chain')!='test':
            raise ZcashError('Разрешена только сеть Zcash testnet.')
        notes=rpc('z_listreceivedbyaddress',[address,1])
        try:
            total=sum((Decimal(str(n['amount'])) for n in notes),Decimal(0))
            rows=[{'txid':str(n['txid']),'amount':f"{Decimal(str(n['amount'])):.8f}",'confirmations':n.get('confirmations')} for n in notes[:100]]
            return {'mode':'rpc','network':'testnet','height':info.get('blocks'),'address':address,'received':f'{total:.8f}','transactions':rows}
        except (TypeError,KeyError,ValueError,ArithmeticError):
            raise ZcashError('Некорректный ответ RPC.') from None
