'use strict';
// Read-only mainnet adapters for Zillions Keychain 0.19.0.
// No wallet keys, note data, or balances are persisted by ZFace.
(function(root){
  const INDEX='https://zcrawler.dev.heliax.app/api/v1';
  const LIGHT='https://zcash-mainnet.chainsafe.dev/cash.z.wallet.sdk.rpc.CompactTxStreamer';
  const CHUNK=16384, MAX_VALUE=21000000*100000000;
  const POOLS=['sapling','orchard','ironwood'];
  const decoder=new TextDecoder(),encoder=new TextEncoder();
  const fail=msg=>{throw new Error(msg);};
  const integer=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
  function reader(b){
    let i=0;
    return {get end(){return i===b.length;},byte(){if(i>=b.length)fail('Неполный ответ сервера.');return b[i++];},
      take(n){if(!integer(n)||n>b.length-i)fail('Неполный ответ сервера.');const a=b.subarray(i,i+n);i+=n;return a;},
      varint(){let n=0,scale=1;for(let j=0;j<8;j++){const x=this.byte();n+=(x&127)*scale;if(!integer(n))fail('Некорректное число.');if(x<128)return n;scale*=128;}fail('Некорректное число.');}};
  }
  function header(b){const r=reader(b);const min=r.varint(),mid=r.varint(),max=r.varint(),count=r.varint();if(min>mid||mid>max||!integer(count,CHUNK))fail('Некорректный блок индексатора.');return {min,max,count};}
  function encodeVar(n){const out=[];while(n>=128){out.push(n%128+128);n=Math.floor(n/128);}out.push(n);return out;}
  function encodeBytes(field,bytes){return Uint8Array.from([...encodeVar(field*8+2),...encodeVar(bytes.length),...bytes]);}
  function fields(b){const r=reader(b),out=new Map();while(!r.end){const tag=r.varint(),f=Math.floor(tag/8),w=tag%8;if(!f)fail('Некорректный protobuf.');let v;if(w===0)v=r.varint();else if(w===2)v=r.take(r.varint());else if(w===1||w===5){r.take(w===1?8:4);continue;}else fail('Неизвестный protobuf.');if(!out.has(f))out.set(f,[]);out.get(f).push(v);}return out;}
  const field=(m,n)=>m.get(n)?.[0];
  const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
  function frame(b){const out=new Uint8Array(5+b.length);new DataView(out.buffer).setUint32(1,b.length);out.set(b,5);return out;}
  function grpcMessages(b,status){
    const r=reader(b),messages=[];let trailers=false;
    while(!r.end){if(trailers)fail('Некорректный ответ lightwalletd.');const flag=r.byte(),len=new DataView(r.take(4).slice().buffer).getUint32(0),payload=r.take(len);
      if(flag===0x80){trailers=true;status=/^grpc-status:\s*(\d+)\s*$/im.exec(decoder.decode(payload))?.[1]??status;}
      else if(flag===0)messages.push(payload);else fail('Неподдерживаемый ответ lightwalletd.');
    }
    if(status!=='0')fail('lightwalletd не подтвердил успех запроса.');
    return messages;
  }
  function decodeSpent(bytes,n,minTip,locations=false){
    const r=reader(bytes),tip=r.varint(),count=r.varint(),spent=[];
    if(count!==n||tip<minTip)fail('Индексатор ещё не проверил все найденные ноты.');
    for(let i=0;i<n;i++){const flag=r.byte();if(flag===0)spent.push(locations?null:false);else if(flag===1){const height=r.varint(),txIndex=r.varint();r.varint();if(!height||height>tip)fail('Некорректная высота траты.');spent.push(locations?{height,txIndex}:true);}else fail('Некорректный статус ноты.');}
    if(!r.end)fail('Некорректный ответ о тратах.');
    return spent;
  }
  function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
  const format=value=>{if(!integer(value,MAX_VALUE))fail('Некорректная сумма.');return Math.floor(value/1e8)+'.'+String(value%1e8).padStart(8,'0')+' ZEC';};
  function sum(a,b){const n=a+b;if(!integer(n,MAX_VALUE))fail('Некорректная сумма.');return n;}
  // Group received notes and consumed owned notes by the mined transaction.
  // Change cancels spent inputs in the net flow; no assumption about recipients/fees.
  function historyRows(all){
    const groups=new Map();
    function add(loc,field,value){
      if(!loc||!integer(loc.height)||!loc.height||!integer(loc.txIndex))fail('Нет координат операции.');
      const key=loc.height+':'+loc.txIndex,row=groups.get(key)||{height:loc.height,txIndex:loc.txIndex,received:0,spent:0};
      row[field]=sum(row[field],value);groups.set(key,row);
    }
    for(const {notes} of all)for(const n of notes){add(n.received,'received',n.value);if(n.spent)add(n.spent,'spent',n.value);}
    const ordered=[...groups.values()].sort((a,b)=>b.height-a.height||b.txIndex-a.txIndex);
    return {rows:ordered.slice(0,50).map(r=>({...r,net:r.received-r.spent})),count:ordered.length};
  }
  function client({fetch:fetcher,signal,guard}){
    async function go(){if(signal.aborted)fail('Синхронизация остановлена.');await guard();if(signal.aborted)fail('Синхронизация остановлена.');}
    async function req(url,opts={},allow404=false){
      await go();const controller=new AbortController(),abort=()=>controller.abort();
      signal.addEventListener('abort',abort,{once:true});const timer=setTimeout(abort,45000);
      try{
        const r=await fetcher(url,{...opts,signal:controller.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
        if(!r.ok&&!(allow404&&r.status===404))fail('Сервер синхронизации: HTTP '+r.status+'.');
        // Read before removing the timeout, so it also covers slow response bodies.
        const bytes=opts.method==='HEAD'?new Uint8Array():new Uint8Array(await r.arrayBuffer());
        await go();return {bytes,url:r.url,headers:r.headers};
      }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
    }
    async function rpc(method,bytes=new Uint8Array()){
      const r=await req(LIGHT+'/'+method,{method:'POST',headers:{'content-type':'application/grpc-web+proto','x-grpc-web':'1'},body:frame(bytes)});
      const result=grpcMessages(r.bytes,r.headers.get('grpc-status'));if(result.length!==1)fail('Неполный ответ lightwalletd.');return fields(result[0]);
    }
    async function transparent(address){
      if(!/^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(address))fail('Нет корректного прозрачного адреса Mainnet.');
      const info=await rpc('GetLightdInfo'),chains=[...info.values()].flat().filter(v=>v instanceof Uint8Array).map(v=>decoder.decode(v).trim().toLowerCase());
      if(chains.find(v=>v==='main'||v==='test')!=='main')fail('lightwalletd не подтвердил Mainnet.');
      const result=await rpc('GetAddressUtxos',encodeBytes(1,encoder.encode(address)));
      let value=0;const seen=new Set();
      for(const entry of result.get(1)??[]){if(!(entry instanceof Uint8Array))fail('Некорректный UTXO.');const m=fields(entry),tx=field(m,1),index=field(m,2)??0,amount=field(m,4)??0,height=field(m,5),addr=field(m,6);
        if(!(tx instanceof Uint8Array)||tx.length!==32||!integer(index)||!integer(amount,MAX_VALUE)||!integer(height)||!height||!(addr instanceof Uint8Array)||decoder.decode(addr)!==address)fail('Некорректный UTXO.');
        const id=hex(tx)+':'+index;if(seen.has(id))fail('Повторяющийся UTXO.');seen.add(id);value=sum(value,amount);
      }
      return value;
    }
    async function shielded(provider,account,progress,{history=false}={}){
      if(typeof provider.accountInfo!=='function'||typeof provider.decryptCompact!=='function')fail('Версия Zillions не поддерживает синхронизацию.');
      const net=await req(INDEX+'/network');if(decoder.decode(net.bytes).trim().toLowerCase()!=='main')fail('Индексатор не подтвердил Mainnet.');
      await go();const {pools}=await provider.accountInfo(account.id);await go();
      // accountInfo also returns a site storageKey. Never retain/use that key.
      if(!Array.isArray(pools)||!pools.length||pools.some(p=>!POOLS.includes(p))||new Set(pools).size!==pools.length)fail('Не удалось определить поддерживаемые пулы.');
      const birthday=integer(account.birthday)?account.birthday:0;
      const size=async pool=>{const r=await req(INDEX+'/'+pool+'/tip',{method:'HEAD'},true);const u=new URL(r.url),match=/\/(\d+)$/.exec(u.pathname);if(u.origin!==new URL(INDEX).origin||!match||!integer(Number(match[1])))fail('Не удалось получить размер дерева нот.');return Number(match[1]);};
      const readHeader=async(pool,k)=>header((await req(INDEX+'/'+pool+'/ciphertexts/'+k,{headers:{Range:'bytes=0-15'}})).bytes);
      let total=0,done=0,tip=0;
      const plan=[];
      for(const pool of pools){
        const n=await size(pool),last=Math.ceil(n/CHUNK)-1;let first=0,high=last;
        if(last>=0){
          const tail=await readHeader(pool,last);tip=Math.max(tip,tail.max);
          while(first<high){const mid=Math.floor((first+high)/2);if((await readHeader(pool,mid)).max>=birthday)high=mid;else first=mid+1;}
          total+=last-first+1;
        }
        plan.push({pool,n,first,last});
      }
      if(tip&&tip<birthday)fail('Индексатор ещё не достиг высоты создания аккаунта.');
      if(total>500)fail('Слишком длинная история для одного сеанса MVP (более 500 блоков нот). Используйте приложение Zillions.');
      let value=0;const all=[];let historyError=null;
      for(const p of plan){
        const {pool,n,first,last}=p,notes=[],seen=new Set();all.push({pool,notes});
        for(let k=first;k<=last;k++){
          progress('Сканирование: '+pool+' · '+(done+1)+' / '+total);
          const b=(await req(INDEX+'/'+pool+'/ciphertexts/'+k)).bytes;
          const h=header(b),expected=Math.min(CHUNK,n-k*CHUNK);if(h.count!==expected)fail('Индексатор обновился во время сканирования. Повторите расчёт.');
          await go();const result=await provider.decryptCompact({account:account.id,pool,chunk:k,ciphertexts:base64(b)});await go();
          if(!result||result.count!==expected||result.from!==0||result.min_height!==h.min||!Array.isArray(result.hits))fail('Zillions вернул неполные данные.');
          const indices=new Set(),own=[];
          for(const hit of result.hits){
            if(!hit||hit.pool!==pool||!integer(hit.value,MAX_VALUE)||!integer(hit.index,expected-1)||indices.has(hit.index)||typeof hit.nf_mine!=='string'||!/^[0-9a-f]{64}$/i.test(hit.nf_mine))fail('Zillions вернул некорректную ноту.');
            const nf=hit.nf_mine.toLowerCase();if(seen.has(nf))fail('Повторяющаяся нота.');seen.add(nf);indices.add(hit.index);const note={nf,value:hit.value,index:hit.index};notes.push(note);own.push(note);
          }
          if(history&&!historyError&&own.length){
            try{
              if(typeof provider.decryptFull!=='function')fail('Zillions не поддерживает decryptFull.');
              progress('Чтение истории: '+pool+' · '+(done+1)+' / '+total);
              const memos=(await req(INDEX+'/'+pool+'/memos/'+k)).bytes;
              await go();const full=await provider.decryptFull({account:account.id,pool,chunk:k,ciphertexts:base64(b),memos:base64(memos),outgoing:'',hits:own.map(n=>n.index)});await go();
              if(!full||!Array.isArray(full.hits)||full.hits.length!==own.length)fail('Не все найденные ноты расшифрованы.');
              const byNf=new Map(own.map(n=>[n.nf,n]));
              for(const hit of full.hits){
                const note=typeof hit?.nf_mine==='string'?byNf.get(hit.nf_mine.toLowerCase()):null;
                if(!note||note.received||hit.pool!==pool||hit.value!==note.value||hit.position!==k*CHUNK+note.index||!integer(hit.height)||hit.height<h.min||hit.height>h.max||!integer(hit.tx_index))fail('Неполная история нот.');
                note.received={height:hit.height,txIndex:hit.tx_index};
                // FullHit includes private memo and opaque spending data. Never store or render them.
              }
            }catch(e){await go();historyError='Не удалось полностью прочитать историю. Баланс рассчитан отдельно.';}
          }
          tip=Math.max(tip,h.max);done++;
        }
      }
      for(const {pool,notes} of all){
        for(let i=0;i<notes.length;i+=1000){
          progress('Проверка потраченных нот: '+pool);
          const batch=notes.slice(i,i+1000),body=new Uint8Array(batch.length*32);
          for(let j=0;j<batch.length;j++)for(let k=0;k<32;k++)body[j*32+k]=parseInt(batch[j].nf.slice(k*2,k*2+2),16);
          const result=await req(INDEX+'/'+pool+'/spent',{method:'POST',headers:{'content-type':'application/octet-stream'},body});
          const spent=decodeSpent(result.bytes,batch.length,tip,true);
          for(let j=0;j<batch.length;j++){batch[j].spent=spent[j];if(!spent[j])value=sum(value,batch[j].value);}
        }
      }
      for(const p of plan)if(await size(p.pool)!==p.n)fail('Индексатор обновился во время расчёта. Повторите синхронизацию.');
      if(history){
        const result={value,tip,history:null,historyError};
        if(!historyError){try{result.history=historyRows(all);}catch(e){result.historyError='Не удалось собрать историю операций.';}}
        return result;
      }
      return {value,tip};
    }
    return {transparent,shielded};
  }
  const exports={client,format,header,decodeSpent,grpcMessages,fields,frame,encodeBytes,historyRows};
  if(typeof module==='object'&&module.exports)module.exports=exports;else root.ZFaceBalance=exports;
})(typeof window==='undefined'?globalThis:window);
