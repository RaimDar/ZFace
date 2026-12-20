from pathlib import Path
from typing import Literal
import os, secrets, time, sqlite3, threading
from collections import deque
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware
from biometric import FaceEngine, FaceError, enrollment_template, similarity, THRESHOLD, pose_matches
from security import Store
from zcash import Zcash, ZcashError
from payments import payment_request, qr_png
from testnet import Lightwallet, TransferFlow, TestnetError
from setup_zcore import installed as zcore_installed
from decimal import Decimal
from datetime import datetime, timezone

ROOT=Path(__file__).resolve().parent
COOKIE='zface_session'
TTL=600
IDLE_TTL=300

class Registration(BaseModel):
    frames: list[str] = Field(min_length=3,max_length=3)
    consent: bool
class LoginStart(BaseModel):
    key: dict
class PaymentStart(LoginStart):
    recipient: str = Field(min_length=20,max_length=512)
    amount: str = Field(min_length=1,max_length=20)
    plan_id: str | None = Field(default=None,min_length=32,max_length=80)
    fee: int | None = Field(default=None,ge=1,le=100000,strict=True)

class ChangeCandidate(BaseModel):
    index: int = Field(ge=0,le=2**31-1,strict=True)
    address: str = Field(min_length=20,max_length=60)

class TestnetPrepare(BaseModel):
    fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')
    source: str = Field(min_length=20,max_length=60)
    external_index: int = Field(ge=0,le=2**31-1,strict=True)
    candidates: list[ChangeCandidate] = Field(min_length=1,max_length=10)
    recipient: str = Field(min_length=20,max_length=60)
    amount: str = Field(min_length=1,max_length=20)
    consent: Literal[True]

class TransferId(BaseModel):
    plan_id: str = Field(min_length=32,max_length=80)

class Broadcast(TransferId):
    raw: str = Field(min_length=40,max_length=150000)

class TrackRequest(BaseModel):
    txid: str = Field(pattern=r'^[a-fA-F0-9]{64}$')
    consent: Literal[True]
    save: bool = False

class ReceiveRequest(BaseModel):
    address: str = Field(min_length=20,max_length=512)
    amount: str = Field(default='',max_length=20)
    network: Literal['mainnet','testnet']
    format: Literal['address','payment'] = 'payment'

class LoginStep(BaseModel):
    challenge: str = Field(min_length=32,max_length=80)
    frame: str = Field(max_length=1_200_000)


class ZillionsBinding(BaseModel):
    fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')
    action: Literal['check','bind'] = 'check'

