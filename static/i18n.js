'use strict';
// Keep the API, wallet and authorization messages unchanged. Translate only
// their presentation, and never translate account names, addresses, keys or TXIDs.
(function(root){
  const strings=typeof module==='object'&&module.exports?require('./translations.js'):root.ZFaceStrings;
  const CYR=/[А-Яа-яЁё]/;
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const pattern=new RegExp(Object.keys(strings).sort((a,b)=>b.length-a.length).map(escape).join('|'),'g');
  const translate=(text,lang='en')=>lang==='en'&&typeof text==='string'&&CYR.test(text)?text.replace(pattern,m=>strings[m]):text;
  const STORAGE_KEY='zface-language';
  function mount(doc,win){
    let language='en';
    try{if(win.localStorage.getItem(STORAGE_KEY)==='ru')language='ru';}catch{}
    const original=new WeakMap(); // node identity; removed content cannot be restored
    const attributes=new WeakMap();
    const dyn='#status,#heading,#hint,#capture,#login,#cameraBtn,#walletStatus,#mode,#network,#address,#sessionRemaining,#auditRows,#zillionsStatus,#zillionsState,#providerVersion,#zillionsHint,#zillionsNetwork,#shieldedBalance,#transparentBalance,#balanceProgress,#historyNote,#historyRows,#receiveStatus,#paymentStatus,#paymentStart,#paymentCameraBtn,#draftNote,#trackMessage,#trackState,#trackTip,#trackTime,#trackHistory,.tracking-row strong,.tracking-row small,.transaction small:last-child';
    const allowed=node=>{
      const p=node.parentElement;
      if(!p||p.closest('script,style,code,textarea,[contenteditable],#zillionsAlias'))return false;
      // Only known messages, never a transparent address or receive payload.
      if(p.id==='address'&&node.data!=='Демонстрационные данные'&&!original.has(node))return false;
      return !!p.closest(dyn);
    };
    function localize(node,initial=false){
      if(node.nodeType!==3)return;
      let entry=original.get(node);
      // Application code may replace or edit a text node at any time. Track
      // its current value, not a stale snapshot of a former session.
      if(entry&&entry.rendered!==node.data){original.delete(node);entry=undefined;}
      if(!entry){
        if(!CYR.test(node.data)||(!initial&&!allowed(node)))return;
        entry={source:node.data,rendered:node.data};original.set(node,entry);
      }
      const translated=translate(entry.source,language);
      entry.rendered=translated;
      if(node.data!==translated)node.data=translated;
    }
    function walk(node,initial=false){
      if(node.nodeType===3){localize(node,initial);return;}
      if(node.nodeType===1&&node.matches('script,style,code,textarea,[contenteditable],#zillionsAlias'))return;
      for(const child of node.childNodes||[])walk(child,initial);
    }
    for(const el of doc.querySelectorAll('[placeholder],[alt],[title],[aria-label]')){
      const attrs={};
      for(const a of ['placeholder','alt','title','aria-label']){
        const s=el.getAttribute(a);if(s&&CYR.test(s))attrs[a]=s;
      }
      if(Object.keys(attrs).length)attributes.set(el,attrs);
    }
    walk(doc.body,true);
    function render(){
      doc.documentElement.lang=language;
      const picker=doc.getElementById('languageSelect');if(picker)picker.value=language;
      walk(doc.body);
      for(const el of doc.querySelectorAll('[placeholder],[alt],[title],[aria-label]')){
        const attrs=attributes.get(el);if(attrs)for(const [name,s] of Object.entries(attrs))el.setAttribute(name,translate(s,language));
      }
    }
    const observer=new win.MutationObserver(records=>{
      // Read current DOM state only. Do not replay old mutation values.
      for(const m of records){
        if(m.type==='characterData')localize(m.target);
        else for(const n of m.addedNodes)if(n.isConnected)walk(n);
      }
    });
    observer.observe(doc.body,{childList:true,subtree:true,characterData:true});
    const setLanguage=lang=>{
      if(lang!=='en'&&lang!=='ru')return;
      language=lang;try{win.localStorage.setItem(STORAGE_KEY,lang);}catch{}
      render();
    };
    const picker=doc.getElementById('languageSelect');if(picker)picker.addEventListener('change',()=>setLanguage(picker.value));
    render();
    return {translate:s=>translate(s,language),setLanguage,get language(){return language;},locale:()=>language==='ru'?'ru-RU':'en-GB'};
  }
  if(typeof module==='object'&&module.exports)module.exports={translate,mount};
  else root.ZFaceI18n=mount(root.document,root);
})(typeof window==='undefined'?globalThis:window);
