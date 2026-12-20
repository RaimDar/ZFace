'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {translate,mount}=require('../static/i18n.js');
const strings=require('../static/translations.js');

test('every static Russian UI text and attribute is covered by English translation',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
 for(const match of html.matchAll(/>([^<>]+)<|(?:placeholder|alt|title|aria-label)="([^"]*)"/g)){
  const source=match[1]??match[2];assert.doesNotMatch(translate(source),/[А-Яа-яЁё]/,source);
 }
 assert.equal(Object.keys(strings).length>=400,true);
 assert.equal(translate('Авторизация не соответствует плану.','ru'),'Авторизация не соответствует плану.');
});
test('English preserves meaningful dynamic Testnet errors, confirmation values and pose instructions',()=>{
 assert.equal(translate('Шаг 2 из 5: Посмотрите прямо в камеру. Нажмите «Проверить положение».'),
 'Step 2 of 5: Look straight at the camera. Select “Check pose.”');
 const txid='ab'.repeat(32);
 assert.equal(translate('Testnet узел принял транзакцию. TXID: '+txid),'Testnet node accepted the transaction. TXID: '+txid);
 assert.equal(translate('Транзакция истекла: срок 456, высота Testnet 500. Подготовьте новый план.'),'Transaction expired: expiry 456, Testnet height 500. Prepare a new plan.');
 assert.equal(translate('Отправить подписанную транзакцию только в Testnet? 0.02 tZEC; комиссия 0.0001 tZEC'),'Broadcast the signed transaction to Testnet only? 0.02 tZEC; fee 0.0001 tZEC');
 assert.equal(translate('Снимок индексатора · последняя найденная высота 100. Чтение завершено.'),'Indexer snapshot · last discovered height 100. Reading complete.');
 assert.equal(translate('zcash:tmExample?amount=0.01'),'zcash:tmExample?amount=0.01');
});
function harness(pref){
 const map=new Map(), elements=[], storage=new Map(pref===undefined?[]:[['zface-language',pref]]);
 let emit;
 class Element{
  constructor(tag,id='',text=''){this.nodeType=1;this.tag=tag;this.id=id;this.childNodes=[];this.attrs={};this.listeners={};if(id)map.set(id,this);elements.push(this);if(text)this.replace(text);}
  replace(s){for(const n of this.childNodes)n.isConnected=false;const node={nodeType:3,data:s,parentElement:this,isConnected:true};this.childNodes=[node];return node;}
  append(e){e.parentElement=this;this.childNodes.push(e);return e;}
  get textContent(){return this.childNodes.map(n=>n.nodeType===3?n.data:n.textContent).join('');}
  matches(selector){return selector.split(',').some(s=>s==='#'+this.id||s===this.tag);}
  closest(selector){return this.matches(selector)?this:this.parentElement?.closest(selector);}
  setAttribute(a,v){this.attrs[a]=v;} getAttribute(a){return this.attrs[a]??null;}
  addEventListener(k,fn){this.listeners[k]=fn;}
 }
 const body=new Element('body');const title=body.append(new Element('h1','','Твоё лицо.'));
 const dropdown=body.append(new Element('select','languageSelect'));dropdown.setAttribute('aria-label','Язык');
 const status=body.append(new Element('p','status','Сессия завершена.'));
 const alias=body.append(new Element('strong','zillionsAlias'));
 const txid=body.append(new Element('code','trackResultId'));
 const doc={body,documentElement:{lang:''},getElementById:id=>map.get(id),querySelectorAll:()=>elements.filter(e=>Object.keys(e.attrs).length)};
 class Observer{constructor(fn){emit=fn;}observe(){}}
 const win={MutationObserver:Observer,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}};
 return {doc,win,storage,title,dropdown,status,alias,txid,change(el,s){const n=el.replace(s);emit([{type:'childList',addedNodes:[n]}]);return n;},mutate(n,s){n.data=s;emit([{type:'characterData',target:n}]);}};
}
test('language switching, persisted preference, dynamic states and clearing after lock',()=>{
 const h=harness();const loc=mount(h.doc,h.win);
 assert.equal(h.doc.documentElement.lang,'en');
 assert.equal(h.title.textContent,'Your face.');
 assert.equal(h.status.textContent,'Session ended.');
 assert.equal(h.dropdown.getAttribute('aria-label'),'Language');
 const alias='Привязан';const id='01'.repeat(32);
 h.change(h.alias,alias);h.change(h.txid,id);
 const state=h.change(h.status,'Подтверждена в блоке');assert.equal(h.status.textContent,'Confirmed in a block');
 h.dropdown.value='ru';h.dropdown.listeners.change();
 assert.equal(h.status.textContent,'Подтверждена в блоке');
 assert.equal(h.title.textContent,'Твоё лицо.');
 assert.equal(h.dropdown.getAttribute('aria-label'),'Язык');
 assert.equal(h.storage.get('zface-language'),'ru');
 loc.setLanguage('en');assert.equal(h.status.textContent,'Confirmed in a block');
 h.change(h.status,'');h.change(h.alias,'');h.change(h.txid,'');
 loc.setLanguage('ru');assert.equal(h.status.textContent,'');assert.equal(h.alias.textContent,'');assert.equal(h.txid.textContent,'');
 h.mutate(state,'Аккаунт изменился.');assert.equal(h.status.textContent,''); // stale node is detached
 const ru=harness(h.storage.get('zface-language'));mount(ru.doc,ru.win);assert.equal(ru.title.textContent,'Твоё лицо.');
});
test('account alias and transaction identifier are not translated or modified on language change',()=>{
 const h=harness();const loc=mount(h.doc,h.win);const alias='Твоё лицо.',txid='a0'.repeat(32);
 h.change(h.alias,alias);h.change(h.txid,txid);
 for(const lang of ['ru','en','ru','en']){loc.setLanguage(lang);assert.equal(h.alias.textContent,alias);assert.equal(h.txid.textContent,txid);}
});
