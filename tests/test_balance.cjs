'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const B=require('../static/balance.js');
const enc=new TextEncoder();
const bytes=(...parts)=>Uint8Array.from(parts.flatMap(part=>Array.from(part)));
const v=n=>{const a=[];while(n>=128){a.push(n%128+128);n=Math.floor(n/128);}a.push(n);return a;};
const num=(f,n)=>bytes(v(f*8),v(n));
const wrap=(f,b)=>B.encodeBytes(f,b);
const trailer=B.frame(enc.encode('grpc-status: 0\r\n'));trailer[0]=128;
const grpc=b=>bytes(B.frame(b),trailer);
const answer=(b,url,status=200)=>({ok:status===200,status,url,headers:{get:()=>null},async arrayBuffer(){return Uint8Array.from(b).buffer;}});
const addr='t1'+'A'.repeat(33);
const account={id:'fixture',birthday:100};
test('spent parser rejects truncated, wrong count, stale height and unknown flags',()=>{
  assert.deepEqual(B.decodeSpent(Uint8Array.of(120,2,0,1,110,0,1),2,110),[false,true]);
  for(const bad of [[120,2,0],[120,1,0],[99,2,0,0],[120,2,0,2],[120,2,0,0,0]])assert.throws(()=>B.decodeSpent(Uint8Array.from(bad),2,100));
});
test('transparent: validates network and sums only confirmed UTXOs',async()=>{
  const calls=[];
  const utxo=bytes(wrap(1,new Uint8Array(32).fill(8)),num(2,0),num(4,123456789),num(5,120),wrap(6,enc.encode(addr)));
  const client=B.client({signal:new AbortController().signal,guard:async()=>{},fetch:async(url,opts)=>{
    calls.push(url);assert.equal(opts.credentials,'omit');assert.equal(opts.method,'POST');
    if(url.endsWith('GetLightdInfo'))return answer(grpc(wrap(3,enc.encode('main'))),url);
    assert.ok(url.endsWith('GetAddressUtxos'));assert.ok(Buffer.from(opts.body).includes(Buffer.from(addr)));
    return answer(grpc(wrap(1,utxo)),url);
  }});
  assert.equal(await client.transparent(addr),123456789);assert.equal(B.format(123456789),'1.23456789 ZEC');assert.equal(calls.length,2);
});
test('rejects missing gRPC success and payload truncation',()=>{
  assert.throws(()=>B.grpcMessages(B.frame(new Uint8Array(0)),null));
  assert.throws(()=>B.grpcMessages(Uint8Array.of(0,0,0,0,9,1),'0'));
});
function fixture({badSpent=false,changed=false,badCompact=false}={}){
  let tips=0;const calls=[];const signal=new AbortController().signal;
  const provider={async accountInfo(id){assert.equal(id,account.id);return {pools:['orchard'],storageKey:'ignore-this'};},async decryptCompact(args){assert.deepEqual(Object.keys(args).sort(),['account','chunk','ciphertexts','pool']);return {count:2,min_height:100,from:badCompact?1:0,hits:[{pool:'orchard',index:0,value:123,nf_mine:'01'.repeat(32)},{pool:'orchard',index:1,value:456,nf_mine:'02'.repeat(32)}]};}};
  const fetch=async(url,opts)=>{calls.push(url);
    if(url.endsWith('/network'))return answer(enc.encode('main'),url);
    if(url.endsWith('/tip')){tips++;return answer([],url.replace('/tip','/trees/'+(changed&&tips>1?3:2)));}
    if(url.includes('/memos/'))return answer([10,11],url);
    if(url.includes('/ciphertexts/'))return answer([100,110,120,2],url);
    if(url.endsWith('/spent')){assert.equal(opts.body.length,64);assert.deepEqual(Array.from(opts.body.slice(0,32)),new Array(32).fill(1));return answer(badSpent?[120,2,0]:[120,2,0,1,120,0,0],url);}
    throw Error('Unexpected request');
  };
  return {provider,calls,client:B.client({fetch,signal,guard:async()=>{}})};
}
test('shielded: sums only unspent decrypted notes',async()=>{
  const f=fixture();assert.deepEqual(await f.client.shielded(f.provider,account,()=>{}),{value:123,tip:120});
});
test('shielded never returns a value for incomplete, changed or partially decrypted data',async()=>{
  for(const variant of [{badSpent:true},{changed:true},{badCompact:true}]){const f=fixture(variant);await assert.rejects(f.client.shielded(f.provider,account,()=>{}));}
});
test('aborted session makes no network request',async()=>{
  const c=new AbortController();c.abort();const client=B.client({signal:c.signal,guard:async()=>{},fetch:async()=>assert.fail('network called')});await assert.rejects(client.transparent(addr));
});

test('history groups consumed and received notes without counting change as a new payment',async()=>{
  const f=fixture();
  f.provider.decryptFull=async args=>{
    assert.equal(args.outgoing,'');assert.deepEqual(args.hits,[0,1]);
    return {hits:[{pool:'orchard',value:123,nf_mine:'01'.repeat(32),height:120,tx_index:0,position:0,note:'never-persist',memo:'never-persist'},{pool:'orchard',value:456,nf_mine:'02'.repeat(32),height:100,tx_index:2,position:1,note:'never-persist'}],sent:[]};
  };
  const r=await f.client.shielded(f.provider,account,()=>{},{history:true});
  assert.equal(r.value,123);
  assert.deepEqual(r.history,{count:2,rows:[{height:120,txIndex:0,received:123,spent:456,net:-333},{height:100,txIndex:2,received:456,spent:0,net:456}]});
  assert.ok(!JSON.stringify(r).includes('never-persist'));
});
test('failed full decryption does not replace balance with zero or fake history',async()=>{
  const f=fixture();f.provider.decryptFull=async()=>({hits:[]});
  const r=await f.client.shielded(f.provider,account,()=>{},{history:true});
  assert.equal(r.value,123);assert.equal(r.history,null);assert.ok(r.historyError);
});
