// HTTP integration with an in-memory note store and no external connections.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Note = require('../models/Note');
const User = require('../models/User');
const Purchase = require('../models/Purchase');
const crypto = require('node:crypto');

test('student login, free and premium PDFs, purchase checks, admin upload and removal', async t => {
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.PDF_GATEWAY='https://gateway.example.test';
  const student = new User({name:'Student',role:'student',email:'student@example.test',
    password:await bcrypt.hash('example-only',4)});
  User.findOne = async ({email}) => email===student.email ? student : null;
  let registered;
  User.prototype.save=async function(){registered=this};
  const notes = new Map();
  let purchased = false;
  Purchase.exists = async filter => purchased && filter.paymentVerified===true && filter.providerPaymentId.$type==='string' && filter.user === String(student._id) && filter.note === 'paid';
  Note.findById = async id => notes.get(id);
  Note.findByIdAndDelete = async id => notes.delete(id);
  Note.prototype.save = async function () { notes.set(String(this._id),this.toObject()); };
  Note.find = filter => ({select:()=>({sort:()=>[...notes.values()].filter(n=>n.subject===filter.subject)
    .map(({fileUrl,...n})=>n)})});
  const storagePath = require.resolve('../storage/notes');
  const {maxBytes,validatePdf}=require(storagePath);
  require.cache[storagePath] = {loaded:true,exports:()=>({
    locate:async ()=>'https://gateway.example.test/pdf',
    upload:async ()=>'kv://uploads/fixture'
  })};
  Object.assign(require.cache[storagePath].exports,{maxBytes,validatePdf});
  const app = express();
  app.use(express.json());
  app.use('/auth',require('../routes/authRoutes'));
  app.use('/purchase',require('../routes/purchaseRoutes'));
  app.use('/notes',require('../routes/notesRoutes'));
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const registration=await fetch(origin+'/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'New',email:'new@example.test',password:'example-only',role:'admin'})});
  assert.equal(registration.status,200);
  assert.equal(registered.role,'student');
  assert.ok(await bcrypt.compare('example-only',registered.password));
  const login = await fetch(origin+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:student.email,password:'example-only'})});
  assert.equal(login.status,200);
  const {token} = await login.json();
  const admin = jwt.sign({id:String(student._id),role:'admin'},process.env.JWT_SECRET);
  const call = (route,key,method='GET',body) => fetch(origin+route,{method,body,
    headers:key ? {Authorization:'Bearer '+key} : {}});
  notes.set('free',{_id:'free',title:'Free',subject:'math',isPremium:false});
  notes.set('paid',{_id:'paid',title:'Paid',subject:'physics',isPremium:true});
  assert.equal((await call('/notes/preview/free?link=1')).status,200);
  assert.equal((await call('/notes/download/free?link=1')).status,401);
  assert.equal((await call('/notes/download/free?link=1',token)).status,200);
  assert.equal((await call('/notes/preview/paid?link=1')).status,401);
  assert.equal((await call('/notes/download/paid?link=1',token)).status,403);
  assert.equal((await call('/purchase/buy',token,'POST')).status,403);
  assert.equal((await call('/notes/preview/paid?link=1',admin)).status,200);
  purchased = true;
  assert.equal((await call('/notes/download/paid?link=1',token)).status,200);
  assert.equal((await call('/notes/upload',token,'POST')).status,403);
  const data = new FormData();
  for (const [k,v] of Object.entries({subject:'math',year:'1',module:'2',title:'Fixture',type:'free'})) data.set(k,v);
  data.set('pdf',new Blob(['%PDF-1.7\nfixture\n%%EOF'],{type:'application/pdf'}),'fixture.pdf');
  const uploaded = await call('/notes/upload',admin,'POST',data);
  assert.equal(uploaded.status,200);
  const {note} = await uploaded.json();
  assert.equal(note.fileUrl,undefined);
  assert.equal((await (await call('/notes?subject=math')).json()).length,2);
  assert.equal((await call('/notes/'+note._id,token,'DELETE')).status,403);
  assert.equal((await call('/notes/'+note._id,admin,'DELETE')).status,200);
  assert.equal(notes.size,2);
});
