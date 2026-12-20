'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const {loadAccount,readAccount,createPanel}=require('../static/zillions.js');
function fakeProvider(){
  const calls=[];
  const data={shielded:{id:'one-shielded',alias:'Test account',address:'u1example-not-real',seedFingerprint:'never-return'},transparent:{id:'one-transparent',address:'t1example-not-real'},privateKey:'never-return'};
  const p={connected:false,locked:false,data,calls,version:()=> '0.19.0',async isConnected(){calls.push('isConnected');return this.connected;},async isLocked(){calls.push('isLocked');return this.locked;},async connect(){calls.push('connect');this.connected=true;},async disconnect(){calls.push('disconnect');this.connected=false;},async account(){calls.push('account');return this.data;},async sign(){throw Error('Signing forbidden');},async sendTransaction(){throw Error('Transaction forbidden');},async accountInfo(){throw Error('Storage key must not be requested');}};
  return p;
}
function harness(p=fakeProvider()){
  const items=new Map();const el=id=>{if(!items.has(id))items.set(id,{hidden:false,disabled:false,textContent:'',dataset:{}});return items.get(id);};
  const win=new EventTarget();win.crypto=webcrypto;win.zc=p;win.confirm=()=>true;
  let active=true,auth=true,binding=null;const apiCalls=[];
  const api=async(path,body)=>{apiCalls.push([path,body]);if(path==='/api/status')return{authenticated:auth};if(!auth)throw Error('Unauthorized');if(path==='/api/receive')return{uri:'zcash:'+body.address+(body.amount?'?amount='+body.amount:''),qr:'data:image/png;base64,fixture',format:body.format,recipient:body.address,network:body.network,amount:body.amount,payload:body.format==='address'?body.address:'zcash:'+body.address+(body.amount?'?amount='+body.amount:'')};if(path.endsWith('/unbind')){binding=null;return{ok:true};}if(!body)return{bound:!!binding};if(body.action==='bind'&&!binding)binding=body.fingerprint;return{state:binding?(binding===body.fingerprint?'match':'mismatch'):'unbound'};};
  const panel=createPanel({document:{getElementById:el},window:win,api,isActive:()=>active,sessionEnded:()=>{active=false;panel.deactivate();}});
  return{p,el,win,panel,apiCalls,get binding(){return binding;},expire(){auth=false;}};
}
test('0.19.0 adapter uses the documented connection and account calls, returns only allowed fields',async()=>{
 const p=fakeProvider();const a=await loadAccount(p,webcrypto,true);assert.deepEqual(p.calls,['isConnected','connect','isConnected','isLocked','account']);assert.equal(a.alias,'Test account');assert.match(a.fingerprint,/^[0-9a-f]{64}$/);assert.equal(a.network,'MAINNET · по формату адреса');assert.deepEqual(Object.keys(a).sort(),['alias','birthday','fingerprint','id','network','shielded','transparent']);
 assert.equal((await loadAccount(p,webcrypto,true)).fingerprint,a.fingerprint);assert.equal(p.calls.filter(x=>x==='connect').length,1);
 p.data.shielded.address='u1different';assert.equal((await readAccount(p,webcrypto)).fingerprint,a.fingerprint,'address rotation should not change binding');
 p.data.shielded.id='other';assert.notEqual((await readAccount(p,webcrypto)).fingerprint,a.fingerprint);
});
test('missing, disconnected and locked extensions fail without reading account',async()=>{
 await assert.rejects(loadAccount(undefined,webcrypto,true),{code:'missing'});const p=fakeProvider();await assert.rejects(loadAccount(p,webcrypto,false),{code:'disconnected'});p.connected=true;p.locked=true;await assert.rejects(readAccount(p,webcrypto),{code:'locked'});assert.ok(!p.calls.includes('account'));
});
test('panel: explicit connection then explicit bind, mismatch hides data; explicit unbind',async()=>{
 const h=harness();await h.panel.activate();assert.deepEqual(h.p.calls,[]);await h.el('connectZillions').onclick();assert.equal(h.binding,null);assert.equal(h.el('zillionsAccount').hidden,false);assert.equal(h.el('bindZillions').hidden,false);
 await h.el('bindZillions').onclick();assert.ok(h.binding);assert.equal(h.el('zillionsState').textContent,'Привязан');assert.ok(h.apiCalls.every(([,body])=>!body||!('address' in body)&&!('alias' in body)));
 h.p.data.shielded.id='other';h.win.dispatchEvent(new Event('zc-account-changed'));assert.equal(h.el('zillionsAccount').hidden,true);assert.equal(h.el('zillionsShielded').textContent,'');await h.el('refreshZillions').onclick();assert.equal(h.el('zillionsState').textContent,'Другой аккаунт');assert.equal(h.el('zillionsAccount').hidden,true);
 await h.el('unbindZillions').onclick();assert.equal(h.binding,null);await h.el('disconnectZillions').onclick();assert.equal(h.p.connected,false);
});
test('session expiry and async response after logout do not display wallet data',async()=>{
 const h=harness();await h.panel.activate();h.expire();await h.el('connectZillions').onclick();assert.deepEqual(h.p.calls,[]);assert.equal(h.el('zillionsAccount').hidden,true);
 const g=harness();await g.panel.activate();let release;const gate=new Promise(r=>release=r);g.p.account=async()=>{await gate;return g.p.data;};const task=g.el('connectZillions').onclick();await new Promise(r=>setImmediate(r));g.panel.deactivate();release();await task;assert.equal(g.el('zillionsAccount').hidden,true);assert.equal(g.el('zillionsShielded').textContent,'');
});
test('balance requires explicit consent and disappears on wallet/account changes',async()=>{
 const h=harness();await h.panel.activate();await h.el('connectZillions').onclick();assert.equal(h.el('balanceSection').hidden,true);await h.el('bindZillions').onclick();assert.equal(h.el('balanceSection').hidden,false);
 let calls=0;h.win.fetch=async()=>{calls++;};h.win.ZFaceBalance={client(){calls++;return {async transparent(){return 200;},async shielded(){return {value:400,tip:120};}};},format:v=>String(v)};
 await h.el('scanBalance').onclick();assert.equal(calls,0);
 h.el('balanceConsent').checked=true;h.el('balanceConsent').onchange();await h.el('scanBalance').onclick();assert.equal(calls,1);assert.match(h.el('shieldedBalance').textContent,/400/);
 h.win.dispatchEvent(new Event('zc-extension-locked'));assert.equal(h.el('balanceSection').hidden,true);assert.equal(h.el('shieldedBalance').textContent,'Экранированные: —');assert.equal(h.el('balanceConsent').checked,false);
});

