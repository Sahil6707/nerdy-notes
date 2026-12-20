'use strict';
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
module.exports=async({api,objects,progress:p,adminPassword,set,get,remove})=>{
  const store=require('../storage/notes')();
  const server=api.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const root='http://127.0.0.1:'+server.address().port+'/api/';
  const request=async (route,status=200,opts={})=>{
    const r=await fetch(route.startsWith('https:')?route:root+route,{...opts,redirect:'error',signal:AbortSignal.timeout(120000)});
    p.lastStatus=r.status;
    assert.equal(r.status,status);
    return r;
  };
  const json=(body,token)=>({method:'POST',headers:{'Content-Type':'application/json',...auth(token)},body:JSON.stringify(body)});
  const auth=token=>token?{Authorization:'Bearer '+token}:{};
  const account={email:crypto.randomUUID()+'@example.test',name:'Fixture',password:crypto.randomBytes(24).toString('hex')};
  try{
    p.step='accounts';
    await request('auth/register',200,json({...account,role:'admin'}));
    const student=await (await request('auth/login',200,json(account))).json();
    assert.equal(student.user.role,'student');
    const admin=await (await request('auth/login',200,json({email:'admin@example.test',password:adminPassword}))).json();
    assert.equal(admin.user.role,'admin');
    const staff={headers:auth(admin.token)},learner={headers:auth(student.token)};
    await request('admin/notes',403,learner);
    await request('admin/notes',200,staff);
    await request('notes/upload',403,{method:'POST',...learner});
    await request('purchase/buy',403,json({price:1},student.token));
    p.accounts=true;
    p.step='inventory';
    p.capacity=await (await request('notes/storage-usage',200,staff)).json();
    assert.equal(p.capacity.originalParts,29);
    const notes=await (await request('notes')).json();
    assert.equal(notes.length,18);
    assert.ok(notes.every(n=>!n.fileUrl));
    const sample=objects.find(o=>o.note&&o.metadata.size>40000000);
    await request(process.env.PDF_GATEWAY+'/pdf',403);
    await request(store.auditLink(sample,true),403);
    p.unsignedAndExpired=true;
    let large;
    p.linked=0;p.unlinked=0;p.bytes=0;p.ranges=0;
    for(const [i,o] of objects.entries()){
      p.step='object '+(i+1);
      let url;
      if(o.note){
        const id=o.note._id;
        assert.ok(notes.find(n=>n._id===id&&n.subject===o.note.subject));
        url=(await (await request('notes/preview/'+id+'?link=1')).json()).url;
        await request('notes/download/'+id+'?link=1',401);
        const link=(await (await request('notes/download/'+id+'?link=1',200,learner)).json()).url;
        const dl=await request(link);
        assert.match(dl.headers.get('content-disposition'),/^attachment; filename="[^"]+\.pdf"$/i);
        assert.equal(hash(Buffer.from(await dl.arrayBuffer())),o.sha256);
        p.linked++;
      }else{url=store.auditLink(o);p.unlinked++}
      const r=await request(url);
      assert.equal(r.headers.get('content-disposition').split(';')[0],'inline');
      assert.match(r.headers.get('cache-control'),/no-store/);
      const buf=Buffer.from(await r.arrayBuffer());
      assert.equal(buf.length,o.metadata.size);assert.equal(hash(buf),o.sha256);
      p.bytes+=buf.length;
      if(o===sample){
        large=buf;
        for(const [start,end] of [[0,1023],[16777200,16777246],[33554420,33554480],[buf.length-2048,buf.length-1]]){
          const part=await request(url,206,{headers:{Range:'bytes='+start+'-'+end}});
          assert.equal(part.headers.get('content-range'),'bytes '+start+'-'+end+'/'+buf.length);
          assert.deepEqual(Buffer.from(await part.arrayBuffer()),buf.subarray(start,end+1));p.ranges++;
        }
        await request(url,416,{headers:{Range:'bytes='+buf.length+'-'}});
      }
    }
    p.step='failure handling';
    p.faults=await require('./faults')(large);
    p.step='upload';
    const data=new FormData();
    for(const [k,v] of Object.entries({subject:'math',year:'1',module:'3',type:'premium',title:'Isolated test'}))data.set(k,v);
    data.set('pdf',new Blob([large],{type:'application/pdf'}),'sample.pdf');
    const {note}=await (await request('notes/upload',200,{...staff,method:'POST',body:data})).json();
    const id=note._id,ref=get('note:'+id).fileUrl;
    try{
      p.step='premium';
      const route='notes/preview/'+id+'?link=1';
      await request(route,401);await request(route,403,learner);
      await request(route,200,staff);
      const user=get('user:'+account.email);
      set('verified:'+user._id+':'+id,true);
      const signed=await (await request(route,200,learner)).json();
      assert.equal(hash(Buffer.from(await (await request(signed.url)).arrayBuffer())),sample.sha256);
      p.uploadBytes=large.length;p.premiumFixture=true;
      await request('notes/'+id,403,{...learner,method:'DELETE'});
      await request('notes/'+id,200,{...staff,method:'DELETE'});
      assert.equal((await (await request('notes')).json()).length,18);
    }finally{
      remove('note:'+id);
      await store.discard(ref);
    }
    p.step='complete';
  }catch(error){p.reason=error.code||error.name;throw error}
  finally{remove('user:'+account.email);server.close()}
};
