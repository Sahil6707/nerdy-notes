'use strict';
const {createHash,createHmac,randomUUID} = require('node:crypto');
const {readFileSync} = require('node:fs');
const chunk = 16*1024*1024;
const maxBytes = 50*1024*1024;
const sha = b=>createHash('sha256').update(b).digest('hex');
function validatePdf(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length>maxBytes || !bytes.subarray(0,5).equals(Buffer.from('%PDF-')) ||
      !bytes.subarray(-1024).includes('%%EOF')) throw Error('Invalid PDF');
}

function storage(env=process.env,send=fetch) {
  const mode = env.NOTE_STORAGE || 'supabase';
  if (!['kv','supabase'].includes(mode)) throw Error('Unsupported storage');
  const mapping = new Map();
  const inventory = () => env.PDF_INVENTORY
    ? require('./release').inventory(env)
    : JSON.parse(readFileSync(env.PDF_MANIFEST,'utf8'));
  function gateway() {
    const url = new URL(env.PDF_GATEWAY);
    if (url.protocol!=='https:' || url.origin!==env.PDF_GATEWAY ||
        !env.PDF_SIGNING_KEY || env.PDF_SIGNING_KEY.length<32 || env.PDF_SIGNING_KEY===env.JWT_SECRET)
      throw Error('Invalid PDF gateway configuration');
    return url;
  }
  if (mode==='kv') {
    const root = gateway();
    const report = inventory();
    if (report.destination?.origin!==root.origin || report.destination?.verified!==true ||
        report.objects.length!==21 || report.destination.keys!==29) throw Error('Missing import verification');
    const paths = new Set();
    for (const o of report.objects) {
      if (o.localPath!=='notes/'+o.name || paths.has(o.name) || o.name.includes('/') ||
          o.destination?.sha256!==o.sha256 || !/^[a-f0-9]{64}$/.test(o.sha256) ||
          o.destination?.bytes!==o.metadata.size || o.destination.keys.length!==Math.ceil(o.metadata.size/chunk))
        throw Error('Invalid import record');
      paths.add(o.name);
      if (!o.note) continue;
      if (mapping.has(o.note._id) || o.source!==o.note.fileUrl) throw Error('Invalid note reference');
      mapping.set(o.note._id,o);
    }
    if (report.objects.reduce((sum,o)=>sum+o.destination.keys.length,0)!==29 ||
        report.objects.some(o=>o.destination.keys.some((key,i)=>key!==o.localPath+'/'+i)) ||
        mapping.size!==18) throw Error('Incomplete note mapping');
  }
  function ticket(method,path,size,download=false,index,lifetime=120000) {
    const {host,origin}=gateway();
    const payload=Buffer.from(JSON.stringify({host,method,path,size,download,index,exp:Date.now()+lifetime})).toString('base64url');
    const sig=createHmac('sha256',env.PDF_SIGNING_KEY).update(payload).digest('hex');
    return origin+'/pdf?ticket='+payload+'&sig='+sig;
  }
  function locate(note,download=false) {
    const match=/^kv:\/\/(uploads\/[0-9a-f-]{36}\.pdf)#(\d+)$/.exec(note.fileUrl);
    if (match) return ticket('GET',match[1],Number(match[2]),download);
    if (mode==='kv') {
      const o=mapping.get(String(note._id));
      if (!o || o.source!==note.fileUrl || o.note.subject!==note.subject) throw Error('Unverified note');
      return ticket('GET',o.localPath,o.metadata.size,download);
    }
    const url=new URL(note.fileUrl);
    if (url.protocol!=='https:' || url.origin!==new URL(env.SUPABASE_URL).origin ||
        !url.pathname.startsWith('/storage/v1/object/public/notes/')) throw Error('Unknown source');
    return url.href;
  }
  async function usage(){
    if(mode!=='kv')return null;
    const res=await send(ticket('POST','uploads/status.pdf',1),{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!res.ok){console.error('Inventory response status',res.status);throw Error('Cannot read storage usage')}
    const stats=await res.json();
    const data=inventory();
    const wanted=new Set(data.objects.flatMap(o=>o.destination.keys));
    if(env.NN_VERIFY_RELEASE==='1') console.log('KV counts',Boolean(stats.complete),Number(stats.unknown),stats.originalKeys.length,stats.originalKeys.filter(k=>wanted.has(k)).length,stats.parts);
    if(!stats.complete||stats.unknown||stats.originalKeys.length!==wanted.size||stats.originalKeys.some(k=>!wanted.has(k)))
      throw Error('Storage reconciliation required');
    const originalBytes=data.objects.reduce((sum,o)=>sum+o.metadata.size,0);
    // Reserve both complete copies even when a regional list omits some parts.
    const reserved=env.PDF_INVENTORY?originalBytes*2:originalBytes;
    return {bytes:reserved+stats.uploaded,originalParts:wanted.size,
      primaryParts:stats.primaryParts,replicaParts:stats.replicaParts,
      uploadParts:stats.parts,capacity:1000000000};
  }
  async function discard(fileUrl){
    const match=/^kv:\/\/(uploads\/[0-9a-f-]{36}\.pdf)#(\d+)$/.exec(fileUrl);
    if(!match)return;
    const size=Number(match[2]);
    for(let i=0;i<Math.ceil(size/chunk);i++){
      const res=await send(ticket('DELETE',match[1],size,false,i),{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw Error('Upload cleanup pending');
    }
  }
  async function upload(file) {
    const b=file.buffer;
    validatePdf(b);
    if (mode==='supabase') {
      const bucket=require('../config/supabase').storage.from('notes');
      const key=randomUUID()+'.pdf';
      const {error}=await bucket.upload(key,b,{contentType:'application/pdf',upsert:false});
      if (error) throw Error('Upload failed');
      return bucket.getPublicUrl(key).data.publicUrl;
    }
    const path='uploads/'+randomUUID()+'.pdf';
    const ref='kv://'+path+'#'+b.length;
    try {
    const opts=()=>({redirect:'error',signal:AbortSignal.timeout(120000)});
    for(let start=0;start<b.length;start+=chunk) {
      const response=await send(ticket('PUT',path,b.length,false,start/chunk),
        {...opts(),method:'PUT',headers:{'content-length':String(Math.min(chunk,b.length-start))},body:b.subarray(start,start+chunk)});
      if(response.status!==201) throw Error('Upload rejected');
    }
    // KV propagation can lag. Do not publish a database record before verification.
    for(const wait of [0,2000,5000,15000,40000]) {
      if(wait) await new Promise(resolve=>setTimeout(resolve,wait));
      const response=await send(ticket('GET',path,b.length),opts());
      if(response.status===503) continue;
      if(!response.ok || sha(Buffer.from(await response.arrayBuffer()))!==sha(b)) throw Error('Read-back failed');
      return 'kv://'+path+'#'+b.length;
    }
    throw Error('Read-back pending');
    } catch(error){
      await new Promise(resolve=>setTimeout(resolve,1100));
      await discard(ref).catch(()=>console.warn('Incomplete upload requires reconciliation',path));
      throw error;
    }
  }
  return {locate,upload,usage,discard,...((env.NN_ENV==='isolated'||env.NN_VERIFY_RELEASE==='1')?{
    auditLink:(o,expired=false)=>ticket('GET',o.localPath,o.metadata.size,false,undefined,expired?-10000:120000)
  }:{})};
}
module.exports=Object.assign(storage,{validatePdf,maxBytes});
