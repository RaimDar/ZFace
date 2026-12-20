"""Synthetic transaction only. The fixture has a fictional prevout; never broadcast it."""
import base64, json, struct, tempfile, unittest
from pathlib import Path
from fastapi.testclient import TestClient
from app import create_app
from test_app import TestClock, TestEngine, login_client, fixture_address
from testnet import TransferFlow, TestnetError, Lightwallet, validate_signed, fbytes, fnum, fields

FIX=json.loads((Path(__file__).parent/'fixtures/testnet_offline.json').read_text())
SNAP=FIX['snapshot']; RAW=base64.b64decode(FIX['raw'])
SOURCE=SNAP['utxos'][0]['address']; RECIPIENT=FIX['recipient']; AMOUNT=FIX['amount']; FEE=FIX['fee']
# Fictional prevout, genuine NU8 v5 wire data from official zcore 0.19.0.
NU8=json.loads((Path(__file__).parent/'fixtures/testnet_nu8_offline.json').read_text())

class FakeNode:
    def __init__(self): self.broadcasts=[];self.calls=0;self.live=SNAP['utxos']
    def __enter__(self):return self
    def __exit__(self,*args):pass
    def snapshot(self,source,index,candidates):
        self.calls+=1
        assert source==SOURCE and index==0 and SNAP['change'] in candidates
        return SNAP
    def height(self):return SNAP['tip']
    def utxos_many(self,sources,tip):
        self.rechecked=sources
        return self.live
    def unused(self,*_):return True
    def send(self,raw):self.broadcasts.append(raw);return True

class TestWire(unittest.TestCase):
    def test_signed_fixture(self):
        seen,expiry=validate_signed(RAW,SNAP,RECIPIENT,AMOUNT,FEE,SNAP['tip'])
        self.assertEqual(seen,{('01'*32,0)});self.assertGreater(expiry,SNAP['tip'])
    def test_nu8_standard_expiry(self):
        snap=NU8['snapshot'];raw=base64.b64decode(NU8['raw']);tip=snap['tip']
        self.assertEqual(NU8['expiry'],tip+121)
        self.assertEqual(struct.unpack_from('<I',raw,8)[0],0x42e13092)
        for observed in (tip,tip+1,tip+120):
            seen,expiry=validate_signed(raw,snap,NU8['recipient'],NU8['amount'],NU8['fee'],observed)
            self.assertEqual(seen,{('01'*32,0)});self.assertEqual(expiry,tip+121)
        for observed in (tip-1,tip+121,tip+122):
            with self.assertRaises(TestnetError):validate_signed(raw,snap,NU8['recipient'],NU8['amount'],NU8['fee'],observed)
        for delta in (41,100,120,122,500):
            altered=bytearray(raw);struct.pack_into('<I',altered,16,tip+delta)
            with self.assertRaises(TestnetError):validate_signed(bytes(altered),snap,NU8['recipient'],NU8['amount'],NU8['fee'],tip)
    def test_tampering(self):
        for raw,recipient,amount,fee,tip in [
            (RAW,RECIPIENT,AMOUNT+1,FEE,SNAP['tip']),
            (RAW,RECIPIENT,AMOUNT,FEE+1,SNAP['tip']),
            (RAW,fixture_address('mainnet'),AMOUNT,FEE,SNAP['tip']),
            (RAW,SOURCE,AMOUNT,FEE,SNAP['tip']),
            (RAW+b'\x00',RECIPIENT,AMOUNT,FEE,SNAP['tip']),
            (RAW[:-1]+b'\x01',RECIPIENT,AMOUNT,FEE,SNAP['tip']),
            (RAW,RECIPIENT,AMOUNT,FEE,SNAP['tip']+100)]:
            with self.assertRaises(TestnetError):validate_signed(raw,SNAP,recipient,amount,fee,tip)
    def test_plan_one_time(self):
        node=FakeNode();clock=TestClock();flow=TransferFlow(lambda:node,clock)
        plan=flow.prepare('owner','a'*64,SOURCE,0,[SNAP['change']],RECIPIENT,AMOUNT)['plan_id']
        with self.assertRaises(TestnetError):flow.signing(plan,'owner')
        with self.assertRaises(TestnetError):flow.start(plan,'another',RECIPIENT,AMOUNT,FEE)
        flow.start(plan,'owner',RECIPIENT,AMOUNT,FEE)
        flow.confirm(plan,'owner');flow.signing(plan,'owner')
        self.assertTrue(flow.broadcast(plan,'owner',FIX['raw'],lambda _:True)['submitted'])
        self.assertEqual(node.broadcasts,[RAW])
        with self.assertRaises(TestnetError):flow.broadcast(plan,'owner',FIX['raw'],lambda _:True)
        self.assertEqual(len(node.broadcasts),1)
    def test_spent_input_blocks_send(self):
        node=FakeNode();flow=TransferFlow(lambda:node,TestClock())
        plan=flow.prepare('o','a'*64,SOURCE,0,[SNAP['change']],RECIPIENT,AMOUNT)['plan_id']
        flow.start(plan,'o',RECIPIENT,AMOUNT,FEE);flow.confirm(plan,'o');flow.signing(plan,'o')
        node.live=[]
        with self.assertRaises(TestnetError):flow.broadcast(plan,'o',FIX['raw'],lambda _:True)
        self.assertFalse(node.broadcasts)