test('receive QR is available only for the bound account and cleared upon disconnect',async()=>{
 const h=harness();await h.panel.activate();await h.el('connectZillions').onclick();
 await h.el('makeQR').onclick();assert.ok(!h.apiCalls.some(([p])=>p==='/api/receive'));
 await h.el('bindZillions').onclick();assert.equal(h.el('receiveFormat').value,'address');await h.el('makeQR').onclick();
 assert.equal(h.el('receiveResult').hidden,false);assert.equal(h.el('receiveUri').textContent,h.p.data.shielded.address);
 const req=h.apiCalls.find(([p])=>p==='/api/receive')[1];assert.deepEqual(req,{address:h.p.data.shielded.address,amount:'',network:'mainnet',format:'address'});
 h.el('receiveFormat').value='payment';h.el('receiveFormat').onchange();assert.equal(h.el('receiveResult').hidden,true);
 h.el('receiveAmount').value='0.01';await h.el('makeQR').onclick();
 assert.equal(h.el('receiveUri').textContent,'zcash:'+h.p.data.shielded.address+'?amount=0.01');
 assert.equal(h.apiCalls.filter(([p])=>p==='/api/receive').at(-1)[1].format,'payment');
 h.win.dispatchEvent(new Event('zc-connection-revoked'));assert.equal(h.el('receiveResult').hidden,true);assert.equal(h.el('receiveUri').textContent,'');
});
test('history is rendered only after a completed and consented read, reset on lock',async()=>{
 const h=harness();await h.panel.activate();await h.el('connectZillions').onclick();await h.el('bindZillions').onclick();
 h.win.fetch=async()=>{};h.win.ZFaceBalance={client(){return {async transparent(){return 0;},async shielded(_a,_b,_c,opts){assert.equal(opts.history,true);return {value:123,tip:120,history:{count:2,rows:[{height:120,txIndex:0,net:-333},{height:100,txIndex:2,net:456}]}};}};},format:String};
 h.el('balanceConsent').checked=true;h.el('includeHistory').checked=true;await h.el('scanBalance').onclick();
 assert.match(h.el('historyRows').textContent,/Расход/);assert.match(h.el('historyRows').textContent,/Поступление/);h.panel.deactivate();assert.equal(h.el('historyRows').textContent,'');
});
