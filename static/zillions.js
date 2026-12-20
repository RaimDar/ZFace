'use strict';
// Adapter written against Zillions Keychain v0.19.0 (b1d5b5e).
// Account metadata and optional read-only balance. Never sign or send transactions.
(function(root){
  const METHODS=['connect','disconnect','isConnected','isLocked','account'];
  class WalletError extends Error { constructor(code,message){super(message);this.code=code;} }
  function getProvider(candidate){
    if(!candidate||!METHODS.every(name=>typeof candidate[name]==='function')){
      throw new WalletError('missing','Zillions Keychain не обнаружен или версия несовместима. Откройте ZFace в браузере с расширением.');
    }
    return candidate;
  }
  function validString(value,max=1024){return typeof value==='string'&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value);}
  function networkHint(shielded,transparent){
    const type = a => /^u1|^zs1|^t[13]/.test(a)?'mainnet':/^(utest1|ztestsapling1|tm|t2)/.test(a)?'testnet':/^(uregtest1|zregtestsapling1)/.test(a)?'regtest':null;
    const kinds=[type(shielded),type(transparent)].filter(Boolean);
    if(!kinds.length||new Set(kinds).size>1)return 'Сеть не подтверждена';
    return `${kinds[0].toUpperCase()} · по формату адреса`;
  }
  async function fingerprint(ids,cryptoApi){
    const buf=await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['ZFace-Zillions-v1',ids[0],ids[1]])));
    return Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,'0')).join('');
  }
  function call(provider,method,ms=12000,...args){
    let timer;
    const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new WalletError('timeout','Zillions не ответил вовремя. Проверьте окно расширения.')),ms);});
    return Promise.race([Promise.resolve().then(()=>provider[method](...args)),limit]).finally(()=>clearTimeout(timer));
  }
  async function readAccount(provider,cryptoApi){
    if(await call(provider,'isConnected')!==true)throw new WalletError('disconnected','Сайт ещё не подключён. Нажмите «Подключить Zillions».');
    if(await call(provider,'isLocked')!==false)throw new WalletError('locked','Разблокируйте Zillions Keychain и нажмите «Обновить».');
    const account=await call(provider,'account');
    if(!account||!account.shielded||!validString(account.shielded.id,256)||!validString(account.shielded.address))throw new WalletError('account','Zillions не вернул выбранный экранированный аккаунт. Проверьте выбор аккаунта.');
    const shielded=account.shielded, transparent=account.transparent;
    const tid=transparent&&validString(transparent.id,256)?transparent.id:'';
    const taddr=transparent&&validString(transparent.address)?transparent.address:'';
    return {alias:validString(shielded.alias,160)?shielded.alias:'Аккаунт Zillions',shielded:shielded.address,transparent:taddr,network:networkHint(shielded.address,taddr),fingerprint:await fingerprint([shielded.id,tid],cryptoApi),id:shielded.id,birthday:Number.isSafeInteger(shielded.birthday)&&shielded.birthday>=0?shielded.birthday:null};
  }
  async function loadAccount(provider,cryptoApi,requestConnection=false){
    provider=getProvider(provider);
    if(requestConnection&&await call(provider,'isConnected')!==true)await call(provider,'connect',120000);
    return readAccount(provider,cryptoApi);
  }
  function createPanel({document,window,api,isActive,sessionEnded}){
    const el=id=>document.getElementById(id);
    let epoch=0,revision=0,busy=false,active=false,bound=false,connected=false,draft=null,current=null,scan=null,bindingNetwork=null;
    const bindingPath=net=>net==='testnet'?'/api/zillions/testnet/binding':'/api/zillions/binding';
    const provider=()=>getProvider(window.zc);
    const resetHistory=()=>{el('historyRows').textContent='';el('historyNote').textContent='Синхронизируйте баланс с включённой историей.';};
    const clearQR=()=>{el('receiveResult').hidden=true;el('receiveQR').removeAttribute?.('src');el('downloadReceiveQR').removeAttribute?.('href');el('receiveUri').textContent='';};
    const resetReceive=()=>{clearQR();el('receiveStatus').textContent='';el('receiveFormat').value='address';el('receiveAmountGroup').hidden=true;el('receiveAmount').value='';};
    const resetBalance=()=>{resetHistory();if(scan)scan.abort();scan=null;el('balanceSection').hidden=true;el('balanceConsent').checked=false;el('balanceConsent').disabled=false;el('includeHistory').disabled=false;el('scanBalance').disabled=true;el('cancelBalance').hidden=true;el('shieldedBalance').textContent='Экранированные: —';el('transparentBalance').textContent='Открытый адрес: —';el('balanceProgress').textContent='Расчёт ещё не запущен.';};
    const hideAccount=()=>{resetBalance();resetReceive();el('receiveSection').hidden=true;el('receiveSection').open=false;el('historySection').hidden=true;el('historySection').open=false;draft=null;current=null;el('zillionsAccount').hidden=true;for(const id of ['zillionsAlias','zillionsShielded','zillionsTransparent','zillionsNetwork'])el(id).textContent='';el('bindZillions').hidden=true;};
    const say=(message='',kind='')=>{el('zillionsStatus').textContent=message;el('zillionsStatus').dataset.type=kind;};
    const badge=(label,kind='')=>{el('zillionsState').textContent=label;el('zillionsState').dataset.state=kind;};
    const still=t=>active&&isActive()&&epoch===t;
    const controls=()=>{
      el('connectZillions').hidden=!!current||!!draft;
      el('connectZillions').disabled=busy;
      el('refreshZillions').hidden=!connected&& !bound;
      el('disconnectZillions').hidden=!connected;
      el('unbindZillions').hidden=!bound||!bindingNetwork;
      el('bindZillions').hidden=!draft;
      for(const id of ['refreshZillions','disconnectZillions','unbindZillions','bindZillions'])el(id).disabled=busy;
    };
    function providerVersion(){
      try{const p=provider();let v=typeof p.version==='function'?p.version():'';el('providerVersion').textContent=validString(v,80)?`Keychain ${v}`:'Расширение обнаружено';return true;}catch(e){el('providerVersion').textContent='Расширение не обнаружено';return false;}
    }
    function showAccount(a){el('zillionsAlias').textContent=a.alias;el('zillionsShielded').textContent=a.shielded;el('zillionsNetwork').textContent=a.network;el('zillionsTransparent').textContent=a.transparent;el('transparentGroup').hidden=!a.transparent;el('zillionsAccount').hidden=false;}
    async function checkSession(t){const s=await api('/api/status');if(!still(t))return false;if(!s.authenticated){sessionEnded();return false;}return true;}
    function deactivate(){active=false;epoch++;revision++;busy=false;connected=false;bound=false;bindingNetwork=null;hideAccount();say();badge('Не подключено');controls();}
    async function activate(){deactivate();active=true;busy=true;controls();const t=epoch;providerVersion();el('zillionsHint').textContent='Подключите кошелёк, чтобы получить разрешённые сведения об аккаунте.';try{const b=await api('/api/zillions/binding');if(!still(t))return;bound=b.bound===true;controls();}catch(e){if(still(t))say('Не удалось проверить локальную привязку.','error');}finally{if(still(t)){busy=false;controls();}}}
    async function action(requestConnection,bind=false){
      if(!active||busy||!isActive())return;
      const t=epoch;const expected=bind&&draft?draft.fingerprint:null;bindingNetwork=null;hideAccount();busy=true;controls();badge('Проверка','warn');say(requestConnection?'Ожидание подтверждения в Zillions…':'Проверка аккаунта…');
      try{
        if(!await checkSession(t))return;
        const p=provider();providerVersion();
        if(requestConnection&&await call(p,'isConnected')!==true){await call(p,'connect',120000);}
        if(!await checkSession(t))return;
        connected=await call(p,'isConnected')===true;
        const readRevision=revision;
        const a=await readAccount(p,window.crypto);
        if(!still(t))return;
        if(readRevision!==revision)throw new WalletError('changed','Аккаунт или состояние кошелька изменились. Нажмите «Обновить».');
        if(bind&&expected!==a.fingerprint)throw new WalletError('changed','Выбранный аккаунт изменился. Проверьте его и повторите привязку.');
        if(!await checkSession(t))return;
        if(readRevision!==revision)throw new WalletError('changed','Состояние кошелька изменилось. Нажмите «Обновить».');
        bindingNetwork=/^TESTNET/.test(a.network)?'testnet':/^MAINNET/.test(a.network)?'mainnet':null;
        if(!bindingNetwork)throw new WalletError('network','Не удалось определить сеть аккаунта.');
        const result=await api(bindingPath(bindingNetwork),{fingerprint:a.fingerprint,action:bind?'bind':'check'});
        if(!still(t))return;
        bound=result.state!=='unbound';
        if(readRevision!==revision)throw new WalletError('changed','Состояние кошелька изменилось. Нажмите «Обновить».');
        if(!await checkSession(t))return;
        if(readRevision!==revision)throw new WalletError('changed','Состояние кошелька изменилось. Нажмите «Обновить».');
        if(result.state==='mismatch'){badge('Другой аккаунт','warn');say('Этот аккаунт отличается от привязанного. Выберите прежний аккаунт в Zillions или явно снимите привязку.','error');return;}
        if(result.state==='unbound'){draft=a;badge('Подключено','warn');showAccount(a);say('Проверьте адрес и подтвердите локальную привязку.');}
        else if(result.state==='match'){current=a;badge('Привязан','ok');showAccount(a);el('balanceSection').hidden=!/^MAINNET/.test(a.network);el('receiveSection').hidden=!/^MAINNET|^TESTNET/.test(a.network);el('historySection').hidden=!/^MAINNET/.test(a.network);say('Аккаунт получен из Zillions. Локальная привязка совпадает.','ok');}
        else throw new WalletError('binding','Неизвестное состояние привязки.');
      }catch(e){if(still(t)){hideAccount();badge(e.code==='locked'?'Заблокирован':'Требуется проверка','warn');say(e instanceof WalletError?e.message:'Zillions не завершил операцию. Проверьте расширение и подтверждение подключения.','error');}}
      finally{if(still(t)){busy=false;controls();}}
    }
    async function disconnect(){if(!active||busy||!isActive())return;const t=epoch;busy=true;controls();hideAccount();try{if(!await checkSession(t))return;await call(provider(),'disconnect');if(still(t)){connected=false;badge('Не подключено');say('Разрешение сайта отозвано. Локальная привязка сохранена.','ok');}}catch(e){if(still(t)){say('Не удалось отключить сайт. Проверьте Connected sites в Zillions.','error');}}finally{if(still(t)){busy=false;controls();}}}
    async function unbind(){if(!active||busy||!isActive()||!bindingNetwork)return;if(!(window.ZFaceI18n?message=>window.confirm(window.ZFaceI18n.translate(message)):message=>window.confirm(message))('Удалить локальную привязку '+bindingNetwork.toUpperCase()+'? Аккаунт и монеты в Zillions останутся без изменений.'))return;const t=epoch;busy=true;hideAccount();controls();try{if(!await checkSession(t))return;await api(bindingNetwork==='testnet'?'/api/zillions/testnet/unbind':'/api/zillions/unbind',{});if(still(t)){bound=false;badge(connected?'Подключено':'Не подключено','warn');say('Локальная привязка удалена. Можно выбрать другой аккаунт.','ok');}}catch(e){if(still(t))say('Не удалось удалить привязку.','error');}finally{if(still(t)){busy=false;controls();}}}
    function scanControls(){el('scanBalance').disabled=!current||!el('balanceConsent').checked||!!scan;el('cancelBalance').hidden=!scan;el('balanceConsent').disabled=!!scan;el('includeHistory').disabled=!!scan;}
    el('balanceConsent').onchange=scanControls;
    el('cancelBalance').onclick=()=>{if(scan){scan.abort();scan=null;resetHistory();el('balanceConsent').checked=false;el('shieldedBalance').textContent='Экранированные: —';el('transparentBalance').textContent='Открытый адрес: —';el('balanceProgress').textContent='Синхронизация отменена.';scanControls();}};
    el('scanBalance').onclick=async()=>{
      if(!active||!isActive()||!current||busy||scan||!el('balanceConsent').checked||!/^MAINNET/.test(current.network))return;
      const t=epoch,r=revision,a=current,controller=new AbortController(),withHistory=!!el('includeHistory').checked;scan=controller;resetHistory();scanControls();
      const valid=()=>still(t)&&revision===r&&current===a&&scan===controller&&!controller.signal.aborted;
      const guard=async()=>{if(!valid()||!await checkSession(t)||!valid())throw new Error('Сессия завершена.');};
      const guardWallet=async()=>{await guard();let live;try{live=await readAccount(provider(),window.crypto);}catch(e){if(valid()){revision++;hideAccount();badge('Требуется проверка','warn');say('Кошелёк недоступен. Обновите данные.');controls();}throw e;}await guard();if(live.fingerprint!==a.fingerprint||live.shielded!==a.shielded||live.transparent!==a.transparent||live.birthday!==a.birthday){revision++;hideAccount();badge('Требуется проверка','warn');say('Аккаунт изменился. Обновите данные.');controls();throw new Error('Аккаунт изменился.');}};
      el('shieldedBalance').textContent='Экранированные: —';el('transparentBalance').textContent='Открытый адрес: —';el('balanceProgress').textContent='Проверка аккаунта…';
      try{
        await guardWallet();
        const b=await api('/api/zillions/binding',{fingerprint:a.fingerprint,action:'check'});if(!valid()||b.state!=='match')throw new Error('Привязка не совпадает.');
        const balance=window.ZFaceBalance,reader=balance.client({fetch:window.fetch.bind(window),signal:controller.signal,guard:guardWallet});
        const errors=[];
        if(a.transparent){try{el('balanceProgress').textContent='Чтение открытого адреса…';const value=await reader.transparent(a.transparent);await guardWallet();el('transparentBalance').textContent='Открытый адрес: '+balance.format(value);}catch(e){if(!valid())return;errors.push('Открытый адрес: '+(e.message||'ошибка'));}}
        if(!valid())return;
        let tip=null;
        try{
          const p=provider();
          // Check account and session before each extension decryption; pass no viewing/spending keys.
          const adapter={
            async accountInfo(id){await guardWallet();if(typeof p.accountInfo!=='function')throw new Error('accountInfo не поддерживается.');return call(p,'accountInfo',60000,id);},
            async decryptCompact(args){await guardWallet();if(typeof p.decryptCompact!=='function')throw new Error('decryptCompact не поддерживается.');return call(p,'decryptCompact',120000,args);},
            async decryptFull(args){await guardWallet();if(typeof p.decryptFull!=='function')throw new Error('decryptFull не поддерживается.');return call(p,'decryptFull',120000,args);}
          };
          const result=await reader.shielded(adapter,{id:a.id,birthday:a.birthday},msg=>{if(valid())el('balanceProgress').textContent=msg;},{history:withHistory});
          await guardWallet();el('shieldedBalance').textContent='Экранированные: '+balance.format(result.value);tip=result.tip;
          if(withHistory){
            if(result.history){
              const {rows,count}=result.history;
              el('historyNote').textContent=count?'Показано '+rows.length+' из '+count+' операций · по высоте блока':'Не найдено экранированных операций.';
              el('historyRows').textContent=rows.map(row=>{
                const kind=row.net>0?'Поступление':row.net<0?'Расход':'Без изменения';
                return kind+'  '+(row.net<0?'−':row.net>0?'+':'')+balance.format(Math.abs(row.net))+'\nБлок '+row.height+' · транзакция #'+row.txIndex;
              }).join('\n\n');
              el('historySection').open=true;
            }else el('historyNote').textContent=result.historyError||'История недоступна.';
          }
        }catch(e){if(!valid())return;if(withHistory)el('historyNote').textContent='История недоступна: синхронизация не завершена.';errors.push('Экранированные: '+(e.message||'ошибка'));}
        if(valid())el('balanceProgress').textContent=(tip!==null?'Снимок индексатора · последняя найденная высота '+tip+'. ':'')+(errors.length?errors.join(' · '):'Чтение завершено.');
      }catch(e){if(valid())el('balanceProgress').textContent='Не удалось синхронизировать: '+(e.message||'ошибка');}
      finally{if(scan===controller){scan=null;el('balanceConsent').checked=false;scanControls();}}
    };
    async function receiveGuard(a,t,r){
      if(!a||!still(t)||revision!==r||current!==a||!await checkSession(t))throw new Error('Сессия завершена.');
      const live=await readAccount(provider(),window.crypto);
      if(!still(t)||revision!==r||current!==a||live.fingerprint!==a.fingerprint||live.shielded!==a.shielded){throw new Error('Аккаунт изменился. Обновите данные.');}
      if(!await checkSession(t)||revision!==r||current!==a)throw new Error('Сессия завершена.');
    }
    el('receiveAmount').oninput=clearQR;
    el('receiveFormat').onchange=()=>{clearQR();el('receiveAmountGroup').hidden=el('receiveFormat').value!=='payment';el('receiveStatus').textContent='';};
    el('makeQR').onclick=async()=>{
      const a=current,t=epoch,r=revision;if(!a)return;el('makeQR').disabled=true;
      const format=el('receiveFormat').value==='payment'?'payment':'address';
      const amount=format==='payment'?el('receiveAmount').value.trim():'';
      clearQR();
      try{
        await receiveGuard(a,t,r);
        const network=/^MAINNET/.test(a.network)?'mainnet':/^TESTNET/.test(a.network)?'testnet':null;
        if(!network)throw new Error('Сеть не подтверждена.');
        const result=await api('/api/receive',{address:a.shielded,amount,network,format});
        await receiveGuard(a,t,r);
        if(el('receiveFormat').value!==format||(format==='payment'&&el('receiveAmount').value.trim()!==amount))return;
        const recipient=/^(?:u1|utest1|zs1|ztestsapling1)/i.test(a.shielded)?a.shielded.toLowerCase():a.shielded;
        const expected=format==='address'?recipient:'zcash:'+recipient+(result.amount?'?amount='+result.amount:'');
        if(typeof result.qr!=='string'||!result.qr.startsWith('data:image/png;base64,')||result.format!==format||result.recipient!==recipient||result.network!==network||result.payload!==expected)throw new Error('Некорректный QR.');
        el('receiveQR').src=result.qr;el('downloadReceiveQR').href=result.qr;el('receiveUri').textContent=result.payload;el('receiveResult').hidden=false;el('receiveStatus').textContent='QR создан локально и проверен декодированием.';
      }catch(e){if(still(t)&&revision===r)el('receiveStatus').textContent=e.message;}
      finally{el('makeQR').disabled=false;}
    };
    async function copyReceive(kind){
      const a=current,t=epoch,r=revision;if(!a)return;try{
        await receiveGuard(a,t,r);const value=kind==='address'?a.shielded:el('receiveUri').textContent;if(!value)throw new Error('Создайте QR.');
        await window.navigator.clipboard.writeText(value);if(still(t)&&revision===r)el('receiveStatus').textContent='Скопировано.';
      }catch(e){if(still(t)&&revision===r)el('receiveStatus').textContent='Не удалось скопировать. '+e.message;}
    }
    el('copyReceiveAddress').onclick=()=>copyReceive('address');el('copyReceiveUri').onclick=()=>copyReceive('uri');
    el('connectZillions').onclick=()=>action(true);el('refreshZillions').onclick=()=>action(false);el('bindZillions').onclick=()=>action(false,true);el('disconnectZillions').onclick=disconnect;el('unbindZillions').onclick=unbind;
    for(const name of ['zc-account-changed','zc-network-changed','zc-extension-locked','zc-extension-unlocked','zc-connection-revoked'])window.addEventListener(name,()=>{
      if(!active||!isActive())return;revision++;bindingNetwork=null;hideAccount();if(name==='zc-connection-revoked')connected=false;badge(name==='zc-extension-locked'?'Заблокирован':'Требуется проверка','warn');say('Состояние Zillions изменилось. Повторите проверку аккаунта.');controls();
    });
    return {activate,deactivate,testnetAccount:()=>active&&isActive()&&current&&/^TESTNET/.test(current.network)?{...current}:null};
  }
  const exports={getProvider,networkHint,fingerprint,readAccount,loadAccount,createPanel,WalletError};
  if(typeof module==='object'&&module.exports)module.exports=exports;else root.ZFaceZillions=exports;
})(typeof window==='undefined'?globalThis:window);
