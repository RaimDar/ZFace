"""Testnet TXID status: fake node only, no transaction submission or real funds."""
import tempfile, unittest
from pathlib import Path
from fastapi.testclient import TestClient
from app import create_app
from test_app import TestClock, TestEngine, login_client
from testnet import Lightwallet, SERVICE, TestnetError, fbytes, fnum, fields
from security import Store

TXID='01'+'23'*30+'45'
class RpcFailure(Exception):
    def __init__(self,code):self._code=code
    def code(self):return self._code
class Code:
    def __init__(self,name):self.name=name
class FakeGrpc:
    RpcError=RpcFailure
    class StatusCode:
        NOT_FOUND=Code('NOT_FOUND')
        UNAVAILABLE=Code('UNAVAILABLE')
class FakeChannel:
    def __init__(self,result):self.result=result;self.calls=[]
    def unary_unary(self,path):
        def call(data,timeout):
            self.calls.append((path,data))
            if isinstance(self.result,Exception):raise self.result
            return self.result
        return call

class TestLookup(unittest.TestCase):
    def node(self,reply,tip=1000):
        n=Lightwallet();n.grpc=FakeGrpc;n.channel=FakeChannel(reply);n.height=lambda:tip
        return n
    def test_confirmed_and_byte_order(self):
        n=self.node(fbytes(1,b'X'*40)+fnum(2,998))
        result=n.transaction_status(TXID)
        self.assertEqual(result,{'txid':TXID,'status':'confirmed','confirmations':3,'block_height':998,'tip':1000})
        self.assertEqual(n.channel.calls,[(SERVICE+'GetTransaction',fbytes(3,bytes.fromhex(TXID)[::-1]))])
    def test_mempool_fork_not_found(self):
        for reply,status,conf in [(fbytes(1,b'X'*40),'mempool',0),(fbytes(1,b'X'*40)+fnum(2,2**64-1),'fork',0),(RpcFailure(FakeGrpc.StatusCode.NOT_FOUND),'not_found',None)]:
            result=self.node(reply).transaction_status(TXID)
            self.assertEqual((result['status'],result['confirmations'],result['block_height']),(status,conf,None))
    def test_bad_reply_and_connection_errors(self):
        for reply in (b'',fbytes(1,b'X'*40)+fnum(2,1001),RpcFailure(FakeGrpc.StatusCode.UNAVAILABLE)):
            with self.assertRaises(TestnetError):self.node(reply).transaction_status(TXID)
        node=self.node(b'')
        with self.assertRaises(TestnetError):node.transaction_status('not txid')
        self.assertFalse(node.channel.calls)

class FakeStatusNode:
    def __init__(self):self.calls=[];self.confirmations=2
    def __enter__(self):return self
    def __exit__(self,*_):pass
    def transaction_status(self,txid):
        self.calls.append(txid)
        return {'txid':txid,'status':'confirmed','confirmations':self.confirmations,'block_height':100,'tip':99+self.confirmations}

class TestTrackingAPI(unittest.TestCase):
    def test_consent_storage_history_and_clear(self):
        node=FakeStatusNode();clock=TestClock()
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)
            app=create_app(path,TestEngine(),clock=clock,testnet_factory=lambda:node)
            with TestClient(app,base_url='http://127.0.0.1',headers={'Origin':'http://127.0.0.1'}) as c:
                request={'txid':TXID.upper(),'consent':True,'save':False}
                self.assertEqual(c.post('/api/testnet/track',json=request).status_code,401)
                self.assertEqual(c.get('/api/testnet/tracking').status_code,401)
                key=c.post('/api/register',json={'frames':['owner']*3,'consent':True}).json()['credential']
                self.assertEqual(login_client(c,key,'owner',clock).status_code,200)
                self.assertEqual(c.post('/api/testnet/track',json={**request,'consent':False}).status_code,422)
                self.assertEqual(c.post('/api/testnet/track',json={**request,'txid':'not a hash'}).status_code,422)
                self.assertFalse(node.calls)
                d=c.post('/api/testnet/track',json=request).json()
                self.assertEqual((d['txid'],d['confirmations'],d['network']),(TXID,2,'testnet'))
                self.assertEqual(c.get('/api/testnet/tracking').json()['entries'],[])
                self.assertEqual(c.post('/api/testnet/track',json={**request,'save':True}).status_code,200)
                node.confirmations=5
                d=c.post('/api/testnet/track',json={**request,'save':True}).json()
                self.assertEqual(c.get('/api/testnet/tracking').json()['entries'],[d])
                self.assertEqual(Store(path).tracked(),[d])
                self.assertNotIn(TXID.encode(),(path/'zface.sqlite3').read_bytes())
                self.assertEqual(c.post('/api/testnet/tracking/clear',json={}).json(),{'ok':True})
                self.assertEqual(c.get('/api/testnet/tracking').json()['entries'],[])
                c.post('/api/logout',json={})
                self.assertEqual(c.get('/api/testnet/tracking').status_code,401)
