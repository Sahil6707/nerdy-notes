'use strict';
const assert=require('node:assert/strict');
const storage=require('../storage/notes');

// Use the same adapter and bucket API, never deliberately exhaust a real quota.
module.exports=async function faults(bytes,send=fetch){
  const {default:gateway}=await import('../storage/gateway.mjs');
  const env={...process.env,PDFS:{get:async()=>{throw Error('quota')} }};
  const store=storage(env);
  const url=store.locate({fileUrl:'kv://uploads/00000000-0000-4000-8000-000000000000.pdf#8'});
  const res=await gateway.fetch(new Request(url),env);
  assert.equal(res.status,503);
  assert.equal(res.headers.get('retry-after'),'60');
  const offline=storage(env,async()=>{throw new TypeError('offline')});
  await assert.rejects(offline.usage());
  const full=storage(env,async()=>new Response(null,{status:429}));
  await assert.rejects(full.usage());
  let written=0,cleaned=0,attempt=0;
  const interrupted=storage(env,async (url,opts)=>{
    if(opts.method==='PUT'&&++attempt===2)throw Error('interrupted test');
    const r=await send(url,opts);
    if(opts.method==='PUT'&&r.ok)written++;
    if(opts.method==='DELETE'&&r.ok)cleaned++;
    return r;
  });
  await assert.rejects(interrupted.upload({buffer:bytes}),/interrupted test/);
  assert.equal(written,1);
  assert.equal(cleaned,Math.ceil(bytes.length/16777216));
  return {simulatedQuota:503,simulatedOffline:true,abortedAfter:written,cleanupAcknowledged:cleaned};
};
