'use strict';
const $=id=>document.getElementById(id);
let stream=null,frames=[],mode='register',enrolled=false,credential=null,issued=null,busy=false,challenge=null;
function message(text,type=''){ $('status').textContent=text; $('status').dataset.type=type; }
async function api(path,body){ const options=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}; const result=await fetch(path,{...options,cache:'no-store',credentials:'same-origin'}); const data=await result.json(); if(!result.ok){const e=new Error(typeof data.detail==='string'?data.detail:'Некорректный запрос.');e.status=result.status;throw e;} return data; }
function controls(){
 const reg=mode==='register';
 $('count').textContent=reg?frames.length+' / 3':challenge?challenge.step+' / '+challenge.total:'— / 5';
 $('capture').textContent=reg?'Сделать снимок':'Проверить положение';
 $('capture').disabled=!stream||busy||(!reg&&!challenge);
 $('register').disabled=busy||enrolled||frames.length!==3||!$('consent').checked;
 $('login').disabled=busy||!credential||!stream||!!challenge;
 $('login').textContent=challenge?'Проверка выполняется':'Начать проверку лица';
 $('cameraBtn').disabled=busy;$('regTab').disabled=busy||enrolled;$('loginTab').disabled=busy||!enrolled;
 $('keyFile').disabled=busy||!!challenge;
}
function poseInstruction(pose){
 return {center:'Посмотрите прямо в камеру',left:'Поверните нос к левому краю изображения',right:'Поверните нос к правому краю изображения'}[pose]||'Повторите положение лица';
}
function showChallenge(extra=''){if(challenge)message('Шаг '+challenge.step+' из '+challenge.total+': '+poseInstruction(challenge.pose)+'. '+extra);}
function stopCamera(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;} $('video').srcObject=null;$('cameraPlaceholder').hidden=false;$('cameraStatus').textContent='OFF';$('cameraBtn').textContent='Включить камеру';controls();}
function clearWallet(){zillionsPanel.deactivate();paymentPanel.reset();trackingPanel.reset();$('trackingSection').open=false;$('paymentSection').open=false;$('auditSection').open=false;$('auditRows').textContent='';auditRevision++;$('sessionRemaining').textContent='';$('testnetSection').open=false;walletRevision++;$('transactions').replaceChildren();$('amount').textContent='—';$('address').textContent='';$('network').textContent='';$('walletStatus').textContent='';$('mode').textContent='—';}
function setMode(next){clearWallet();mode=next; frames=[]; challenge=null; stopCamera(); $('auth').hidden=false; $('dashboard').hidden=true; $('regTab').classList.toggle('selected',mode==='register');$('loginTab').classList.toggle('selected',mode==='login');$('heading').textContent=mode==='register'?'Создать ключ':'Подтвердить доступ';$('hint').textContent=mode==='register'?'Сделайте три снимка своего лица с небольшим изменением ракурса.':'Загрузите .key, включите камеру и выполните случайную последовательность движений.';$('regFields').hidden=mode!=='register';$('loginFields').hidden=mode!=='login';$('keyReady').hidden=true;message('');controls();}
async function startCamera(){if(stream){stopCamera();return;} if(!navigator.mediaDevices?.getUserMedia){message('Камера доступна только через localhost и поддерживаемый браузер.','error');return;}try{stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false});$('video').srcObject=stream;await $('video').play();$('cameraPlaceholder').hidden=true;$('cameraStatus').textContent='LIVE';$('cameraBtn').textContent='Выключить камеру';if(challenge)showChallenge();else message('Расположите одно лицо в рамке.');controls();}catch(e){stopCamera();message('Не удалось включить камеру. Проверьте разрешения и подключение.','error');}}
function getFrame(){
 let v=$('video');if(!v.videoWidth||!stream)return null;
 let c=$('canvas'),scale=Math.min(1,800/Math.max(v.videoWidth,v.videoHeight));c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
 c.getContext('2d').drawImage(v,0,0,c.width,c.height);
 const frame=c.toDataURL('image/jpeg',.85).split(',')[1];c.getContext('2d').clearRect(0,0,c.width,c.height);return frame;
}
async function capture(){
 const frame=getFrame();if(!frame)return;
 if(mode==='login'){if(challenge)await loginStep(frame);return;}
 if(frames.length===3)frames=[];frames.push(frame);message(frames.length===3?'Снимки готовы. Продолжите регистрацию.':'Кадр сохранён в памяти. Немного измените ракурс.');controls();
}
function download(){if(!issued)return;const blob=new Blob([JSON.stringify(issued.credential,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=issued.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function register(){busy=true;controls();message('Создаём защищённый шаблон и ключ…');try{issued=await api('/api/register',{frames,consent:$('consent').checked});enrolled=true;frames=[];stopCamera();$('regFields').hidden=true;$('keyReady').hidden=false;download();message('Регистрация завершена.','ok');}catch(e){frames=[];message(e.message,'error');}finally{busy=false;controls();}}
async function readKey(){credential=null;try{const f=$('keyFile').files[0];if(!f)return;if(f.size>2048)throw Error('Слишком большой файл.');const data=JSON.parse(await f.text());if(data.format!=='ZFace-key-v1'||typeof data.id!=='string'||typeof data.key!=='string')throw Error('Это не ключ ZFace.');credential=data;message('Файл загружен. Включите камеру и начните проверку.');}catch(e){message('Не удалось прочитать .key: '+e.message,'error');}finally{controls();}}
async function login(){
 busy=true;controls();message('Проверяем ключ…');
 try{challenge=await api('/api/login/start',{key:credential});showChallenge('Нажмите «Проверить положение», когда будете готовы.');}
 catch(e){challenge=null;message(e.message,'error');}
 finally{busy=false;controls();}
}
async function loginStep(frame){
 busy=true;controls();
 try{
  const result=await api('/api/login/step',{challenge:challenge.challenge,frame});
  if(result.authenticated){challenge=null;frames=[];credential=null;$('keyFile').value='';stopCamera();await dashboard();return;}
  challenge={...challenge,...result};showChallenge(result.message||'Нажмите «Проверить положение».');
 }catch(e){if(e.status!==429)challenge=null;message(e.message,'error');}
 finally{busy=false;controls();}
}
async function dashboard(){$('auth').hidden=true;$('dashboard').hidden=false;issued=null;lastActivity=0;await zillionsPanel.activate();await checkLock();}
let walletRevision=0;
async function refresh(){ const r=++walletRevision; if($('dashboard').hidden)return; $('walletStatus').textContent='Загрузка…'; $('transactions').replaceChildren(); $('amount').textContent='—';$('address').textContent='';$('network').textContent='';$('mode').textContent='Загрузка';try{const d=await api('/api/zcash');if(r!==walletRevision||$('dashboard').hidden)return;$('mode').textContent=d.mode==='demo'?'DEMO · НЕ РЕАЛЬНЫЕ ДАННЫЕ':'LIVE · TESTNET';$('amount').textContent=d.received;$('network').textContent=d.mode==='demo'?'Симуляция — подключите локальный zcashd для реальных данных.':`Сеть: ${d.network} · Блок: ${d.height??'—'}`;$('address').textContent=d.address;for(const tx of d.transactions){const row=document.createElement('div');row.className='transaction';const info=document.createElement('div'),label=document.createElement('small'),conf=document.createElement('small'),amt=document.createElement('b');label.textContent=tx.txid;conf.textContent=tx.confirmations==null?'Входящая запись':`Подтверждений: ${tx.confirmations}`;info.append(label,conf);amt.textContent='+'+tx.amount+' ZEC';row.append(info,amt);$('transactions').append(row);}$('walletStatus').textContent=d.transactions.length?'':'Нет входящих записей.';}catch(e){if(r!==walletRevision||$('dashboard').hidden)return;$('walletStatus').textContent=e.message;$('walletStatus').dataset.type='error';if(e.message.includes('авторизацию'))setMode('login');}}
const sessionEnded=()=>{setMode('login');message('ZFace заблокирован. Войдите снова.');};
const zillionsPanel=window.ZFaceZillions.createPanel({document,window,api,isActive:()=>$('dashboard').hidden===false,sessionEnded});
const trackingPanel=window.ZFaceTracking.create({document,window,api,isActive:()=>$('dashboard').hidden===false});
const paymentPanel=window.ZFacePayment.create({document,window,api,isActive:()=>$('dashboard').hidden===false,poseInstruction,getTestnetAccount:()=>zillionsPanel.testnetAccount(),onTrack:txid=>trackingPanel.prefill(txid)});
let auditRevision=0,lastActivity=0,checkingLock=false;
const auditLabels={registered:'Регистрация владельца',login_success:'Успешный вход',login_failed:'Вход отклонён',login_limited:'Лимит попыток',challenge_expired:'Истекла проверка',logout:'Ручная блокировка',idle_lock:'Автоблокировка (без действий)',session_expired:'Истёк срок сессии',payment_prepared:'Подготовлен Testnet-черновик',payment_failed:'Подготовка черновика отклонена',testnet_sign_authorized:'Разрешена подпись Testnet',testnet_submitted:'Testnet узел принял транзакцию'};
async function refreshAudit(){
 const rev=++auditRevision;if($('dashboard').hidden)return;
 $('auditRows').textContent='Загрузка…';
 try{
  const d=await api('/api/audit');if(rev!==auditRevision||$('dashboard').hidden)return;
  $('auditRows').textContent=d.events.length?d.events.map(e=>new Date(e.timestamp).toLocaleString(window.ZFaceI18n?.locale()||'ru-RU')+' · '+(auditLabels[e.action]||'Событие')).join('\n'):'Нет событий.';
 }catch(e){if(rev===auditRevision&&!$('dashboard').hidden)$('auditRows').textContent='Не удалось получить журнал.';}
}
$('refreshAudit').onclick=refreshAudit;
$('auditSection').addEventListener('toggle',()=>{if($('auditSection').open&&!$('dashboard').hidden)refreshAudit();});
async function checkLock(){
 if($('dashboard').hidden||checkingLock)return;checkingLock=true;
 try{const d=await api('/api/status');if($('dashboard').hidden)return;if(!d.authenticated){sessionEnded();return;}const n=d.seconds_left;$('sessionRemaining').textContent=Number.isFinite(n)?'До блокировки: '+Math.floor(n/60)+':'+String(n%60).padStart(2,'0'):'';}
 catch(e){if(!$('dashboard').hidden){setMode('login');message('Связь с сервером потеряна.','error');}}
 finally{checkingLock=false;}
}
// Status polling is deliberately not an activity signal. Only actual UI actions renew idle TTL.
async function onActivity(e){
 if(!e.isTrusted||$('dashboard').hidden||document.hidden||Date.now()-lastActivity<5000)return;
 lastActivity=Date.now();try{await api('/api/activity',{});}catch(e){if(!$('dashboard').hidden&&e.status===401)sessionEnded();}
}
for(const event of ['pointerdown','keydown','touchstart','wheel'])document.addEventListener(event,onActivity,{passive:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkLock();});
$('testnetSection').addEventListener('toggle',()=>{if($('testnetSection').open&&!$('dashboard').hidden)refresh();});
$('regTab').onclick=()=>setMode('register');$('loginTab').onclick=()=>{issued=null;setMode('login');};$('cameraBtn').onclick=startCamera;$('capture').onclick=capture;$('consent').onchange=controls;$('register').onclick=register;$('download').onclick=download;$('goLogin').onclick=()=>{issued=null;setMode('login');};$('keyFile').onchange=readKey;$('login').onclick=login;$('refresh').onclick=refresh;$('logout').onclick=async()=>{clearWallet();$('dashboard').hidden=true;try{await api('/api/logout',{});setMode('login');}catch(e){setMode('login');message('Не удалось завершить серверную сессию. Перезапустите приложение.','error');}};window.addEventListener('pagehide',()=>{clearWallet();stopCamera();frames=[];credential=null;issued=null;challenge=null;});
window.addEventListener('pageshow',e=>{if(e.persisted)window.location.reload();});
(async()=>{try{const d=await api('/api/status');enrolled=d.enrolled;if(d.authenticated){await dashboard();}else{setMode(enrolled?'login':'register');}}catch(e){message('Не удалось подключиться к локальному серверу.','error');}})();

setInterval(checkLock,5000);
