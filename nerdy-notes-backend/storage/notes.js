'use strict';
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { filebase, validatePdf } = require('./filebase');

// Staging and rollback use the same MongoDB records. No bulk URL rewrites.
function storage(env = process.env, createClient = filebase) {
  const mode = env.NOTE_STORAGE || 'supabase';
  if (!['supabase','filebase'].includes(mode)) throw new Error('Unknown NOTE_STORAGE');
  const verified = new Map();
  let client;
  const target = () => client ||= createClient(env);
  if (mode === 'filebase') {
    const report = JSON.parse(fs.readFileSync(env.FILEBASE_VERIFIED_MANIFEST, 'utf8'));
    if (report.mode !== 'verify' || !report.count || report.objects.length !== report.count ||
        report.target.listed !== report.count || report.target.bucket !== target().bucket || report.target.provider !== 'filebase')
      throw new Error('Expected a verified manifest for this Filebase bucket');
    const keys = new Set();
    let bytes = 0;
    for (const o of report.objects) {
      if (!o.sha256 || o.objectKey !== 'imports/' + o.id + '/' + o.sha256 + '.pdf')
        throw new Error('Unverified object');
      if (keys.has(o.objectKey) || !/^[a-f0-9]{64}$/.test(o.sha256))
        throw new Error('Invalid verified key set');
      keys.add(o.objectKey);
      bytes += o.metadata.size;
      if (o.note) {
        if (verified.has(o.note._id) || o.source !== o.note.fileUrl) throw new Error('Invalid note mapping');
        verified.set(o.note._id, o);
      }
    }
    if (bytes !== report.bytes) throw new Error('Invalid manifest byte count');
  }
  async function locate(note) {
    // New uploads have no legacy copy. They remain available after a rollback.
    if (note.fileUrl.startsWith('filebase://')) {
      const prefix = 'filebase://' + target().bucket + '/';
      if (!note.fileUrl.startsWith(prefix)) throw new Error('Unrecognized bucket');
      return target().signedRead(note.fileUrl.slice(prefix.length));
    }
    if (mode === 'filebase') {
      const entry = verified.get(String(note._id));
      if (!entry || entry.source !== note.fileUrl) throw new Error('Note has not been verified');
      return target().signedRead(entry.objectKey);
    }
    const url = new URL(note.fileUrl);
    if (url.origin !== new URL(env.SUPABASE_URL).origin || url.protocol !== 'https:' ||
        !url.pathname.startsWith('/storage/v1/object/public/notes/')) throw new Error('Unknown legacy URL');
    return url.href;
  }
  async function upload(file) {
    validatePdf(file.buffer);
    if (mode === 'filebase') {
      const result = await target().put('uploads/' + randomUUID(), file.buffer);
      return 'filebase://' + target().bucket + '/' + result.key;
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
