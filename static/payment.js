'use strict';
// Testnet draft and explicitly authorized transparent transfer.
(function(root){
  function create({document,window,api,isActive,poseInstruction,getTestnetAccount,onTrack}){
    const $=id=>document.getElementById(id);
    let stream=null,key=null,challenge=null,draft=null,busy=false,epoch=0,plan=null,proved=null,core=null;
    const live=()=>$('paymentMode').value==='send';
    const valid=t=>isActive()&&epoch===t;
    function say(s='',kind=''){$('paymentStatus').textContent=s;$('paymentStatus').dataset.type=kind;}
    function controls(){
      $('paymentStart').textContent=live()?'Начать повторную проверку':'Подтвердить черновик';
      $('paymentStart').disabled=busy||!!challenge||!key||!stream||!$('paymentRecipient').value.trim()||!$('paymentAmount').value.trim()||(live()&&!plan);
      $('paymentRecipient').disabled=$('paymentAmount').disabled=$('paymentKey').disabled=$('paymentMode').disabled=busy||!!challenge;
      $('preparePlan').disabled=busy||!!challenge||!$('testnetConsent').checked||!$('paymentRecipient').value.trim()||!$('paymentAmount').value.trim();
      $('testnetConsent').disabled=busy||!!challenge;
      $('signTestnet').disabled=busy||!draft||!plan||!!proved;
      $('broadcastTestnet').disabled=busy||!proved;
      $('paymentCapture').disabled=busy||!challenge||!stream;
      $('paymentCameraBtn').disabled=busy;
      $('paymentCancel').hidden=!(challenge||stream||key||busy||draft||plan);
      $('paymentCameraBtn').textContent=stream?'Выключить камеру':'Включить камеру';
    }
    function stop(){
      if(stream)stream.getTracks().forEach(t=>t.stop());
      stream=null;$('paymentVideo').srcObject=null;$('paymentCamera').hidden=true;
    }
    function clearDraft(){draft=null;proved=null;$('paymentResult').hidden=true;$('sendActions').hidden=true;$('signedDetails').hidden=true;for(const id of ['draftAddress','draftAmount','draftUri','testnetTxid'])$(id).textContent='';}
    function clearPlan(){plan=null;core=null;$('planDetails').hidden=true;for(const id of ['planSource','planInputBalance','planRecipient','planAmount','planFee','planChange','planChangeAddress'])$(id).textContent='';}
    function reset({fields=true}={}){
      epoch++;stop();key=challenge=null;busy=false;clearDraft();clearPlan();$('paymentKey').value='';$('testnetConsent').checked=false;
      if(fields){$('paymentRecipient').value='';$('paymentAmount').value='';$('paymentMode').value='draft';$('livePayment').hidden=true;}
      say();controls();
    }
    const hint=extra=>say('Шаг '+challenge.step+' из '+challenge.total+': '+poseInstruction(challenge.pose)+'. '+(extra||'Нажмите «Проверить положение».'));
    async function camera(){
      if(!isActive()||busy)return;
      if(stream){stop();controls();return;}
      const t=epoch;busy=true;controls();
      try{
        const s=await window.navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},facingMode:'user'},audio:false});
        if(!valid(t)){s.getTracks().forEach(track=>track.stop());return;}
        stream=s;$('paymentVideo').srcObject=s;await $('paymentVideo').play();
        if(valid(t)){$('paymentCamera').hidden=false;if(challenge)hint();else say('Камера готова.');}
      }catch(e){if(valid(t)){stop();say('Камера недоступна.','error');}}
      finally{if(valid(t)){busy=false;controls();}}
    }
    function frame(){
      const v=$('paymentVideo'),c=$('paymentCanvas');if(!stream||!v.videoWidth)return null;
      const scale=Math.min(1,800/Math.max(v.videoWidth,v.videoHeight));c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
      const ctx=c.getContext('2d');ctx.drawImage(v,0,0,c.width,c.height);const image=c.toDataURL('image/jpeg',.85).split(',')[1];ctx.clearRect(0,0,c.width,c.height);return image;
    }
    $('paymentKey').onchange=async()=>{
      const t=epoch;key=null;clearDraft();
      try{
        const f=$('paymentKey').files[0];if(!f||f.size>2048)throw Error('Выберите файл .key.');
        const data=JSON.parse(await f.text());if(!valid(t))return;
        if(data.format!=='ZFace-key-v1'||typeof data.id!=='string'||typeof data.key!=='string')throw Error('Неверный формат .key.');
        key=data;say('Файл загружен.');
      }catch(e){if(valid(t))say(e.message,'error');}
      finally{if(valid(t))controls();}
    };
    $('paymentCameraBtn').onclick=camera;
    $('paymentStart').onclick=async()=>{
      if(!isActive()||busy||challenge||!key||!stream)return;
      const t=epoch;busy=true;clearDraft();controls();say('Проверка ключа и тестового адреса…');
      try{
        if(live()){if(!plan)throw Error('Сначала рассчитайте план.');await walletGuard(plan.account,t);}
        const result=await api('/api/payment/start',{key,recipient:$('paymentRecipient').value.trim(),amount:$('paymentAmount').value.trim(),...(live()?{plan_id:plan.id,fee:plan.fee}:{})});
        if(!valid(t))return;
        challenge=result;key=null;$('paymentKey').value='';hint();
      }catch(e){if(valid(t)){key=null;$('paymentKey').value='';say(e.message,'error');}}
      finally{if(valid(t)){busy=false;controls();}}
    };
    $('paymentCapture').onclick=async()=>{
      if(!isActive()||busy||!challenge)return;
      const image=frame();if(!image)return;
      const t=epoch;busy=true;controls();
      try{
        const result=await api('/api/payment/step',{challenge:challenge.challenge,frame:image});
        if(!valid(t))return;
        if(result.prepared){
          if(result.draft?.network!=='testnet'||!result.draft.uri.startsWith('zcash:'))throw Error('Некорректный черновик.');
          draft=result.draft;if(live()&&(!plan||draft.plan_id!==plan.id||draft.fee!==plan.fee))throw Error('Авторизация не соответствует плану.');
          challenge=key=null;stop();$('draftAddress').textContent=draft.recipient;$('draftAmount').textContent=draft.amount+' tZEC';$('draftUri').textContent=draft.uri;$('paymentResult').hidden=false;
          $('sendActions').hidden=!live();$('draftNote').textContent=live()?'Проверьте план выше, затем откройте подтверждение в Testnet Zillions. Подпись не означает отправку.':'Черновик: перенесите адрес и сумму в тестовое приложение Zillions. Монеты не отправлены.';say('Проверка пройдена. Перевод НЕ отправлен.','ok');
        }else{challenge={...challenge,...result};hint(result.message);}
      }catch(e){if(valid(t)){if(e.status!==429){challenge=null;key=null;stop();}say(e.message,'error');}}
      finally{if(valid(t)){busy=false;controls();}}
    };
    $('paymentCancel').onclick=()=>{reset({fields:false});say('Черновик сброшен.');};
    for(const id of ['paymentRecipient','paymentAmount'])$(id).oninput=()=>{clearDraft();clearPlan();controls();};
    $('paymentMode').onchange=()=>{clearDraft();clearPlan();$('testnetConsent').checked=false;$('livePayment').hidden=!live();controls();};
    $('testnetConsent').onchange=()=>{if(!$('testnetConsent').checked){clearDraft();clearPlan();}controls();};
    async function walletGuard(expected,t){
      if(!valid(t))throw Error('Сессия завершена.');
      const bound=getTestnetAccount?.();
      if(!bound||!/^TESTNET/.test(bound.network)||bound.fingerprint!==expected.fingerprint||bound.transparent!==expected.transparent)throw Error('Подключите и привяжите отдельный Testnet аккаунт.');
      const status=await api('/api/status');
      if(!valid(t)||!status.authenticated)throw Error('Сессия завершена.');
      const p=window.ZFaceZillions.getProvider(window.zc);
      if(typeof p.version!=='function'||p.version()!=='0.19.0')throw Error('Для отправки нужна тестовая сборка Zillions 0.19.0.');
      const current=await window.ZFaceZillions.readAccount(p,window.crypto);
      if(!valid(t)||!/^TESTNET/.test(current.network)||current.fingerprint!==expected.fingerprint||current.transparent!==expected.transparent||current.shielded!==expected.shielded)throw Error('Аккаунт изменился.');
      if((await api('/api/zillions/testnet/binding',{fingerprint:expected.fingerprint,action:'check'})).state!=='match'||!valid(t))throw Error('Привязка изменилась.');
      return p;
    }
    $('preparePlan').onclick=async()=>{
      if(!isActive()||busy||challenge||!live()||!$('testnetConsent').checked)return;
      const t=epoch;busy=true;clearDraft();clearPlan();controls();say('Проверка Testnet аккаунта и планировщика…');
      try{
        const a=getTestnetAccount?.();if(!a)throw Error('Подключите отдельный Testnet аккаунт выше и привяжите его.');
        const recipient=$('paymentRecipient').value.trim(),amount=$('paymentAmount').value.trim(),kit=window.ZFaceTestnet;
        if(!kit.isT(recipient)||!kit.isT(a.transparent)||!a.transparent.startsWith('tm'))throw Error('Тестовая отправка поддерживает только прозрачные адреса tm… / t2….');
        const value=kit.zats(amount),status=await api('/api/testnet/status');if(!status.planner)throw Error('Запустите setup_testnet.bat, чтобы установить официальный планировщик.');
        const p=await walletGuard(a,t);
        core=await kit.loadCore();await walletGuard(a,t);
        if(typeof p.accountInfo!=='function'||typeof p.transparentAddresses!=='function'||typeof p.sendTransaction!=='function')throw Error('Версия Keychain несовместима.');
        const {transparentIndex}=await p.accountInfo(a.id);
        if(!Number.isSafeInteger(transparentIndex)||transparentIndex<0)throw Error('Нет индекса прозрачного адреса.');
        await walletGuard(a,t);
        const source=await p.transparentAddresses({account:a.id,scope:'external',from:transparentIndex,count:1});
        if(!Array.isArray(source)||source.length!==1||source[0]!==a.transparent)throw Error('Адрес не соответствует аккаунту.');
        const addresses=await p.transparentAddresses({account:a.id,scope:'internal',from:0,count:kit.INTERNAL_SCAN});
        if(!Array.isArray(addresses)||addresses.length!==kit.INTERNAL_SCAN)throw Error('Не удалось получить адреса сдачи.');
        await walletGuard(a,t);if(!$('testnetConsent').checked)throw Error('Нет согласия.');
        say('Чтение тестовых UTXO…');
        const candidates=addresses.map((address,index)=>({address,index})).filter(x=>x.address!==recipient&&x.address!==a.transparent);
        const result=await api('/api/testnet/prepare',{fingerprint:a.fingerprint,source:a.transparent,external_index:transparentIndex,candidates,recipient,amount,consent:true});
        await walletGuard(a,t);
        if(!valid(t))return;
        const verified=kit.validateSnapshot(result.snapshot,a.transparent,transparentIndex,candidates,recipient);
        const built=kit.planSend(core,result.snapshot,recipient,value);
        if(typeof result.plan_id!=='string')throw Error('Не получен план.');
        plan={...built,id:result.plan_id,account:a};
        for(const [id,text] of Object.entries({planSource:verified.addresses.join('\n'),planInputBalance:kit.fmt(verified.balance),planRecipient:recipient,planAmount:kit.fmt(built.amount),planFee:kit.fmt(built.fee),planChange:kit.fmt(built.change),planChangeAddress:built.changeAddress}))$(id).textContent=text;
        $('planDetails').hidden=false;say('План рассчитан. Загрузите .key и пройдите проверку лица.','ok');
      }catch(e){if(valid(t)){clearPlan();say(e.message,'error');}}
      finally{if(valid(t)){busy=false;controls();}}
    };
    $('signTestnet').onclick=async()=>{
      if(!isActive()||busy||!plan||!draft||proved||draft.plan_id!==plan.id)return;
      const t=epoch,authorized=plan;busy=true;controls();say('Проверка перед запросом подписи…');
      try{
        const p=await walletGuard(authorized.account,t);
        const r=await api('/api/testnet/authorize-sign',{plan_id:authorized.id});if(!r.authorized)throw Error('Подпись не разрешена.');
        await walletGuard(authorized.account,t);if(!valid(t)||plan!==authorized)return;
        say('Ожидание отдельного подтверждения в Zillions. Сверьте сумму, адрес и комиссию.');
        const signed=await p.sendTransaction({signer:authorized.account.transparent,account:authorized.account.id,proposal:authorized.proposal,wallet:authorized.wallet,trees:{},changeIndex:authorized.changeIndex});
        await walletGuard(authorized.account,t);if(!valid(t)||plan!==authorized)return;
        proved=window.ZFaceTestnet.verifySigned(core,authorized,signed);
        $('testnetTxid').textContent=proved.txid;$('signedDetails').hidden=false;say('Подпись проверена. Транзакция ещё не отправлена.','ok');
      }catch(e){if(valid(t)){clearDraft();clearPlan();say('Подпись не завершена. '+e.message,'error');}}
      finally{if(valid(t)){busy=false;controls();}}
    };
    $('broadcastTestnet').onclick=async()=>{
      if(!isActive()||busy||!plan||!proved)return;
      const t=epoch,authorized=plan,signed=proved;busy=true;controls();
      try{
        await walletGuard(authorized.account,t);
        if(!(window.ZFaceI18n?message=>window.confirm(window.ZFaceI18n.translate(message)):message=>window.confirm(message))('Отправить подписанную транзакцию только в Testnet? '+window.ZFaceTestnet.fmt(authorized.amount)+'; комиссия '+window.ZFaceTestnet.fmt(authorized.fee)))return;
        await walletGuard(authorized.account,t);
        if(!valid(t)||plan!==authorized)return;
        say('Отправка в подтверждённую тестовую сеть…');
        const result=await api('/api/testnet/broadcast',{plan_id:authorized.id,raw:signed.raw});
        if(!valid(t))return;
        if(!result.submitted||result.network!=='testnet')throw Error('Сервер не подтвердил отправку.');
        clearDraft();clearPlan();say('Testnet узел принял транзакцию. TXID: '+signed.txid,'ok');onTrack?.(signed.txid);
      }catch(e){if(valid(t)){clearDraft();clearPlan();say(e.message+' TXID: '+signed.txid+' Проверьте его перед новой попыткой.','error');onTrack?.(signed.txid);}}
      finally{if(valid(t)){busy=false;controls();}}
    };
    for(const event of ['zc-account-changed','zc-network-changed','zc-extension-locked','zc-connection-revoked'])window.addEventListener(event,()=>{if(live()&&(plan||busy)){reset({fields:false});say('Тестовая операция отменена: состояние кошелька изменилось.');}});
    async function copy(which){
      const t=epoch;if(!draft||!isActive())return;
      try{const status=await api('/api/status');if(!valid(t)||!status.authenticated||!draft)return;await window.navigator.clipboard.writeText(which==='address'?draft.recipient:draft.uri);if(valid(t))say('Скопировано.','ok');}catch(e){if(valid(t))say('Не удалось скопировать. Скопируйте текст вручную.','error');}
    }
    $('copyDraftAddress').onclick=()=>copy('address');$('copyDraftUri').onclick=()=>copy('uri');
    $('paymentSection').addEventListener('toggle',()=>{if(!$('paymentSection').open)reset();});
    controls();
    return {reset};
  }
  if(typeof module==='object'&&module.exports)module.exports={create};else root.ZFacePayment={create};
})(typeof window==='undefined'?globalThis:window);