# Both fixtures were signed and proved offline by the exact official zcore
# WASM with a deliberately synthetic seed and fictional, nonexistent prevouts.
INTERNAL=json.loads((Path(__file__).parent/'fixtures/testnet_internal_offline.json').read_text())
MIXED=json.loads((Path(__file__).parent/'fixtures/testnet_mixed_offline.json').read_text())

class MockLightwallet(Lightwallet):
    def __init__(self,fixture):
        self.fixture=fixture;self.live=fixture['snapshot']['utxos'];self.queried=[];self.history=[];self.broadcasts=[]
    def __enter__(self):return self
    def __exit__(self,*_):pass
    def height(self):return self.fixture['snapshot']['tip']
    def call(self,method,request=b''):
        assert method=='GetAddressUtxos'
        self.queried.append([x.decode('ascii') for x in fields(request)[1]])
        return {1:[fbytes(1,bytes.fromhex(u['txid'])[::-1])+fnum(2,u['index'])+fnum(4,u['value'])+fnum(5,u['height'])+fbytes(6,u['address']) for u in self.live]}
    def unused(self,address,tip):
        self.history.append(address)
        return address==self.fixture['snapshot']['change']['address']
    def send(self,raw):self.broadcasts.append(raw);return True

class TestChangeScan(unittest.TestCase):
    def prepare(self,f):
        node=MockLightwallet(f);flow=TransferFlow(lambda:node,TestClock())
        plan=flow.prepare('owner','a'*64,f['source'],f['external_index'],f['candidates'],f['recipient'],f['amount'])
        return node,flow,plan
    def test_internal_only_and_mixed_inputs(self):
        for f in (INTERNAL,MIXED):
            with self.subTest(f=f['txid']):
                node,flow,plan=self.prepare(f);snap=plan['snapshot'];pid=plan['plan_id']
                self.assertEqual(node.queried,[[f['source']]+[c['address'] for c in f['candidates']]])
                self.assertEqual(snap,f['snapshot'])
                self.assertEqual(node.history,[snap['change']['address']])
                flow.start(pid,'owner',f['recipient'],f['amount'],f['fee']);flow.confirm(pid,'owner');flow.signing(pid,'owner')
                self.assertTrue(flow.broadcast(pid,'owner',f['raw'],lambda _:True)['submitted'])
                self.assertEqual(set(node.queried[-1]),{u['address'] for u in snap['utxos']})
                self.assertEqual(node.broadcasts,[base64.b64decode(f['raw'])])
    def test_missing_internal_input_blocks_broadcast(self):
        f=MIXED;node,flow,plan=self.prepare(f);pid=plan['plan_id']
        flow.start(pid,'owner',f['recipient'],f['amount'],f['fee']);flow.confirm(pid,'owner');flow.signing(pid,'owner')
        node.live=[u for u in node.live if u['scope']=='external']
        with self.assertRaisesRegex(TestnetError,'UTXO'):flow.broadcast(pid,'owner',f['raw'],lambda _:True)
        self.assertFalse(node.broadcasts)
    def test_reject_unexpected_duplicate_or_unconfirmed_node_inputs(self):
        f=INTERNAL;node=MockLightwallet(f);u=node.live[0]
        for live in ([{**u,'address':f['recipient']}],[u,u],[{**u,'height':0}],[{**u,'height':f['snapshot']['tip']+1}]):
            with self.subTest(live=live):
                node.live=live
                with self.assertRaises(TestnetError):node.snapshot(f['source'],f['external_index'],f['candidates'])
    def test_no_funds_and_no_change(self):
        f=INTERNAL;node=MockLightwallet(f)
        node.live=[]
        with self.assertRaisesRegex(TestnetError,'Нет подтверждённых'):node.snapshot(f['source'],f['external_index'],f['candidates'])
        node.live=f['snapshot']['utxos'];node.unused=lambda *_:False
        with self.assertRaisesRegex(TestnetError,'сдачи'):node.snapshot(f['source'],f['external_index'],f['candidates'])
    def test_duplicate_or_out_of_window_indices_rejected_before_lookup(self):
        f=INTERNAL;node=MockLightwallet(f);flow=TransferFlow(lambda:node,TestClock())
        a,b=f['candidates'][:2]
        for candidates in ([a,{**b,'index':a['index']}],[{**a,'index':10}],[{**a,'address':f['recipient']}]):
            with self.assertRaises(TestnetError):flow.prepare('owner','a'*64,f['source'],f['external_index'],candidates,f['recipient'],f['amount'])
        self.assertFalse(node.queried)