def create_app(data_dir=ROOT/'data', engine=None, wallet=None, clock=time.monotonic,testnet_factory=Lightwallet):
    app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
    app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost'])
    store=Store(data_dir)
    engine=engine or FaceEngine()
    wallet=wallet or Zcash(ROOT/'zcash.local.json')
    transfers=TransferFlow(testnet_factory,clock)
    sessions={}
    challenges={}
    challenge_lock=threading.Lock()
    attempts=deque()
    lock=threading.Lock()

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return JSONResponse({'detail':'Некорректные данные запроса.'},422)

    @app.middleware('http')
    async def safety(request:Request, call_next):
        if request.method=='POST':
            origin=request.headers.get('origin')
            expected=f'{request.url.scheme}://{request.headers.get("host")}'
            if origin!=expected or request.headers.get('content-type','').split(';')[0]!='application/json':
                return JSONResponse({'detail':'Запрос отклонён: используйте локальную страницу ZFace.'},403)
            try:
                n=int(request.headers.get('content-length','0'))
            except ValueError:
                return JSONResponse({'detail':'Некорректный запрос.'},400)
            if n<0 or n>4_000_000:
                return JSONResponse({'detail':'Слишком большой запрос.'},413)
        response=await call_next(request)
        response.headers.update({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Permissions-Policy':'camera=(self), microphone=()','Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' https://zcrawler.dev.heliax.app https://zcash-mainnet.chainsafe.dev"})
        return response

    def session(request, touch=False):
        token=request.cookies.get(COOKIE,'')
        expired=[]
        with lock:
            now=clock()
            for k,v in list(sessions.items()):
                if v['until']<=now or v['idle']<=now:
                    sessions.pop(k,None)
                    expired.append('session_expired' if v['until']<=now else 'idle_lock')
            v=sessions.get(token)
            if v and touch:v['idle']=min(v['until'],now+IDLE_TTL)
            info=dict(v) if v else None
        for event in expired:store.log(event)
        return info

    def authenticated(request):
        return session(request) is not None

    def limit():
        with lock:
            now=clock()
            while attempts and now-attempts[0]>60: attempts.popleft()
            exceeded=len(attempts)>=8
            if not exceeded:attempts.append(now)
        if exceeded:
            # Do not permit unauthenticated requests to flood the journal.
            raise HTTPException(429,'Слишком много попыток. Подождите минуту.')
    @app.get('/')
    def index(): return FileResponse(ROOT/'static'/'index.html')
    @app.get('/api/status')
    def status(request:Request):
        info=session(request)
        return {'enrolled':store.enrolled(),'authenticated':info is not None,
                'seconds_left':max(0,int(min(info['until'],info['idle'])-clock())) if info else 0}

    @app.post('/api/activity')
    def activity(request:Request):
        if not session(request,touch=True):raise HTTPException(401,'Сессия завершена.')
        return {'ok':True}

    @app.get('/api/audit')
    def audit(request:Request):
        if not authenticated(request):raise HTTPException(401,'Сессия завершена.')
        return {'events':store.audit()}

    @app.post('/api/receive')
    def receive(body:ReceiveRequest,request:Request):
        if not authenticated(request):raise HTTPException(401,'Сессия завершена.')
        try:
            if body.format=='address' and body.amount:raise ValueError('Для QR с суммой выберите платёжный запрос.')
            result=payment_request(body.address,body.amount,body.network,optional=True)
            result['format']=body.format
            result['payload']=result['recipient'] if body.format=='address' else result['uri']
            result['qr']=qr_png(result['payload'])
            return result
        except ValueError as exc:raise HTTPException(400,str(exc)) from None
    @app.post('/api/register')
    def register(body:Registration):
        if store.enrolled(): raise HTTPException(409,'Владелец уже зарегистрирован.')
        if not body.consent: raise HTTPException(400,'Требуется согласие на локальную обработку биометрии.')
        limit()
        if any(len(f)>1_200_000 for f in body.frames): raise HTTPException(413,'Кадр слишком большой.')
        try:
            vector=enrollment_template([engine.embedding(f) for f in body.frames])
            key=store.enroll(vector)
        except FaceError as exc: raise HTTPException(400,str(exc)) from None
        except sqlite3.IntegrityError: raise HTTPException(409,'Владелец уже зарегистрирован.') from None
        store.log('registered')
        return {'credential':key,'filename':'zface-'+key['id'][:8]+'.key'}
    @app.post('/api/login')
    def legacy_login():
        raise HTTPException(410,'Обновите страницу: теперь необходима проверка движения лица.')

    def begin_challenge(key,purpose='login',owner=None,draft=None):
        limit()
        template=store.template_for(key)
        if template is None:
            store.log('login_failed' if purpose=='login' else 'payment_failed')
            raise HTTPException(401,'Доступ запрещён: ключ или лицо не совпадают.')
        first=secrets.choice(['left','right'])
        sequence=['center',first,'center','right' if first=='left' else 'left','center']
        challenge=secrets.token_urlsafe(32)
        with challenge_lock:
            challenges.clear()
            challenges[challenge]={'template':template,'steps':sequence,'at':0,'baseline':None,'until':clock()+90,'tries':0,'last':float('-inf'),'purpose':purpose,'owner':owner,'draft':draft}
        return {'challenge':challenge,'pose':sequence[0],'step':1,'total':len(sequence)}

    @app.post('/api/login/start')
    def login_start(body:LoginStart,request:Request):
        with lock:sessions.pop(request.cookies.get(COOKIE,''),None)
        return begin_challenge(body.key)

    def owner_for(request):
        if not authenticated(request):raise HTTPException(401,'Сессия завершена.')
        return request.cookies.get(COOKIE,'')

    def allowed_testnet(request,r):
        return authenticated(request) and store.zillions_check(r['fp'],network='testnet')=='match'

    @app.get('/api/testnet/status')
    def testnet_status(request:Request):
        owner_for(request)
        return {'planner':zcore_installed(),'network':'testnet'}

    @app.post('/api/testnet/track')
    def track_transaction(body:TrackRequest,request:Request):
        owner_for(request)
        try:
            with testnet_factory() as client:
                result=client.transaction_status(body.txid.lower())
            owner_for(request)  # never display or save a late result after logout
            result={**result,'network':'testnet','checked_at':datetime.now(timezone.utc).isoformat(timespec='seconds')}
            if body.save:store.save_tracking(result)
            return result
        except TestnetError as exc:raise HTTPException(503,str(exc)) from None

    @app.get('/api/testnet/tracking')
    def tracked_transactions(request:Request):
        owner_for(request)
        return {'entries':store.tracked(),'network':'testnet'}

    @app.post('/api/testnet/tracking/clear')
    def clear_tracking(request:Request):
        owner_for(request);store.clear_tracking();return {'ok':True}

    @app.post('/api/testnet/prepare')
    def testnet_prepare(body:TestnetPrepare,request:Request):
        owner=owner_for(request)
        if store.zillions_check(body.fingerprint,network='testnet')!='match':raise HTTPException(403,'Привяжите отдельный Testnet аккаунт.')
        # Only public testnet addresses enter network calls. No key or biometric data leaves localhost.
        try:
            draft=payment_request(body.recipient,body.amount,'testnet')
            return transfers.prepare(owner,body.fingerprint,body.source,body.external_index,[c.model_dump() for c in body.candidates],draft['recipient'],int(Decimal(draft['amount'])*100_000_000))
        except ValueError as exc:raise HTTPException(400,str(exc)) from None

    @app.post('/api/testnet/authorize-sign')
    def authorize_sign(body:TransferId,request:Request):
        owner=owner_for(request)
        try:
            r=transfers.get(body.plan_id,owner,('authorized',))
            if not allowed_testnet(request,r):raise TestnetError('Привязка изменилась.')
            transfers.signing(body.plan_id,owner)
            store.log('testnet_sign_authorized')
            return {'authorized':True}
        except TestnetError as exc:raise HTTPException(400,str(exc)) from None

    @app.post('/api/testnet/broadcast')
    def broadcast(body:Broadcast,request:Request):
        owner=owner_for(request)
        try:
            result=transfers.broadcast(body.plan_id,owner,body.raw,lambda r:allowed_testnet(request,r))
            store.log('testnet_submitted')
            return result
        except TestnetError as exc:raise HTTPException(400,str(exc)) from None

    @app.post('/api/payment/start')
    def payment_start(body:PaymentStart,request:Request):
        if not authenticated(request):raise HTTPException(401,'Сессия завершена.')
        try:draft=payment_request(body.recipient,body.amount,'testnet')
        except ValueError as exc:raise HTTPException(400,str(exc)) from None
        owner=request.cookies.get(COOKIE,'')
        if body.plan_id:
            try:
                r=transfers.get(body.plan_id,owner,('prepared','challenging'))
                if not allowed_testnet(request,r):raise TestnetError('Привязка изменилась.')
                if body.fee is None:raise TestnetError('Комиссия не указана.')
                transfers.start(body.plan_id,owner,draft['recipient'],int(Decimal(draft['amount'])*100_000_000),body.fee)
                draft['plan_id']=body.plan_id;draft['fee']=body.fee
            except TestnetError as exc:raise HTTPException(400,str(exc)) from None
        elif body.fee is not None:raise HTTPException(400,'Нет плана.')
        return begin_challenge(body.key,'payment',owner,draft)

    def verify_step(body,request,response,purpose):
        with challenge_lock:
            c=challenges.get(body.challenge)
            now=clock()
            if c is None or c['purpose']!=purpose:
                raise HTTPException(401,'Проверка не найдена. Начните заново.')
            if purpose=='payment' and (c['owner']!=request.cookies.get(COOKIE,'') or not authenticated(request)):
                challenges.pop(body.challenge,None)
                raise HTTPException(401,'Сессия завершена.')
            if now>=c['until']:
                challenges.pop(body.challenge,None);store.log('challenge_expired')
                raise HTTPException(401,'Проверка истекла. Начните заново.')
            if now-c['last']<0.35:
                raise HTTPException(429,'Подождите немного перед следующим кадром.')
            c['last']=now;c['tries']+=1
            if c['tries']>25:
                challenges.pop(body.challenge,None);store.log('login_failed' if purpose=='login' else 'payment_failed')
                raise HTTPException(401,'Слишком много кадров. Начните проверку заново.')
            pose=c['steps'][c['at']]
            try:vector,yaw=engine.sample(body.frame)
            except FaceError as exc:
                return {'accepted':False,'pose':pose,'step':c['at']+1,'total':len(c['steps']),'message':str(exc)}
            if clock()>=c['until']:
                challenges.pop(body.challenge,None);store.log('challenge_expired')
                raise HTTPException(401,'Проверка истекла. Начните заново.')
            if similarity(c['template'],vector)<THRESHOLD:
                challenges.pop(body.challenge,None);store.log('login_failed' if purpose=='login' else 'payment_failed')
                raise HTTPException(401,'Доступ запрещён: лицо не совпадает.')
            if not pose_matches(pose,c['baseline'],yaw):
                return {'accepted':False,'pose':pose,'step':c['at']+1,'total':len(c['steps']),'message':'Положение лица не соответствует заданию. Попробуйте ещё раз.'}
            if c['baseline'] is None:c['baseline']=yaw
            c['at']+=1
            if c['at']<len(c['steps']):
                return {'accepted':True,'pose':c['steps'][c['at']],'step':c['at']+1,'total':len(c['steps'])}
            challenges.pop(body.challenge,None)
            if purpose=='payment':
                if not authenticated(request):raise HTTPException(401,'Сессия завершена.')
                if c['draft'].get('plan_id'):
                    try:
                        r=transfers.get(c['draft']['plan_id'],c['owner'],('challenging',))
                        if not allowed_testnet(request,r):raise TestnetError('Привязка изменилась.')
                        transfers.confirm(c['draft']['plan_id'],c['owner'])
                    except TestnetError as exc:raise HTTPException(400,str(exc)) from None
                store.log('payment_prepared')
                # No signed transaction, no broadcast, no mainnet.
                return {'prepared':True,'draft':c['draft']}
            token=secrets.token_urlsafe(32)
            with lock:
                sessions.clear();now=clock();sessions[token]={'until':now+TTL,'idle':now+IDLE_TTL}
        store.log('login_success')
        response.set_cookie(COOKIE,token,max_age=TTL,httponly=True,samesite='strict',path='/')
        return {'authenticated':True}

    @app.post('/api/login/step')
    def login_step(body:LoginStep,request:Request,response:Response):
        return verify_step(body,request,response,'login')

    @app.post('/api/payment/step')
    def payment_step(body:LoginStep,request:Request,response:Response):
        return verify_step(body,request,response,'payment')

    @app.post('/api/logout')
    def logout(request:Request,response:Response):
        with challenge_lock:challenges.clear()
        with lock:old=sessions.pop(request.cookies.get(COOKIE,''),None)
        transfers.clear(request.cookies.get(COOKIE,''))
        if old:store.log('logout')
        response.delete_cookie(COOKIE,path='/')
        return {'ok':True}
    @app.get('/api/zillions/binding')
    def zillions_status(request:Request):
        if not authenticated(request): raise HTTPException(401,'Сначала пройдите авторизацию.')
        return {'bound':store.zillions_bound()}
    @app.post('/api/zillions/binding')
    def zillions_binding(body:ZillionsBinding,request:Request):
        if not authenticated(request): raise HTTPException(401,'Сначала пройдите авторизацию.')
        state=store.zillions_check(body.fingerprint,bind=body.action=='bind')
        return {'state':state}
    @app.post('/api/zillions/unbind')
    def zillions_unbind(request:Request):
        if not authenticated(request): raise HTTPException(401,'Сначала пройдите авторизацию.')
        store.zillions_unbind()
        return {'ok':True}
    @app.get('/api/zillions/testnet/binding')
    def test_binding_status(request:Request):
        owner_for(request);return {'bound':store.zillions_bound('testnet')}
    @app.post('/api/zillions/testnet/binding')
    def test_binding(body:ZillionsBinding,request:Request):
        owner_for(request);return {'state':store.zillions_check(body.fingerprint,bind=body.action=='bind',network='testnet')}
    @app.post('/api/zillions/testnet/unbind')
    def test_unbind(request:Request):
        owner=owner_for(request);store.zillions_unbind('testnet');transfers.clear(owner);return {'ok':True}
    @app.get('/api/zcash')
    def zcash(request:Request):
        if not authenticated(request): raise HTTPException(401,'Сначала пройдите авторизацию.')
        try: return wallet.read()
        except ZcashError as exc: raise HTTPException(503,str(exc)) from None
    app.mount('/static',StaticFiles(directory=ROOT/'static'),name='static')
    return app

if __name__=='__main__':
    import uvicorn
    uvicorn.run(create_app(),host='127.0.0.1',port=8000,log_level='warning',access_log=False)
