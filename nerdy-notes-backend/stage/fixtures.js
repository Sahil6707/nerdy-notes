'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const express=require('express'),bcrypt=require('bcryptjs');
const Note=require('../models/Note'),User=require('../models/User'),Purchase=require('../models/Purchase');
const {plan,apply}=require('../storage/references');
module.exports=app=>{
  const env=process.env;
  if(env.NN_ENV!=='isolated'||env.NOTE_STORAGE!=='kv'||env.PDF_GATEWAY!=='https://nerdynotes-storage-staging.sahilkoslia2220.workers.dev')
    throw Error('Not an isolated worker');
  const data=JSON.parse(require('node:zlib').gunzipSync(Buffer.from(env.STAGE_DATA,'base64')));
  const objects=data.map(([name,size,sha256,record])=>{
    const source='https://isolated.invalid/notes/'+encodeURIComponent(name);
    const localPath='notes/'+name;
    const note=record?{_id:record[0],subject:record[1],title:record[2],module:record[3],year:record[4],isPremium:record[5],fileUrl:source}:null;
    return {name,localPath,source,note,sha256,metadata:{size},destination:{sha256,bytes:size,
      keys:Array.from({length:Math.ceil(size/16777216)},(_,i)=>localPath+'/'+i)}};
  });
  const report={destination:{verified:true,keys:29,origin:env.PDF_GATEWAY},objects};
  env.PDF_MANIFEST=path.join(fs.mkdtempSync(path.join(require('os').tmpdir(),'nn-')),'notes.json');
  fs.writeFileSync(env.PDF_MANIFEST,JSON.stringify(report),{mode:0o600});
  env.JWT_SECRET=crypto.randomBytes(48).toString('hex');
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE items(k TEXT PRIMARY KEY,body TEXT);CREATE TABLE pdf_map(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
  const get=k=>JSON.parse(db.prepare('SELECT body FROM items WHERE k=?').get(k)?.body||'null');
  const set=(k,v)=>db.prepare('INSERT OR REPLACE INTO items VALUES(?,?)').run(k,JSON.stringify(v));
  const remove=k=>db.prepare('DELETE FROM items WHERE k=?').run(k).changes;
  const all=()=>db.prepare("SELECT body FROM items WHERE k LIKE 'note:%'").all().map(r=>JSON.parse(r.body));
  for(const o of objects)if(o.note)set('note:'+o.note._id,o.note);
  const migration=plan(report,all());
  const checks=[apply(db,migration),apply(db,migration,false,false),apply(db,migration,false,false),
    apply(db,migration,true,false),apply(db,migration,true,false),apply(db,migration,false,false)];
  if(String(checks)!=='18,18,0,18,0,18')throw Error('Cannot rehearse');
  function project(n){if(!n)return null;const {fileUrl,uploadedBy,...metadata}=n;return metadata}
  Note.findById=id=>{
    const n=get('note:'+id);
    return Object.assign(Promise.resolve(n),{select:async()=>project(n)});
  };
  Note.find=(q={})=>{
    const list=all().filter(n=>Object.entries(q).every(([k,v])=>n[k]===v));
    const safe=list.map(project);
    return Object.assign(Promise.resolve(list),{select:()=>Object.assign(Promise.resolve(safe),{sort:async()=>safe.sort((a,b)=>a.module-b.module)})});
  };
  Note.findByIdAndDelete=async id=>remove('note:'+id);
  Note.prototype.save=async function(){await this.validate();set('note:'+this._id,this);return this};
  User.findOne=async({email})=>get('user:'+email);
  User.prototype.save=async function(){await this.validate();set('user:'+this.email,this);return this};
  Purchase.exists=async q=>q.paymentVerified===true&&get('verified:'+q.user+':'+q.note)===true;
  const adminPassword=crypto.randomBytes(32).toString('hex');
  const admin=new User({name:'Test administrator',email:'admin@example.test',password:bcrypt.hashSync(adminPassword,10),role:'admin'});
  set('user:'+admin.email,admin);
  const api=express();
  api.use(express.json({limit:'20kb'}));
  api.use('/api/auth',require('../routes/authRoutes'));
  api.use('/api/notes',require('../routes/notesRoutes'));
  api.use('/api/purchase',require('../routes/purchaseRoutes'));
  api.use('/api/admin',require('../routes/adminRoutes'));
  api.use((err,req,res,next)=>res.headersSent?res.destroy():res.sendStatus(500));
  app.use(api);
  app.use(express.static(path.join(__dirname,'../../nerdy-notes-frontend'),{cacheControl:false,dotfiles:'deny',
    setHeaders(res,file){if(/\.(css|js|ico)$/.test(file))res.setHeader('Cache-Control','private, max-age=300, must-revalidate')}
  }));
  require('./delivery')(app,objects);
  let progress={state:'ready'};
  app.get('/_checks',(req,res)=>res.type('html').send('<!doctype html><title>Private checks</title><pre>'+JSON.stringify(progress,null,2)+'</pre><form method=post><button>Run hosted checks</button></form>'));
  app.post('/_checks',(req,res)=>{
    if(progress.state==='running'||progress.state==='passed')return res.sendStatus(409);
    progress={state:'running',migration:checks};
    require('./smoke')({api,objects,progress,adminPassword,set,get,remove}).then(()=>progress.state='passed').catch(()=>progress.state='failed');
    res.redirect(303,'/_checks');
  });
};
