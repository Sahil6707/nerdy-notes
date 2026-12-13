'use strict';
// node storage/recover.js backup|transfer|verify /private/inventory.json /private/backup
// No database writes. Each completed file survives an interrupted run.
const fs = require('node:fs');
const path = require('node:path');
const { hash, validatePdf, readBytes, filebase } = require('./filebase');
const { randomUUID } = require('node:crypto');

function sourceTag(bytes, tag) {
  // Supabase S3 ETags may be multipart. Never equate these to SHA-256.
  const n = Number(tag.split('-')[1]);
  if (!n) return hash(bytes, 'md5');
  const parts = [];
  for (let i = 0; i < bytes.length; i += 5 * 1024 * 1024) {
    parts.push(Buffer.from(hash(bytes.subarray(i, i + 5 * 1024 * 1024), 'md5'), 'hex'));
  }
  return hash(Buffer.concat(parts), 'md5') + '-' + parts.length;
}

function check(item, bytes) {
  validatePdf(bytes);
  const tag = item.metadata.eTag.replaceAll('"', '');
  if (bytes.length !== item.metadata.size || sourceTag(bytes, tag) !== tag)
    throw new Error('Source size or ETag mismatch. Check multipart boundaries before proceeding.');
  return hash(bytes);
}

async function run(mode, inventory, dir, transport = fetch, env = process.env) {
  if (!['backup','transfer','verify'].includes(mode)) throw new Error('Choose backup, transfer or verify');
  const { objects } = JSON.parse(fs.readFileSync(inventory, 'utf8'));
  if (!objects.length || new Set(objects.map(o => o.name)).size !== objects.length ||
      new Set(objects.map(o => o.id)).size !== objects.length) throw new Error('Invalid inventory');
  const base = new URL(env.SUPABASE_URL);
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/$/.test(base.href)) throw new Error('Invalid source');
  fs.mkdirSync(dir, {recursive:true, mode:0o700});
  const save = (file, data) => fs.writeFileSync(file, data, {flag:'wx', mode:0o600});
  const entries = [];
  let missing = 0;
  for (const item of objects) {
    if (!/^[\w .()-]+\.pdf$/i.test(item.name) ||
        item.source !== base.origin + '/storage/v1/object/public/notes/' + encodeURIComponent(item.name) ||
        (item.note && item.note.fileUrl !== item.source)) throw new Error('Unexpected source mapping');
    const file = path.join(dir, item.name);
    if (!fs.existsSync(file) && mode === 'backup') {
      const response = await transport(item.source, {
        redirect:'error', signal:AbortSignal.timeout(120000)
      });
      if (response.status === 404) {
        await response.body?.cancel();
        console.error('Missing source', item.id);
        missing++;
        continue;
      }
      const data = await readBytes(response);
      check(item, data);
      save(file, data);
    }
    const sha256 = check(item, fs.readFileSync(file));
    const entry = {...item, sha256, objectKey:null};
    // Older source inventories can contain a null destination placeholder.
    for (const key of Object.keys(entry)) {
      if (key.endsWith('Key') && key !== 'objectKey' && entry[key] === null) delete entry[key];
    }
    entries.push(entry);
    console.log('Checked local PDF', entries.length, 'of', objects.length);
  }
  if (missing) throw new Error('Incomplete backup. Missing files: ' + missing);
  let target = null;
  if (mode !== 'backup') {
    if (entries.reduce((total, item) => total + item.metadata.size, 0) > 5e9)
      throw new Error('Inventory exceeds the free storage allowance');
    const dest = filebase(env, transport);
    target = {provider:'filebase', bucket:dest.bucket};
    for (const item of entries) {
      const prefix = 'imports/' + item.id;
      const key = prefix + '/' + item.sha256 + '.pdf';
      if (mode === 'transfer') {
        const data = fs.readFileSync(path.join(dir, item.name));
        if (check(item, data) !== item.sha256) throw new Error('Backup changed');
        await dest.put(prefix, data);
      } else await dest.verify(key, item.sha256);
      item.objectKey = key;
    }
    if (mode === 'verify') target.listed = await dest.audit(entries);
  }
  const report = path.join(dir, mode + '-' + randomUUID() + '.json');
  save(report, JSON.stringify({ mode, target, checkedAt:new Date(), count:entries.length,
    bytes:entries.reduce((n,o)=>n + o.metadata.size, 0), objects:entries }, null, 2));
  console.log('Manifest', report);
  return report;
}
module.exports = { run, check };
if (require.main === module) {
  // Recovery works with Node 22 alone, including on a clean backup machine.
  if (fs.existsSync('.env')) process.loadEnvFile();
  run(...process.argv.slice(2,5)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
