'use strict';
// This entry point has no production database connector or production credentials.
const crypto=require('node:crypto');
const express=require('express');
const app=express();
const env=process.env;
if(env.MONGO_URI || env.MONGODB_URI || env.SUPABASE_KEY || env.NN_ENV!=='isolated') throw Error('Refusing non-isolated configuration');
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.set({'X-Robots-Tag':'noindex, nofollow, noarchive, nosnippet','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','X-Frame-Options':'SAMEORIGIN'});
  next();
});
app.get('/robots.txt',(req,res)=>res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.get('/healthz',(req,res)=>res.send('ok'));
const sessions=new Map();
const digest=x=>crypto.createHash('sha256').update(x).digest();
const gate='<!doctype html><meta name="robots" content="noindex"><title>NerdyNotes private staging</title><form method="post" action="/unlock"><label>Staging access <input type="password" name="access" autocomplete="off" required></label><button>Continue</button></form>';
let attempts=0;
setInterval(()=>{attempts=0;for(const [id,end] of sessions)if(end<Date.now())sessions.delete(id)},60000).unref();
app.post('/unlock',express.urlencoded({extended:false,limit:'1kb'}),(req,res)=>{
  if(++attempts>15)return res.sendStatus(429);
  if(!env.STAGE_ACCESS || env.STAGE_ACCESS.length<24 || typeof req.body?.access!=='string' ||
    !crypto.timingSafeEqual(digest(req.body.access),digest(env.STAGE_ACCESS)))return res.sendStatus(403);
  const id=crypto.randomBytes(32).toString('hex');
  sessions.set(id,Date.now()+3600000);
  res.cookie('__Host-NNStage',id,{httpOnly:true,sameSite:'strict',secure:true,path:'/',maxAge:3600000});
  res.redirect(303,'/');
});
app.use((req,res,next)=>{
  const id=/(?:^|;\s*)__Host-NNStage=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
  if(sessions.get(id)>Date.now())return next();
  if(req.method==='GET'&&req.path==='/')return res.status(401).type('html').send(gate);
  res.sendStatus(401);
});
if (env.PDF_SIGNING_KEY && env.STAGE_ACCESS && env.STAGE_DATA && env.PDF_SIGNING_KEY!==env.STAGE_ACCESS) {
  require('./fixtures')(app);
}
app.use((req,res)=>res.sendStatus(503));
app.use((err,req,res,next)=>res.headersSent?res.destroy():res.sendStatus(500));
app.listen(Number(env.PORT)||10000,'0.0.0.0');
