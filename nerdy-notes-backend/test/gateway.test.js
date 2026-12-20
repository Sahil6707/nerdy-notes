const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const storage=require('../storage/notes');

test('private gateway, multipart upload, read-back, expiry, tampering, missing part, rollback',async t=>{
  const worker=(await import('../storage/gateway.mjs')).default;
  const values=new Map();
  const env={PDF_UPLOAD_MODE:'durable',PDF_GATEWAY:'https://gateway.example.test',PDF_SIGNING_KEY:randomBytes(48).toString('hex'),
    PDFS:{get:async k=>values.has(k)?new Response(values.get(k)).body:null,
          put:async(k,v)=>values.set(k,Buffer.from(await new Response(v).arrayBuffer()))}};
  const send=(url,opts={})=>worker.fetch(new Request(url,opts),env);
  assert.equal((await send(env.PDF_GATEWAY+'/pdf')).status,403);
  const bytes=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(16777216),Buffer.from('\n%%EOF')]);
  const client=storage(env,send);
  const store=Object.assign({},env,{NOTE_STORAGE:'kv'});
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'notes-test-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  store.PDF_MANIFEST=path.join(temp,'test.json');
  const objects=Array.from({length:21},(_,i)=>({name:i+'.pdf',localPath:'notes/'+i+'.pdf',
    note:i<18?{_id:String(i),fileUrl:'test'+i}:null,source:'test'+i,sha256:'a'.repeat(64),
    metadata:{size:i<8?16777217:1},destination:{sha256:'a'.repeat(64),keys:Array.from({length:i<8?2:1},(_,j)=>'notes/'+i+'.pdf/'+j),bytes:i<8?16777217:1}}));
  fs.writeFileSync(store.PDF_MANIFEST,JSON.stringify({objects,destination:{origin:env.PDF_GATEWAY,verified:true,keys:29}}));
  const active=storage(store,send);
  await assert.rejects(active.upload({buffer:Buffer.from('bad')}));
  assert.throws(()=>active.locate({_id:'1',fileUrl:'changed'}));
  const fileUrl=await active.upload({buffer:bytes});
  assert.equal(values.size,2);
  const url=client.locate({fileUrl},true);
  assert.equal((await send(url+'a')).status,403);
  assert.equal((await send(url,{method:'PUT'})).status,403);
  const res=await send(url);
  assert.equal(res.headers.get('Content-Disposition').split(';')[0],'attachment');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
  assert.match(res.headers.get('Content-Disposition'),/filename=/);
  const range=await send(url,{headers:{Range:'bytes=-5'}});
  assert.equal(range.status,206);
  assert.equal(await range.text(),'%%EOF');
  for(const invalid of ['bytes=-0','bytes=2-1','bytes=9999999999-','bytes=0-1,3-4']){
    assert.equal((await send(url,{headers:{Range:invalid}})).status,416);
  }
  const head=await send(url,{method:'HEAD'});
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  assert.equal(head.headers.get('content-length'),String(bytes.length));
  assert.equal(head.body,null);
  values.clear();
  assert.equal((await send(url)).status,503);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+121000);
  assert.equal((await send(url)).status,403);
});

test('local original files through signed gateway', {skip:!process.env.LOCAL_RECOVERY}, async()=>{
  const root=process.env.LOCAL_RECOVERY;
  const worker=(await import('../storage/gateway.mjs')).default;
  const manifest=path.join(root,'migration-manifest.json');
  const report=JSON.parse(fs.readFileSync(manifest));
  const env={NOTE_STORAGE:'kv',PDF_GATEWAY:report.destination.origin,PDF_MANIFEST:manifest,
    PDF_SIGNING_KEY:randomBytes(48).toString('hex')};
  const client=storage(env);
  for(const o of report.objects){
    const bytes=fs.readFileSync(path.join(root,o.localPath));
    const parts=new Map(o.destination.keys.map((k,i)=>[k,bytes.subarray(i*16777216,(i+1)*16777216)]));
    env.PDFS={get:async k=>k.startsWith('replica/')?new Response(parts.get(k.slice(8))).body:null};
    assert.equal(createHash('sha256').update(bytes).digest('hex'),o.sha256);
    if (!o.note) continue;
    for(const download of [false,true]){
      const response=await worker.fetch(new Request(client.locate(o.note,download)),env);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('content-disposition').split(';')[0],download?'attachment':'inline');
      assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),o.sha256);
    }
  }
});
