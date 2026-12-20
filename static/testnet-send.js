'use strict';
// Local testnet transparent transfer. The official zcore planner is installed separately.
(function(root){
 const MAX=2100000000000000, INTERNAL_SCAN=10;
 function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
 function from64(s){if(typeof s!=='string'||!s.length||s.length>150000)throw Error('Некорректная подписанная транзакция.');return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
 function zats(s){if(!/^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,8})?$/.test(s))throw Error('Некорректная сумма.');const [whole,fraction='']=s.split('.');const n=Number(BigInt(whole)*100000000n+BigInt(fraction.padEnd(8,'0')));if(!Number.isSafeInteger(n)||n<=0||n>MAX)throw Error('Некорректная сумма.');return n;}
 const isT=a=>typeof a==='string'&&/^(tm|t2)[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);
 const safe=n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX;
 const sum=rows=>rows.reduce((n,x)=>{if(!safe(x.value)||!safe(n+x.value))throw Error('Некорректная сумма плана.');return n+x.value;},0);
 const fmt=n=>Math.floor(n/1e8)+'.'+String(n%1e8).padStart(8,'0')+' tZEC';
 // Independently match node metadata to addresses derived by the connected Keychain.
 function validateSnapshot(snapshot,source,index,candidates,recipient){
   const bad=()=>{throw Error('Некорректный снимок Testnet.');};
   const validIndex=i=>Number.isSafeInteger(i)&&i>=0&&i<2**31;
   if(!snapshot||!validIndex(index)||!isT(source)||!source.startsWith('tm')||source===recipient||!Array.isArray(candidates)||!candidates.length||candidates.length>INTERNAL_SCAN)bad();
   const addresses=new Map([[source,{scope:'external',index}]]),indices=new Set();
   for(const c of candidates){
     if(!c||!validIndex(c.index)||c.index>=INTERNAL_SCAN||!isT(c.address)||!c.address.startsWith('tm')||addresses.has(c.address)||indices.has(c.index)||c.address===recipient)bad();
     addresses.set(c.address,{scope:'internal',index:c.index});indices.add(c.index);
   }
   if(!Number.isSafeInteger(snapshot.tip)||snapshot.tip<1||snapshot.tip>100000000||!Array.isArray(snapshot.utxos)||!snapshot.utxos.length||snapshot.utxos.length>100||!snapshot.change)bad();
   const seen=new Set(),funded=new Set();
   for(const u of snapshot.utxos){
     const derived=u&&addresses.get(u.address),k=u?.txid+':'+u?.index;
     if(!derived||u.scope!==derived.scope||u.address_index!==derived.index||typeof u.txid!=='string'||!(/^[0-9a-f]{64}$/).test(u.txid)||!Number.isSafeInteger(u.index)||u.index<0||u.index>0xffffffff||!safe(u.value)||u.value===0||!Number.isSafeInteger(u.height)||u.height<1||u.height>snapshot.tip||seen.has(k))bad();
     seen.add(k);funded.add(u.address);
   }
   const change=addresses.get(snapshot.change.address);
   if(!change||change.scope!=='internal'||change.index!==snapshot.change.index||funded.has(snapshot.change.address))bad();
   return {addresses:[...funded],balance:sum(snapshot.utxos)};
 }
 function planSend(core,snapshot,recipient,amount){
   if(!isT(recipient)||core.address_kind('test',recipient)!=='transparent')throw Error('Нужен корректный прозрачный адрес Testnet.');
   if(!isT(snapshot.change.address)||snapshot.change.address===recipient||!Array.isArray(snapshot.utxos)||!Number.isSafeInteger(snapshot.tip))throw Error('Некорректный снимок Testnet.');
   const wallet={tip:snapshot.tip,utxos:snapshot.utxos,notes:[]};
   const p=core.plan_send('test',wallet,{to:recipient,amount,from:'transparent',transparent_receiver:false,also:[]});
   if(!p||p.steps.length!==1||p.bucket!==undefined||!p.proposal?.length)throw Error('Неподдерживаемый план.');
   const step=p.steps[0];
   if(!Array.isArray(step.notes)||step.notes.length||![step.inputs,step.payments,step.change].every(a=>Array.isArray(a)&&a.every(x=>x.pool==='transparent'&&safe(x.value))))throw Error('Разрешены только прозрачные входы и выходы.');
   const fee=step.fee,spent=sum(step.inputs),paid=sum(step.payments),change=sum(step.change);
   if(!Number.isSafeInteger(fee)||fee<1||fee>100000||fee!==p.fee||amount!==paid||spent!==paid+change+fee||spent>sum(wallet.utxos))throw Error('Несогласованный план.');
   return {wallet,proposal:b64(Uint8Array.from(p.proposal)),fee,change,spent,changeIndex:snapshot.change.index,changeAddress:snapshot.change.address,recipient,amount};
 }
 function verifySigned(core,plan,proved){
   if(!proved||typeof proved.txid!=='string'||!/^[0-9a-f]{64}$/i.test(proved.txid))throw Error('Zillions не вернул TXID.');
   const raw=from64(proved.raw),tx=core.parse_transaction('test',plan.wallet.tip+1,raw);
   if(!tx||tx.txid!==proved.txid||tx.value_balance!==0||tx.nullifiers?.length||!Array.isArray(tx.inputs)||!Array.isArray(tx.outputs)||tx.expiry_height!==proved.expiryHeight)throw Error('Подписанная транзакция отличается от плана.');
   const map=new Map(plan.wallet.utxos.map(u=>[u.txid+':'+u.index,u.value]));const seen=new Set();let total=0;
   for(const x of tx.inputs){const k=x.txid+':'+x.index;if(seen.has(k)||!map.has(k))throw Error('Неожиданный вход.');seen.add(k);total+=map.get(k);}
   const expected=new Map([[plan.recipient,plan.amount]]);if(plan.change)expected.set(plan.changeAddress,plan.change);
   if(tx.outputs.length!==expected.size||total!==plan.spent||total-sum(tx.outputs)!==plan.fee)throw Error('Комиссия или число выходов изменились.');
   for(const x of tx.outputs){if(expected.get(x.address)!==x.value)throw Error('Получатель, сумма или сдача отличаются.');expected.delete(x.address);}
   return {raw:proved.raw,txid:proved.txid};
 }
 async function loadCore(){const z=await import('./zcore/zcore.js');await z.default();return z;}
 const exports={INTERNAL_SCAN,zats,isT,fmt,validateSnapshot,planSend,verifySigned,loadCore};
 if(typeof module==='object'&&module.exports)module.exports=exports;else root.ZFaceTestnet=exports;
})(typeof window==='undefined'?globalThis:window);