class TestAPI(unittest.TestCase):
    def test_testnet_isolation_and_biometric_gate(self):
        node=FakeNode();clock=TestClock()
        with tempfile.TemporaryDirectory() as directory:
            app=create_app(Path(directory),TestEngine(),clock=clock,testnet_factory=lambda:node)
            with TestClient(app,base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'}) as c:
                request={'fingerprint':'b'*64,'source':SOURCE,'external_index':0,'candidates':[SNAP['change']],'recipient':RECIPIENT,'amount':'0.005','consent':True}
                self.assertEqual(c.post('/api/testnet/prepare',json=request).status_code,401)
                key=c.post('/api/register',json={'frames':['owner']*3,'consent':True}).json()['credential']
                self.assertEqual(login_client(c,key,'owner',clock).status_code,200)
                self.assertEqual(c.post('/api/zillions/binding',json={'fingerprint':'a'*64,'action':'bind'}).json()['state'],'match')
                self.assertEqual(c.post('/api/testnet/prepare',json=request).status_code,403)
                self.assertEqual(c.post('/api/zillions/testnet/binding',json={'fingerprint':'b'*64,'action':'bind'}).json()['state'],'match')
                self.assertEqual(c.post('/api/testnet/prepare',json={**request,'recipient':fixture_address('mainnet')}).status_code,400)
                self.assertEqual(node.calls,0)
                r=c.post('/api/testnet/prepare',json=request)
                self.assertEqual(r.status_code,200,r.text);plan=r.json()['plan_id'];id={'plan_id':plan}
                self.assertEqual(c.post('/api/testnet/authorize-sign',json=id).status_code,400)
                self.assertEqual(c.post('/api/testnet/broadcast',json={**id,'raw':FIX['raw']}).status_code,400)
                d=c.post('/api/payment/start',json={**id,'recipient':RECIPIENT,'amount':'0.005','key':key,'fee':FEE}).json()
                ch=d['challenge']
                for _ in range(d['total']):
                    clock.advance(.4);r=c.post('/api/payment/step',json={'challenge':ch,'frame':'owner:'+d['pose']});self.assertEqual(r.status_code,200,r.text);d=r.json()
                self.assertTrue(d['prepared'])
                self.assertEqual(c.post('/api/testnet/authorize-sign',json=id).json(),{'authorized':True})
                self.assertEqual(c.post('/api/testnet/authorize-sign',json=id).status_code,400)
                self.assertEqual(c.post('/api/testnet/broadcast',json={**id,'raw':FIX['raw']}).json(),{'submitted':True,'network':'testnet'})
                self.assertEqual(c.post('/api/testnet/broadcast',json={**id,'raw':FIX['raw']}).status_code,400)
                self.assertEqual(node.broadcasts,[RAW])
                c.post('/api/zillions/testnet/unbind',json={})
                self.assertEqual(c.post('/api/zillions/binding',json={'fingerprint':'a'*64,'action':'check'}).json()['state'],'match')
