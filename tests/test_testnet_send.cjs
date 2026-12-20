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
