const test=require('node:test'),assert=require('node:assert/strict');
const {validate,isTxid,create}=require('../static/tracking.js');
const txid='ab'.repeat(32),base={txid,network:'testnet',tip:1000,checked_at:'2026-12-20T00:00:00Z'};
const confirmed={...base,status:'confirmed',block_height:998,confirmations:3};
test('valid tracking statuses, invalid replies and actual height arithmetic',()=>{
 assert.equal(isTxid(txid.toUpperCase()),true);
 assert.equal(isTxid('x'.repeat(64)),false);
 assert.deepEqual(validate(confirmed,txid),confirmed);
 for(const status of ['mempool','fork','not_found'])validate({...base,status,block_height:null,confirmations:status==='not_found'?null:0},txid);
 for(const bad of [{...confirmed,confirmations:4},{...confirmed,network:'mainnet'},{...confirmed,txid:'a'.repeat(64)},{...confirmed,block_height:1001},{...confirmed,checked_at:'no'}])assert.throws(()=>validate(bad,txid));
});
function element(){return {value:'',checked:false,hidden:false,open:false,disabled:false,children:[],textContent:'',dataset:{},append(...args){this.children.push(...args)},replaceChildren(...args){this.children=args},addEventListener(){}}}
test('tracker requires explicit consent and hides late results on logout',async()=>{
 const elements={};let active=true,resolve,requests=[];
 const document={getElementById:id=>elements[id]??=element(),createElement:()=>element()};
 const api=(path,body)=>{requests.push([path,body]);if(path==='/api/testnet/track')return new Promise(r=>resolve=r);return Promise.resolve({network:'testnet',entries:[]})};
 const panel=create({document,window:{confirm:()=>true,navigator:{clipboard:{writeText:async()=>{}}}},api,isActive:()=>active});
 panel.prefill(txid);const $=document.getElementById;
 assert.equal($('trackingSection').open,true);assert.equal($('checkTrack').disabled,true);
 await $('checkTrack').onclick();assert.equal(requests.length,0);
 $('trackConsent').checked=true;$('trackConsent').onchange();
 const check=$('checkTrack').onclick();
 assert.deepEqual(requests[0][1],{txid,consent:true,save:false});
 active=false;panel.reset();resolve(confirmed);await check;
 assert.equal($('trackResult').hidden,true);assert.equal($('trackTxid').value,'');assert.equal($('trackConsent').checked,false);
});
