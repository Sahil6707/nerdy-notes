'use strict';
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { r2, validatePdf } = require('./r2');

// Staging and rollback use the same MongoDB records. No bulk URL rewrites.
function storage(env = process.env, createClient = r2) {
  const mode = env.NOTE_STORAGE || 'supabase';
  if (!['supabase','r2'].includes(mode)) throw new Error('Unknown NOTE_STORAGE');
  const verified = new Map();
  let client;
  const target = () => client ||= createClient(env);
  if (mode === 'r2') {
    const report = JSON.parse(fs.readFileSync(env.R2_VERIFIED_MANIFEST, 'utf8'));
    if (report.mode !== 'verify' || !report.count || report.objects.length !== report.count ||
        report.target.bucket !== target().bucket || report.target.account !== target().account)
      throw new Error('Expected a verified manifest for this R2 bucket');
    for (const o of report.objects) {
      if (!o.sha256 || o.r2Key !== 'imports/' + o.id + '/' + o.sha256 + '.pdf')
        throw new Error('Unverified object');
      if (o.note) verified.set(o.note._id, o);
    }
  }
  async function locate(note) {
    // New uploads have no legacy copy. They remain available after a rollback.
    if (note.fileUrl.startsWith('r2://')) {
      const prefix = 'r2://' + target().bucket + '/';
      if (!note.fileUrl.startsWith(prefix)) throw new Error('Unrecognized bucket');
      return target().signedRead(note.fileUrl.slice(prefix.length));
    }
    if (mode === 'r2') {
      const entry = verified.get(String(note._id));
      if (!entry || entry.source !== note.fileUrl) throw new Error('Note has not been verified');
      return target().signedRead(entry.r2Key);
    }
    const url = new URL(note.fileUrl);
    if (url.origin !== new URL(env.SUPABASE_URL).origin || url.protocol !== 'https:' ||
        !url.pathname.startsWith('/storage/v1/object/public/notes/')) throw new Error('Unknown legacy URL');
    return url.href;
  }
  async function upload(file) {
    validatePdf(file.buffer);
    if (mode === 'r2') {
      const result = await target().put('uploads/' + randomUUID(), file.buffer);
      return 'r2://' + target().bucket + '/' + result.key;
    }
    const bucket = require('../config/supabase').storage.from('notes');
    const name = randomUUID() + '-' + file.originalname.replace(/[^\w .()-]/g, '_');
    const { error } = await bucket.upload(name, file.buffer, { contentType:'application/pdf', upsert:false });
    if (error) throw new Error('Legacy upload failed');
    return bucket.getPublicUrl(name).data.publicUrl;
  }
  return { locate, upload };
}
module.exports = storage;
