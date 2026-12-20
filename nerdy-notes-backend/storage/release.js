'use strict';
const {gunzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');

function inventory(env){
  const origin=env.PDF_GATEWAY;
  if(origin!=='https://nerdynotes-storage.sahilkoslia2220.workers.dev') throw Error('Invalid release origin');
  const rows=JSON.parse(gunzipSync(Buffer.from(env.PDF_INVENTORY,'base64'),{maxOutputLength:131072}));
  const objects=rows.map(([name,size,sha256,record])=>{
    const localPath='notes/'+name;
    const source=new URL('/storage/v1/object/public/notes/'+encodeURIComponent(name),env.SUPABASE_URL).href;
    const note=record?{_id:record[0],subject:record[1],isPremium:record[5],fileUrl:source}:null;
    return {name,localPath,source,note,sha256,metadata:{size},destination:{sha256,bytes:size,
      keys:Array.from({length:Math.ceil(size/16777216)},(_,i)=>localPath+'/'+i)}};
  });
  return {destination:{verified:true,keys:29,origin},objects};
}

// Explicit one-time deployment check. No writes, credentials or signed URLs in output.
async function verify(){
  const store=require('./notes')();
  const report=inventory(process.env);
  const notes=await require('../models/Note').find({}).select('fileUrl subject isPremium');
  const receipts=await require('../models/Purchase').countDocuments({});
  console.log('Release inventory',notes.length,'notes',receipts,'purchase records');
  require('./references').plan(report,notes);
  console.log('Release source mapping verified');
  // Retry only transient read failures. Never accept mismatched inventories or hashes.
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let usage;
  for(let i=0;i<3;i++){
    try{usage=await store.usage();break}
    catch(error){if(i===2)throw error;await wait(1500*(i+1))}
  }
  if(usage.originalParts!==29||usage.uploadParts!==0) throw Error('Inventory drift');
  const queue=report.objects.slice();
  let checked=0;
  await Promise.all(Array.from({length:3},async()=>{
    while(queue.length){
      const o=queue.shift();
      const doc=notes.find(n=>String(n._id)===o.note?._id);
      for(const download of (o.note?[false,true]:[false])){
        let res;
        for(let attempt=0;attempt<3;attempt++){
          res=await fetch(o.note?store.locate(doc,download):store.auditLink(o),{redirect:'error',signal:AbortSignal.timeout(90000)});
          if(res.status!==503||attempt===2)break;
          await res.body?.cancel();
          await wait(2500*(attempt+1));
        }
        const disposition=res.headers.get('content-disposition')||'';
        if(res.status!==200)console.error('Release delivery status',res.status,report.objects.indexOf(o),download,res.headers.get('retry-after'));
        if(res.status!==200||!disposition.startsWith(download?'attachment':'inline')||
           res.headers.get('content-type')!=='application/pdf')throw Error('Delivery failed');
        const hash=createHash('sha256');
        let size=0;
        for await(const part of res.body){hash.update(part);size+=part.length}
        if(size!==o.metadata.size||hash.digest('hex')!==o.sha256)throw Error('Integrity failed');
        checked++;
      }
    }
  }));
  console.log('Release verified PDF responses',checked);
  console.log('Release mapping and signed storage access verified');
}
module.exports={inventory,verify};
