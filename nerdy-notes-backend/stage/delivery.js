'use strict';
// Authenticated staging operator check. Only accepts short-lived, read-only
// tickets. Never send a signing key or database credential to this service.
const {createHash}=require('node:crypto');
const host='nerdynotes-storage.sahilkoslia2220.workers.dev';
module.exports=(app,objects)=>{
  let busy=false;
  const paths=objects.map(o=>[o.localPath,o.metadata.size]);
  app.get('/_delivery',(req,res)=>res.type('html').send('<pre>'+JSON.stringify(paths).replaceAll('<','&lt;')+'</pre><form method="post"><input autocomplete="off" aria-label="Read tickets" type="password" name="tickets"><button>Verify delivery</button></form>'));
  app.post('/_delivery',require('express').urlencoded({extended:false,limit:'32kb'}),async(req,res)=>{
    if(busy)return res.sendStatus(409);
    busy=true;
    const report={};
    try{
      const batch=JSON.parse(req.body.tickets);
      if(batch.length!==objects.length+1)throw Error();
      async function send(i){
        const [ticket,sig]=batch[i];
        if(!/^[a-zA-Z0-9_-]{1,1500}$/.test(ticket)||!/^[a-f0-9]{64}$/.test(sig))throw Error();
        const c=JSON.parse(Buffer.from(ticket,'base64url'));
        if(c.host!==host||c.method!==(i?'GET':'POST')||c.path!==(i?paths[i-1][0]:'uploads/status.pdf')||
           c.size!==(i?paths[i-1][1]:1)||c.exp<Date.now()||c.exp>Date.now()+180000)throw Error();
        return fetch('https://'+host+'/pdf?ticket='+ticket+'&sig='+sig,{method:c.method,redirect:'error',signal:AbortSignal.timeout(45000)});
      }
      const listing=await send(0);
      report.status=listing.status;
      if(listing.ok){
        const stats=await listing.json();
        const keys=new Set(objects.flatMap(o=>o.destination.keys));
        report.keys=stats.originalKeys.length;
        report.match=stats.originalKeys.filter(k=>keys.has(k)).length;
        report.unknown=stats.unknown;
        report.complete=stats.complete;
        report.uploaded=stats.parts;
        report.verified=0;
        report.failures=[];
        let pos=0;
        await Promise.all(Array.from({length:3},async()=>{
          while(pos<objects.length){
            const i=pos++,o=objects[i];
            try{
              const r=await send(i+1);
              if(!r.ok){report.failures.push([i,r.status]);continue}
              const h=createHash('sha256');
              for await(const chunk of r.body)h.update(chunk);
              if(h.digest('hex')===o.sha256)report.verified++;
              else report.failures.push([i,'integrity']);
            }catch{report.failures.push([i,'network or expiry'])}
          }
        }));
      }
    }catch{report.error='Check read tickets and connectivity'}
    finally{busy=false}
    res.json(report);
  });
};