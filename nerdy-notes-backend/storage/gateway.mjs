// Module Worker. Bind only PDFS and a dedicated random PDF_SIGNING_KEY secret.
const chunk = 16 * 1024 * 1024;
const enc = new TextEncoder();
const fail = status => new Response(null, {status, headers:{'Cache-Control':'no-store'}});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.PDFS || !env.PDF_SIGNING_KEY || env.PDF_SIGNING_KEY.length < 48) return fail(503);
    if (url.pathname !== '/pdf' || !['GET','PUT'].includes(request.method)) return fail(404);
    try {
      const token = url.searchParams.get('ticket') || '';
      const signature = url.searchParams.get('sig') || '';
      if (!/^[\w-]{10,1500}$/.test(token) || !/^[a-f0-9]{64}$/.test(signature)) return fail(403);
      const key = await crypto.subtle.importKey('raw', enc.encode(env.PDF_SIGNING_KEY),
        {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
      const sig = Uint8Array.from(signature.match(/../g), x=>parseInt(x,16));
      if (!await crypto.subtle.verify('HMAC',key,sig,enc.encode(token))) return fail(403);
      const {method,path,size,exp,index,download,host} = JSON.parse(new TextDecoder().decode(
        Uint8Array.from(atob(token.replace(/-/g,'+').replace(/_/g,'/')),s=>s.charCodeAt(0))));
      if (host !== url.host || method !== request.method || !Number.isSafeInteger(exp) ||
          exp <= Date.now() || exp > Date.now()+180000 || !Number.isSafeInteger(size) ||
          size <= 0 || size > 50*1024*1024 || !/^(notes|uploads)\/[^/\\]+\.pdf$/i.test(path)) return fail(403);
      const parts = Math.ceil(size/chunk);
      if (method === 'PUT') {
        if (!path.startsWith('uploads/') || !Number.isInteger(index) || index < 0 || index >= parts ||
            Number(request.headers.get('content-length')) !== Math.min(chunk,size-index*chunk)) return fail(400);
        const name = path+'/'+index;
        const existing = await env.PDFS.get(name,'stream');
        if (existing) { await existing.cancel(); return fail(409); }
        await env.PDFS.put(name, request.body);
        return fail(201);
      }
      const streams = await Promise.all(Array.from({length:parts},(_,i)=>env.PDFS.get(path+'/'+i,'stream')));
      if (streams.some(x=>!x)) {
        await Promise.all(streams.map(s=>s?.cancel()));
        return fail(503);
      }
      // Pipe without buffering a PDF in Worker memory.
      const pipe = new TransformStream();
      (async()=>{
        for (let i=0;i<parts;i++) await streams[i].pipeTo(pipe.writable,{preventClose:i+1<parts});
      })().catch(async()=>{await pipe.writable.abort().catch(()=>{});});
      const headers = new Headers({
        'Content-Type':'application/pdf','Cache-Control':'private, no-store',
        'Content-Disposition':download?'attachment':'inline',
        'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'
      });
      const origin = request.headers.get('Origin');
      if (origin && (env.PDF_ORIGINS || '').split(',').includes(origin)) {
        headers.set('Access-Control-Allow-Origin',origin);
        headers.set('Vary','Origin');
      }
      return new Response(pipe.readable,{headers});
    } catch { return fail(503); }
  }
};
