import json, tempfile, unittest, threading, hashlib, base64
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
import numpy as np
from fastapi.testclient import TestClient
from app import create_app, IDLE_TTL, TTL
from payments import BASE58, BECH, payment_request, valid_address, qr_png
from biometric import FaceEngine, FaceError, MODELS, similarity
from zcash import Zcash, ZcashError

def fixture_address(network='testnet'):
    # Synthetic 20-byte P2PKH payload; no real wallet or private key.
    data=(b'\x1d\x25' if network=='testnet' else b'\x1c\xb8')+bytes(range(20))
    raw=data+hashlib.sha256(hashlib.sha256(data).digest()).digest()[:4]
    n=int.from_bytes(raw,'big');result=''
    while n:n,r=divmod(n,58);result=BASE58[r]+result
    return result

class TestClock:
    def __init__(self): self.now=1000.0
    def __call__(self): return self.now
    def advance(self,seconds): self.now+=seconds

def login_client(client,key,who,clock):
    r=client.post('/api/login/start',json={'key':key})
    if r.status_code!=200:return r
    d=r.json(); challenge=d['challenge']
    for _ in range(d['total']):
        clock.advance(.4)
        r=client.post('/api/login/step',json={'challenge':challenge,'frame':who+':'+d['pose']})
        if r.status_code!=200 or r.json().get('authenticated'):return r
        d=r.json()
    return r

class TestEngine:
    def sample(self,frame):
        who,pose=frame.split(':')
        return self.embedding(who),{'center':0,'left':.25,'right':-.25}[pose]
    def embedding(self, frame):
        v=np.zeros(128,dtype=np.float32)
        if frame=='owner': v[0]=1
        elif frame=='other': v[1]=1
        else: raise FaceError('Invalid face')
        return v

class AuthTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)
        self.clock=TestClock()
        self.app=create_app(self.root,TestEngine(),Zcash(self.root/'nonexistent.json'),clock=self.clock)
        self.client=TestClient(self.app,base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'})
    def tearDown(self): self.client.close();self.tmp.cleanup()
    def enroll(self):
        r=self.client.post('/api/register',json={'frames':['owner']*3,'consent':True})
        self.assertEqual(r.status_code,200,r.text)
        return r.json()['credential']
    def login(self,key,frame): return login_client(self.client,key,frame,self.clock)
    def test_full_flow(self):
        self.assertEqual(self.client.get('/api/zcash').status_code,401)
        key=self.enroll()
        self.assertEqual(self.client.post('/api/register',json={'frames':['other']*3,'consent':True}).status_code,409)
        self.assertEqual(self.login({**key,'key':'0'*64},'owner').status_code,401)
        self.assertEqual(self.login(key,'other').status_code,401)
        self.assertEqual(self.client.get('/api/zcash').status_code,401)
        self.assertEqual(self.login(key,'owner').status_code,200)
        self.assertTrue(self.client.get('/api/status').json()['authenticated'])
        self.assertEqual(self.client.get('/api/zcash').json()['mode'],'demo')
        self.assertEqual(self.client.post('/api/logout',json={}).status_code,200)
        self.assertEqual(self.client.get('/api/zcash').status_code,401)
        self.assertNotIn(key['key'].encode(),(self.root/'zface.sqlite3').read_bytes())
    def test_pose_challenge_and_replay(self):
        key=self.enroll()
        self.assertEqual(self.client.post('/api/login',json={'key':key,'frame':'owner'}).status_code,410)
        d=self.client.post('/api/login/start',json={'key':key}).json()
        ch=d['challenge']
        def step(pose):
            self.clock.advance(.4)
            return self.client.post('/api/login/step',json={'challenge':ch,'frame':'owner:'+pose})
        first=step('center').json()
        self.assertIn(first['pose'],['left','right'])
        wrong=step('center').json()
        self.assertFalse(wrong['accepted']);self.assertEqual(wrong['step'],2)
        self.assertFalse(self.client.get('/api/status').json()['authenticated'])
        d=step(first['pose']).json()
        self.assertEqual(d['pose'],'center')
        d=step('center').json();self.assertNotEqual(d['pose'],first['pose'])
        d=step(d['pose']).json();self.assertEqual(d['pose'],'center')
        self.assertTrue(step('center').json()['authenticated'])
        self.assertEqual(step('center').status_code,401)
        self.client.post('/api/logout',json={})
        d=self.client.post('/api/login/start',json={'key':key}).json();ch=d['challenge']
        self.clock.advance(91)
        self.assertEqual(step('center').status_code,401)
        self.assertFalse(self.client.get('/api/status').json()['authenticated'])
    def test_no_consent_and_cross_origin(self):
        self.assertEqual(self.client.post('/api/register',json={'frames':['owner']*3,'consent':False}).status_code,400)
        self.assertEqual(self.client.post('/api/register',json={'frames':['owner']*3,'consent':True},headers={'Origin':'http://example.org'}).status_code,403)
    def test_mixed_faces_registration_rejected(self):
        self.assertEqual(self.client.post('/api/register',json={'frames':['owner','owner','other'],'consent':True}).status_code,400)
        self.assertFalse(self.client.get('/api/status').json()['enrolled'])
    def test_restart_persistence(self):
        key=self.enroll()
        other=TestClient(create_app(self.root,TestEngine(),Zcash(self.root/'none'),clock=self.clock),base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'})
        self.assertEqual(login_client(other,key,'owner',self.clock).status_code,200)
        other.close()
    def test_binding_requires_authentication(self):
        fp='a'*64
        self.assertEqual(self.client.get('/api/zillions/binding').status_code,401)
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':fp,'action':'bind'}).status_code,401)
        self.assertEqual(self.client.post('/api/zillions/unbind',json={}).status_code,401)
        key=self.enroll();self.assertEqual(self.login(key,'owner').status_code,200)
        self.assertFalse(self.client.get('/api/zillions/binding').json()['bound'])
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':'x','action':'bind'}).status_code,422)
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':fp,'action':'bind'},headers={'Origin':'http://example.org'}).status_code,403)
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':fp}).json()['state'],'unbound')
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':fp,'action':'bind'}).json()['state'],'match')
        self.assertTrue(self.client.get('/api/zillions/binding').json()['bound'])
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':'b'*64,'action':'bind'}).json()['state'],'mismatch')
        self.assertEqual(self.client.post('/api/zillions/binding',json={'fingerprint':fp}).json()['state'],'match')
        self.client.post('/api/logout',json={})
        self.assertEqual(self.client.post('/api/zillions/unbind',json={}).status_code,401)
        self.assertEqual(self.login(key,'owner').status_code,200)
        self.assertTrue(self.client.get('/api/zillions/binding').json()['bound'])
        self.assertEqual(self.client.post('/api/zillions/unbind',json={}).status_code,200)
        self.assertFalse(self.client.get('/api/zillions/binding').json()['bound'])
    def test_v01_migration_and_binding_persistence(self):
        import sqlite3
        key=self.enroll()
        with sqlite3.connect(self.root/'zface.sqlite3') as conn:
            conn.execute('DROP TABLE zillions_binding')
        other=TestClient(create_app(self.root,TestEngine(),Zcash(self.root/'none'),clock=self.clock),base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'})
        self.assertEqual(login_client(other,key,'owner',self.clock).status_code,200)
        self.assertFalse(other.get('/api/zillions/binding').json()['bound'])
        self.assertEqual(other.post('/api/zillions/binding',json={'fingerprint':'f'*64,'action':'bind'}).json()['state'],'match')
        other.close()
        again=TestClient(create_app(self.root,TestEngine(),Zcash(self.root/'none'),clock=self.clock),base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'})
        self.assertEqual(login_client(again,key,'owner',self.clock).status_code,200)
        self.assertEqual(again.post('/api/zillions/binding',json={'fingerprint':'f'*64}).json()['state'],'match')
        again.close()
    def test_idle_and_absolute_lock(self):
        key=self.enroll();self.assertEqual(self.login(key,'owner').status_code,200)
        self.clock.advance(IDLE_TTL-1);self.assertTrue(self.client.get('/api/status').json()['authenticated'])
        self.clock.advance(2);self.assertFalse(self.client.get('/api/status').json()['authenticated'])
        self.assertEqual(self.client.post('/api/activity',json={}).status_code,401)
        self.assertEqual(self.login(key,'owner').status_code,200)
        self.clock.advance(250);self.assertEqual(self.client.post('/api/activity',json={}).status_code,200)
        self.clock.advance(250);self.assertEqual(self.client.post('/api/activity',json={}).status_code,200)
        self.clock.advance(101);self.assertFalse(self.client.get('/api/status').json()['authenticated'])
        self.assertEqual(self.login(key,'owner').status_code,200)
        events=[e['action'] for e in self.client.get('/api/audit').json()['events']]
        self.assertIn('idle_lock',events);self.assertIn('session_expired',events)
    def test_audit_no_secrets_and_persistence(self):
        self.assertEqual(self.client.get('/api/audit').status_code,401)
        key=self.enroll();self.login(key,'other');self.login(key,'owner')
        events=self.client.get('/api/audit').json()['events']
        self.assertEqual([x['action'] for x in events],['login_success','login_failed','registered'])
        self.assertTrue(all(set(x)=={'action','timestamp'} for x in events))
        self.assertNotIn(key['key'],json.dumps(events))
        self.client.post('/api/logout',json={})
        self.assertEqual(self.client.get('/api/audit').status_code,401)
    def test_receive_qr_and_network_validation(self):
        import cv2
        address=fixture_address('mainnet');body={'address':address,'network':'mainnet','amount':'0.0156'}
        self.assertEqual(self.client.post('/api/receive',json=body).status_code,401)
        key=self.enroll();self.login(key,'owner')
        r=self.client.post('/api/receive',json=body);self.assertEqual(r.status_code,200,r.text)
        d=r.json();self.assertEqual(d['uri'],'zcash:'+address+'?amount=0.01560000')
        image=cv2.imdecode(np.frombuffer(base64.b64decode(d['qr'].split(',')[1]),np.uint8),cv2.IMREAD_GRAYSCALE)
        self.assertEqual(cv2.QRCodeDetector().detectAndDecode(image)[0],d['uri'])
        self.assertEqual(self.client.post('/api/receive',json={**body,'network':'testnet'}).status_code,400)
        self.assertEqual(self.client.post('/api/receive',json={**body,'amount':'0.000000001'}).status_code,400)
        self.assertEqual(self.client.post('/api/receive',json={**body,'amount':''}).json()['uri'],'zcash:'+address)
    def test_long_unified_qr_raw_and_payment(self):
        import cv2,zxingcpp,random
        rng=random.Random(42)
        key=self.enroll();self.login(key,'owner')
        # Synthetic checksummed Bech32m strings (not real wallet recipients).
        def ua(length):
            data=[rng.randrange(32) for _ in range(length-8)]
            chk=1
            for v in [3,0,21]+data+[0]*6:
                top=chk>>25;chk=((chk&0x1ffffff)<<5)^v
                for i,g in enumerate((0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3)):
                    if (top>>i)&1:chk^=g
            chk^=0x2bc830a3
            return 'u1'+''.join(BECH[x] for x in data+[(chk>>(5*(5-i)))&31 for i in range(6)])
        for length in (145,170,220,300,512):
            address=ua(length)
            self.assertEqual(len(address),length)
            self.assertTrue(valid_address(address,'mainnet'))
            for mode,amount in [('address',''),('payment','0.0156')]:
                r=self.client.post('/api/receive',json={'address':address,'network':'mainnet','format':mode,'amount':amount})
                # Generate and independently decode the image at native size and a typical on-screen size.
                self.assertEqual(r.status_code,200,r.text)
                d=r.json();expected=address if mode=='address' else 'zcash:'+address+'?amount=0.01560000'
                self.assertEqual(d['payload'],expected)
                image=cv2.imdecode(np.frombuffer(base64.b64decode(d['qr'].split(',')[1]),np.uint8),cv2.IMREAD_GRAYSCALE)
                self.assertEqual(zxingcpp.read_barcode(image).text,expected)
                scaled=cv2.resize(image,(400,400),interpolation=cv2.INTER_NEAREST)
                self.assertEqual(zxingcpp.read_barcode(scaled).text,expected)
        self.assertEqual(self.client.post('/api/receive',json={'address':ua(145),'network':'mainnet','format':'address','amount':'0.01'}).status_code,400)
    def test_payment_draft_only_requires_fresh_key_and_face(self):
        key=self.enroll();recipient=fixture_address();body={'recipient':recipient,'amount':'0.25','key':key}
        self.assertEqual(self.client.post('/api/payment/start',json=body).status_code,401)
        self.login(key,'owner')
        self.assertEqual(self.client.post('/api/payment/start',json={**body,'recipient':fixture_address('mainnet')}).status_code,400)
        self.assertEqual(self.client.post('/api/payment/start',json={**body,'amount':'-1'}).status_code,400)
        self.assertEqual(self.client.post('/api/payment/start',json={**body,'key':{**key,'key':'0'*64}}).status_code,401)
        d=self.client.post('/api/payment/start',json=body).json();ch=d['challenge']
        self.assertEqual(self.client.post('/api/login/step',json={'challenge':ch,'frame':'owner:center'}).status_code,401)
        for _ in range(d['total']):
            self.clock.advance(.4);r=self.client.post('/api/payment/step',json={'challenge':ch,'frame':'owner:'+d['pose']});self.assertEqual(r.status_code,200,r.text);d=r.json()
        self.assertEqual(d,{'prepared':True,'draft':{'network':'testnet','recipient':recipient,'amount':'0.25000000','uri':'zcash:'+recipient+'?amount=0.25000000'}})
        self.assertEqual(self.client.post('/api/payment/step',json={'challenge':ch,'frame':'owner:center'}).status_code,401)
        self.assertTrue(self.client.get('/api/status').json()['authenticated'])
        self.assertNotIn(recipient.encode(),(self.root/'zface.sqlite3').read_bytes())
        self.assertIn('payment_prepared',[e['action'] for e in self.client.get('/api/audit').json()['events']])
    def test_payment_wrong_face_and_logout_invalidate_draft(self):
        key=self.enroll();self.login(key,'owner')
        body={'recipient':fixture_address(),'amount':'0.01','key':key}
        d=self.client.post('/api/payment/start',json=body).json()
        self.assertEqual(self.client.post('/api/payment/step',json={'challenge':d['challenge'],'frame':'other:center'}).status_code,401)
        d=self.client.post('/api/payment/start',json=body).json()
        self.client.post('/api/logout',json={})
        self.assertEqual(self.client.post('/api/payment/step',json={'challenge':d['challenge'],'frame':'owner:center'}).status_code,401)
    def test_address_checksum_and_amount(self):
        for net in ['mainnet','testnet']:
            a=fixture_address(net);self.assertTrue(valid_address(a,net));self.assertFalse(valid_address(a[:-1]+('1' if a[-1]!='1' else '2'),net))
        for invalid in ['0','1e-3','1.000000001','21000000.00000001','NaN','1?amount=2']:
            with self.assertRaises(ValueError):payment_request(fixture_address(),invalid,'testnet')
    def test_assets(self):
        for url in ('/','/static/app.js','/static/style.css','/static/zillions.js','/static/balance.js','/static/payment.js'):
            self.assertEqual(self.client.get(url).status_code,200)

class RPCTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.path=Path(self.tmp.name)/'config.json'; self.calls=[]; self.chain='test'
        outer=self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*a): pass
            def do_POST(self):
                message=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                outer.calls.append(message['method'])
                result={'chain':outer.chain,'blocks':42} if message['method']=='getblockchaininfo' else [{'txid':'test','amount':0.125,'confirmations':2}]
                data=json.dumps({'result':result,'error':None}).encode()
                self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
        self.server=HTTPServer(('127.0.0.1',0),Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.path.write_text(json.dumps({'port':self.server.server_port,'rpcuser':'test','rpcpassword':'test','address':'ztestsapling_example'}))
    def tearDown(self): self.server.shutdown();self.server.server_close();self.thread.join();self.tmp.cleanup()
    def test_rpc_contract(self):
        result=Zcash(self.path).read();self.assertEqual(result['mode'],'rpc');self.assertEqual(result['received'],'0.12500000');self.assertEqual(self.calls,['getblockchaininfo','z_listreceivedbyaddress'])
    def test_mainnet_refused(self):
        self.chain='main'
        with self.assertRaises(ZcashError): Zcash(self.path).read()
        self.assertEqual(self.calls,['getblockchaininfo'])

class ModelTests(unittest.TestCase):
    @unittest.skipUnless((MODELS/'face_recognition_sface_2021dec.onnx').exists(),'download models first')
    def test_actual_models_no_face(self):
        import cv2,base64
        ok,jpg=cv2.imencode('.jpg',np.zeros((480,640,3),dtype=np.uint8));self.assertTrue(ok)
        engine=FaceEngine()
        with self.assertRaisesRegex(FaceError,'ровно одно'): engine.embedding(base64.b64encode(jpg.tobytes()).decode())
        self.assertIsNotNone(engine.recognizer)

if __name__=='__main__': unittest.main()
