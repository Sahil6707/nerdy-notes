const express = require('express');
const { pipeline } = require('node:stream/promises');
const Note = require('../models/Note');
const Purchase = require('../models/Purchase');
const auth = require('../middlewares/authMiddleware');
const admin = require('../middlewares/adminMiddleware');
const upload = require('../middlewares/upload');
const { validatePdf } = require('../storage/notes');
const store = require('../storage/notes')();
const router = express.Router();
const fields = '-fileUrl -uploadedBy';

let writing=false;
router.get('/storage-usage',auth,admin,async(req,res)=>{
  try{res.set('Cache-Control','no-store').json(await store.usage())}
  catch{res.set('Retry-After','60').sendStatus(503)}
});
function reserve(req,res,next){
  if(writing)return res.set('Retry-After','30').sendStatus(429);
  writing=true;
  res.on('close',()=>{writing=false});
  next();
}
router.post('/upload', auth, admin, reserve, upload.single('pdf'), async (req,res) => {
  try { validatePdf(req.file.buffer); }
  catch { return res.status(400).json({message:'A valid PDF is required'}); }
  const {title, subject, year, module, type} = req.body;
  if(type==='premium' && process.env.NOTE_STORAGE==='supabase')
    return res.status(503).json({message:'Premium uploads require private storage'});
  const note = new Note({ title, subject, year, module, isPremium:type === 'premium',
    uploadedBy:req.user.id });
  try {
    await note.validate(['title','subject','year','module']);
    if(process.env.NOTE_STORAGE==='kv'){
      const usage=await store.usage();
      if(!usage||usage.bytes+req.file.size>900000000)return res.status(507).json({message:'Storage capacity reached'});
    }
    note.fileUrl = await store.upload(req.file);
    await note.save();
    const {fileUrl, ...metadata} = note.toObject();
    res.json({message:'Note uploaded successfully',note:metadata});
  } catch (error) {
    // An ambiguous database write may have succeeded. Keep verified bytes for reconciliation.
    if(note.fileUrl?.startsWith('kv://'))console.warn('Reconcile upload against database',String(note._id));
    res.set('Retry-After','60').status(error.name === 'ValidationError' ? 400 : 503).json({message:'Upload failed. Check storage and retry later.'});
  }
});

router.get('/', async (req,res) => {
  const subject = req.query.subject;
  if (subject && typeof subject !== 'string') return res.sendStatus(400);
  res.set('Cache-Control',subject?'private, max-age=30':'no-store');
  res.json(await Note.find(subject ? {subject} : {}).select(fields).sort({module:1}));
});
router.get('/hello', (req,res) => res.send('Notes route working'));
router.get('/premium', auth, async (req,res) => {
  res.json(await Note.find({isPremium:true}).select(fields));
});
async function allowed(user, note) {
  if (!note.isPremium || user?.role === 'admin') return true;
  // Old price-only documents are retained. Only independently reconciled receipts authorize access.
  return Boolean(user && await Purchase.exists({user:user.id,note:note._id,
    paymentVerified:true,providerPaymentId:{$type:'string',$ne:''}}));
}
router.get('/premium/:noteId', auth, async (req,res) => {
  const note = await Note.findById(req.params.noteId).select(fields);
  if (!note) return res.sendStatus(404);
  if (!await allowed(req.user,note)) return res.sendStatus(403);
  res.json(note);
});
router.delete('/:id', auth, admin, async (req,res) => {
  const note = await Note.findByIdAndDelete(req.params.id);
  if (!note) return res.sendStatus(404);
  res.json({message:'Note deleted successfully'});
});

// Free previews remain public. Browser clients obtain a short-lived link only
// after authorization. Plain API requests still receive PDF bytes.
async function serve(req,res,download) {
  const note = await Note.findById(req.params.id);
  if (!note) return res.sendStatus(404);
  if (!await allowed(req.user,note)) return res.sendStatus(req.user ? 403 : 401);
  res.setHeader('Cache-Control','private, no-store');
  try {
    const url = await store.locate(note,download);
    const name = note.title.replace(/[^a-zA-Z0-9 ._-]/g,'_') + '.pdf';
    if (req.query.link === '1' && new URL(url).origin === process.env.PDF_GATEWAY)
      return res.json({url,name});
    const upstream = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(120000),
      headers:req.headers.range?{Range:req.headers.range}:{}});
    if([416,429,503].includes(upstream.status)){
      await upstream.body?.cancel();
      if(upstream.headers.has('content-range'))res.set('Content-Range',upstream.headers.get('content-range'));
      return res.set('Retry-After','60').sendStatus(upstream.status);
    }
    if (![200,206].includes(upstream.status) || !/^application\/pdf\b/i.test(upstream.headers.get('content-type') || '')) {
      await upstream.body?.cancel();
      return res.sendStatus(502);
    }
    res.status(upstream.status);
    for(const h of ['content-length','content-range','accept-ranges'])if(upstream.headers.has(h))res.setHeader(h,upstream.headers.get(h));
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/pdf');
    res.setHeader('Content-Disposition',(download?'attachment':'inline') + '; filename="' + name + '"');
    await pipeline(upstream.body,res);
  } catch {
    if (!res.headersSent) res.set('Retry-After','30').sendStatus(503);
    else res.destroy();
  }
}
router.get('/preview/:id', (req,res,next) => req.headers.authorization ? auth(req,res,next) : next(),
  (req,res) => serve(req,res,false));
router.get('/download/:id', auth, (req,res) => serve(req,res,true));
router.use((err,req,res,next)=>{
  if (res.headersSent) return next(err);
  if (err.code==='LIMIT_FILE_SIZE') return res.sendStatus(413);
  if (err.name==='CastError' || err.name==='MulterError') return res.sendStatus(400);
  res.sendStatus(500);
});
module.exports = router;
