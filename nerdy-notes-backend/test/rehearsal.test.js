// Opt in only on a machine holding the private backup. No production connections.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

test('isolated Express API to gateway rehearsal with original PDF bytes',
  {skip:!process.env.LOCAL_RECOVERY},async t=>{
  const express=require('express');
  const jwt=require('jsonwebtoken');
  const root=process.env.LOCAL_RECOVERY;
  const manifest=path.join(root,'migration-manifest.json');
  const report=JSON.parse(fs.readFileSync(manifest));
  const worker=(await import('../storage/gateway.mjs')).default;
  const random=()=>crypto.randomBytes(48).toString('hex');
  Object.assign(process.env,{JWT_SECRET:random(),PDF_SIGNING_KEY:random(),PDF_GATEWAY:report.destination.origin,
    NOTE_STORAGE:'kv',PDF_MANIFEST:manifest});
  const notes=new Map(report.objects.filter(x=>x.note).map(x=>[x.note._id,x.note]));
  const Note=require('../models/Note');
  Note.findById=async id=>notes.get(id);
  Note.findByIdAndDelete=async id=>notes.delete(id);
  Note.prototype.save=async function(){notes.set(String(this._id),this.toObject())};
  const parts=new Map();
  for(const o of report.objects){
    const bytes=fs.readFileSync(path.join(root,o.localPath));
    o.destination.keys.forEach((k,i)=>parts.set(k,bytes.subarray(i*16777216,(i+1)*16777216)));
  }
  const env={PDF_UPLOAD_MODE:'durable',PDF_SIGNING_KEY:process.env.PDF_SIGNING_KEY,PDF_ORIGINS:'https://app.example.test',
    PDFS:{list:async()=>({list_complete:true,keys:[...parts.keys()].map(name=>({name}))}),get:async k=>parts.has(k)?new Response(parts.get(k)).body:null,
      put:async (k,v)=>parts.set(k,Buffer.from(await new Response(v).arrayBuffer()))}};
  const http=global.fetch;
  t.mock.method(global,'fetch',async (url,opts)=>{
    assert.equal(new URL(url).origin,report.destination.origin);
    return worker.fetch(new Request(url,opts),env);
  });
  const app=express();
  app.use('/api/notes',require('../routes/notesRoutes'));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const api='http://127.0.0.1:'+server.address().port+'/api/notes/';
  const headers=role=>({Authorization:'Bearer '+jwt.sign({id:'123456789012345678901234',role},process.env.JWT_SECRET)});
  const hash=async r=>crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex');
  assert.equal(notes.size,18);
  for(const o of report.objects){
    if(!o.note) continue;
    const id=o.note._id;
    const preview=await http(api+'preview/'+id);
    assert.equal(preview.status,200);
    assert.equal(await hash(preview),o.sha256);
    assert.equal((await http(api+'download/'+id)).status,401);
    const link=await http(api+'download/'+id+'?link=1',{headers:headers('student')});
    const {url}=await link.json();
    const result=await fetch(url,{headers:{Origin:env.PDF_ORIGINS}});
    assert.equal(result.headers.get('Access-Control-Allow-Origin'),env.PDF_ORIGINS);
    assert.equal(result.headers.get('content-disposition').split(';')[0],'attachment');
    assert.equal(await hash(result),o.sha256);
  }
  const sample=report.objects.find(x=>x.metadata.size>16777216);
  const data=new FormData();
  for(const [k,v] of Object.entries({subject:'math',year:'1',module:'2',title:'Upload check',type:'free'})) data.set(k,v);
  data.set('pdf',new Blob([fs.readFileSync(path.join(root,sample.localPath))],{type:'application/pdf'}),'test.pdf');
  const upload=await http(api+'upload',{method:'POST',body:data,headers:headers('admin')});
  assert.equal(upload.status,200);
  const {note}=await upload.json();
  assert.equal(notes.size,19);
  assert.equal(await hash(await http(api+'preview/'+note._id)),sample.sha256);
  assert.equal((await http(api+note._id,{method:'DELETE',headers:headers('admin')})).status,200);
  assert.equal(notes.size,18);
});
