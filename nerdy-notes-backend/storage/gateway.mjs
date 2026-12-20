const chunk=16777216;
const enc=new TextEncoder();
const base={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow, noarchive',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const fail=(status,extra={})=>new Response(null,{status,headers:{...base,...extra}});
const hits=new Map();
function limited(ip) {
  const minute=Math.floor(Date.now()/60000);
  if(hits.size>4096)hits.clear();
  const old=hits.get(ip);
  const count=old?.minute===minute?old.count+1:1;
  hits.set(ip,{minute,count});
  return count>180;
}
function bounds(raw,size) {
  if(!raw)return [0,size-1];
  const m=/^bytes=(\d*)-(\d*)$/.exec(raw);
  if(!m || (!m[1]&&!m[2]))return null;
  const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  const end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
  return Number.isSafeInteger(start)&&start<=end?[start,end]:null;
}
export default {
  async fetch(request,env){
    const u=new URL(request.url);
    if(!env.PDFS||!env.PDF_SIGNING_KEY||env.PDF_SIGNING_KEY.length<32)return fail(503);
    if(u.pathname!=='/pdf')return fail(404);
    const ip=request.headers.get('CF-Connecting-IP');
    if(ip&&limited(ip))return fail(429,{'Retry-After':'60'});
    try{
      const token=u.searchParams.get('ticket')||'';
      const hex=u.searchParams.get('sig')||'';
      if(!/^[\w-]{10,1500}$/.test(token)||!/^[a-f0-9]{64}$/.test(hex))return fail(403);
      const key=await crypto.subtle.importKey('raw',enc.encode(env.PDF_SIGNING_KEY),
        {name:'HMAC',hash:'SHA-256'},false,['verify']);
      const sig=Uint8Array.from(hex.match(/../g),v=>parseInt(v,16));
      if(!await crypto.subtle.verify('HMAC',key,sig,enc.encode(token)))return fail(403);
      const claim=JSON.parse(new TextDecoder().decode(Uint8Array.from(
        atob(token.replace(/-/g,'+').replace(/_/g,'/')),v=>v.charCodeAt(0))));
      const {method,path,size,exp,index,download,host}=claim;
      if(host!==u.host||!(method===request.method||(method==='GET'&&request.method==='HEAD'))||
        !Number.isSafeInteger(exp)||exp<=Date.now()||exp>Date.now()+180000||
        !Number.isSafeInteger(size)||size<=0||size>52428800||
        !/^(notes|uploads)\/[^/\\]+\.pdf$/.test(path))return fail(403);
      const parts=Math.ceil(size/chunk);
      if(method==='POST'&&path==='uploads/status.pdf'){
        const result=await env.PDFS.list({limit:1000});
        const originals=result.keys.filter(k=>k.name.startsWith('notes/'));
        const replicas=result.keys.filter(k=>k.name.startsWith('replica/notes/')&&k.metadata?.bytes);
        const keys=new Set([...originals.map(k=>k.name),...replicas.map(k=>k.name.slice(8))]);
        const extra=result.keys.filter(k=>k.name.startsWith('uploads/'));
        return Response.json({originalKeys:[...keys],primaryParts:originals.length,replicaParts:replicas.length,complete:result.list_complete,
          uploaded:extra.reduce((s,k)=>s+(k.metadata?.bytes||0),0),parts:extra.length,
          unknown:result.keys.length-originals.length-replicas.length-extra.filter(k=>k.metadata?.bytes).length},{headers:base});
      }
      if(method==='PUT'||method==='DELETE'){
        if(!/^uploads\/[0-9a-f-]{36}\.pdf$/.test(path)||!Number.isInteger(index)||index<0||index>=parts)return fail(403);
        const name=path+'/'+index;
        if(method==='DELETE'){
          await env.PDFS.delete(name);
          return fail(204);
        }
        const bytes=Math.min(chunk,size-index*chunk);
        if(Number(request.headers.get('content-length'))!==bytes)return fail(400);
        // Random server-only upload IDs are unique. Avoid negatively caching a new key before writing.
        const opts={metadata:{bytes}};
        if(host==='nerdynotes-storage-staging.sahilkoslia2220.workers.dev')opts.expirationTtl=3600;
        else if(env.PDF_UPLOAD_MODE!=='durable')return fail(503);
        await env.PDFS.put(name,request.body,opts);
        return fail(201);
      }
      if(method!=='GET')return fail(403);
      const raw=request.headers.get('If-Range')?null:request.headers.get('Range');
      const selected=bounds(raw,size);
      if(!selected)return fail(416,{'Content-Range':'bytes */'+size});
      const [first,last]=selected;
      const length=last-first+1;
      const headers=new Headers({...base,'Content-Type':'application/pdf','Accept-Ranges':'bytes',
        'Content-Length':String(length),'Content-Disposition':download
          ? 'attachment; filename="'+path.split('/').pop().replace(/^\d+-/,'').replace(/[^a-zA-Z0-9 ._()-]/g,'_')+'"'
          : 'inline'});
      if(raw)headers.set('Content-Range','bytes '+first+'-'+last+'/'+size);
      const origin=request.headers.get('Origin');
      if(origin&&(env.PDF_ORIGINS||'').split(',').includes(origin)){
        headers.set('Access-Control-Allow-Origin',origin);
        headers.set('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, Content-Disposition');
        headers.set('Vary','Origin');
      }
      const response={status:raw?206:200,headers};
      if(request.method==='HEAD')return new Response(null,response);
      const start=Math.floor(first/chunk),end=Math.floor(last/chunk);
      const streams=await Promise.all(Array.from({length:end-start+1},async(_,i)=>{
        const key=path+'/'+(start+i);
        const main=await env.PDFS.get(key,'stream').catch(()=>null);
        if(main||!key.startsWith('notes/'))return main;
        return env.PDFS.get('replica/'+key,'stream');
      }));
      if(streams.some(s=>!s)){
        await Promise.allSettled(streams.map(s=>s?.cancel()));
        return fail(503,{'Retry-After':'60'});
      }
      const pipe=typeof FixedLengthStream==='function'?new FixedLengthStream(length):new TransformStream();
      (async()=>{
        let offset=start*chunk;
        for(const s of streams){
          const count=Math.min(size-offset,chunk);
          if(offset>=first&&offset+count-1<=last){
            await s.pipeTo(pipe.writable,{preventClose:true});
            offset+=count;
          }else{
            const reader=s.getReader(),writer=pipe.writable.getWriter();
            try{
              while(offset<=last){
                const {value,done}=await reader.read();
                if(done)break;
                const from=Math.max(0,first-offset),to=Math.min(value.length,last-offset+1);
                if(to>from)await writer.write(value.subarray(from,to));
                offset+=value.length;
              }
            }finally{writer.releaseLock();await reader.cancel().catch(()=>{});}
          }
        }
        await pipe.writable.close();
      })().catch(async()=>{await pipe.writable.abort().catch(()=>{});await Promise.allSettled(streams.map(s=>s.cancel()))});
      return new Response(pipe.readable,response);
    }catch{return fail(503,{'Retry-After':'60'});}
  }
};
