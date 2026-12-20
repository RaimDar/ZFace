const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const kit=require('../static/testnet-send.js');
const fixture=require('./fixtures/testnet_offline.json');
test('Testnet values and network guard',()=>{
 assert.equal(kit.zats('0.005'),500000);assert.equal(kit.fmt(10000),'0.00010000 tZEC');
 assert.ok(kit.isT(fixture.recipient));assert.ok(!kit.isT('t1'+'1'.repeat(33)));
 for(const bad of ['-1','0','1e-5','0.000000001','21000001'])assert.throws(()=>kit.zats(bad));
});
test('reject Mainnet before invoking official planner',()=>{
 assert.throws(()=>kit.planSend({},fixture.snapshot,'t1'+'1'.repeat(33),fixture.amount));
});
const dir=process.env.ZFACE_ZCORE_TEST_DIR;
test('official WASM: build, parse signed synthetic fixture and reject modified payment',{skip:!dir},async()=>{
 const core=await import(pathToFileURL(path.join(dir,'zcore.js')).href);
 core.initSync({module:fs.readFileSync(path.join(dir,'zcore_bg.wasm'))});
 const plan=kit.planSend(core,fixture.snapshot,fixture.recipient,fixture.amount);
 assert.equal(plan.fee,fixture.fee);assert.equal(plan.change,490000);
 const proved={raw:fixture.raw,txid:fixture.txid,expiryHeight:3900041};
 assert.deepEqual(kit.verifySigned(core,plan,proved),{raw:fixture.raw,txid:fixture.txid});
 assert.throws(()=>kit.verifySigned(core,{...plan,amount:plan.amount+1},proved));
});
test('official WASM: verifies transparent NU8 transaction with 121-block expiry',{skip:!dir},async()=>{
 const nu8=require('./fixtures/testnet_nu8_offline.json');
 const core=await import(pathToFileURL(path.join(dir,'zcore.js')).href);
 core.initSync({module:fs.readFileSync(path.join(dir,'zcore_bg.wasm'))});
 const plan=kit.planSend(core,nu8.snapshot,nu8.recipient,nu8.amount);
 assert.equal(plan.fee,nu8.fee);assert.equal(nu8.expiry-nu8.snapshot.tip,121);
 assert.deepEqual(kit.verifySigned(core,plan,{raw:nu8.raw,txid:nu8.txid,expiryHeight:nu8.expiry}),{raw:nu8.raw,txid:nu8.txid});
});
const internal=require('./fixtures/testnet_internal_offline.json'),mixed=require('./fixtures/testnet_mixed_offline.json');
test('matches internal funds and fresh change against Keychain-derived addresses',()=>{
 for(const f of [internal,mixed]){
  const checked=kit.validateSnapshot(f.snapshot,f.source,f.external_index,f.candidates,f.recipient);
  assert.deepEqual(checked.addresses,f.snapshot.utxos.map(u=>u.address));
  assert.equal(checked.balance,f.snapshot.utxos.reduce((n,u)=>n+u.value,0));
 }
});
test('rejects incorrect scope, index, foreign UTXO, duplicate outpoint, or funded change',()=>{
 const f=internal,s=f.snapshot,u=s.utxos[0];
 const check=snapshot=>kit.validateSnapshot(snapshot,f.source,f.external_index,f.candidates,f.recipient);
 for(const x of [{...u,scope:'external'},{...u,address_index:1},{...u,address:f.recipient},{...u,height:0}]){
  assert.throws(()=>check({...s,utxos:[x]}));
 }
 assert.throws(()=>check({...s,utxos:[u,u]}));
 assert.throws(()=>check({...s,change:{address:u.address,index:u.address_index}}));
 assert.throws(()=>check({...s,change:{address:f.recipient,index:1}}));
});
test('official WASM signs and proves internal-only and mixed synthetic UTXOs',{skip:!dir},async()=>{
 const core=await import(pathToFileURL(path.join(dir,'zcore.js')).href);
 core.initSync({module:fs.readFileSync(path.join(dir,'zcore_bg.wasm'))});
 // Synthetic seed, fictional prevouts. Never connect to a node or broadcast.
 const seed=new Uint8Array(32).fill(42),account=core.derive_account('test',seed,0);
 for(const f of [internal,mixed]){
  assert.equal(account.transparent,f.source);
  assert.deepEqual(core.derive_transparent('test',account.ufvk,'internal',0,kit.INTERNAL_SCAN),f.candidates.map(x=>x.address));
  kit.validateSnapshot(f.snapshot,f.source,f.external_index,f.candidates,f.recipient);
  const plan=kit.planSend(core,f.snapshot,f.recipient,f.amount);
  const pczt=core.proposal_pczt('test',account.ufvk,core.seed_fingerprint(seed),0,plan.wallet,Uint8Array.from(Buffer.from(plan.proposal,'base64')),{},plan.changeIndex);
  const proved=core.prove_pczt(core.sign_pczt('test',pczt,seed,0));
  assert.equal(proved.txid,f.txid);
  assert.deepEqual(kit.verifySigned(core,plan,{raw:Buffer.from(proved.raw).toString('base64'),txid:proved.txid,expiryHeight:proved.expiry_height}).txid,f.txid);
 }
});
