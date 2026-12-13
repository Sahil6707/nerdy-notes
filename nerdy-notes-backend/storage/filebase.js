'use strict';
const { createHash } = require('node:crypto');

const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const maxBytes = 50 * 1024 * 1024;

function validatePdf(bytes) {
  if (!bytes.length || bytes.length > maxBytes || !bytes.subarray(0, 1024).includes('%PDF-') ||
      !bytes.subarray(-2048).includes('%%EOF')) throw new Error('Invalid or incomplete PDF');
}

async function readBytes(response) {
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error('Storage HTTP ' + response.status);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('PDF exceeds size limit');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  validatePdf(bytes);
  return bytes;
}

// Only machine-generated keys are accepted. The original name stays in metadata.
function filebase(env = process.env, transport = fetch) {
  const { FILEBASE_BUCKET: bucket, FILEBASE_ACCESS_KEY_ID: accessKeyId,
    FILEBASE_SECRET_ACCESS_KEY: secretAccessKey } = env;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || '') ||
      !accessKeyId || !secretAccessKey) throw new Error('Missing Filebase configuration');
  const { AwsClient } = require('aws4fetch');
  const client = new AwsClient({ accessKeyId, secretAccessKey, service:'s3', region:'auto' });
  function url(key) {
    if (!/^(imports|uploads)\/[a-f0-9-]{36}\/[a-f0-9]{64}\.pdf$/.test(key)) throw new Error('Invalid key');
    return new URL('https://s3.filebase.io/' + bucket + '/' + key);
  }
  async function send(key, init) {
    const request = await client.sign(url(key).href, init);
    return transport(request, { redirect:'error', signal:AbortSignal.timeout(120000) });
  }
  async function verify(key, expected) {
    const data = await readBytes(await send(key, {method:'GET'}));
    if (hash(data) !== expected) throw new Error('Filebase checksum mismatch');
    return data.length;
  }
  async function put(prefix, bytes) {
    validatePdf(bytes);
    const sha256 = hash(bytes);
    const key = prefix + '/' + sha256 + '.pdf';
    // Some S3-compatible providers ignore write preconditions. Never send
    // a repeat PUT to a known object. Keep the conditional header for races.
    const prior = await send(key, {method:'HEAD'});
    if (prior.ok) return {key, sha256, size:await verify(key, sha256)};
    if (prior.status !== 404) throw new Error('Filebase HEAD HTTP ' + prior.status);
    const result = await send(key, {
      method:'PUT', body:bytes, headers:{
        'Content-Type':'application/pdf', 'If-None-Match':'*',
        'x-amz-content-sha256':sha256, 'Cache-Control':'private, no-store'
      }
    });
    // A repeat run can only reuse an existing object after a fresh read-back.
    await result.body?.cancel();
    if (!result.ok && result.status !== 412) throw new Error('Filebase PUT HTTP ' + result.status);
    const size = await verify(key, sha256);
    return { key, sha256, size };
  }
  // Reject partial listings rather than approving an incomplete import.
  async function audit(entries) {
    const endpoint = 'https://s3.filebase.io/' + bucket + '?list-type=2&prefix=imports%2F';
    const req = await client.sign(endpoint, {method:'GET'});
    const response = await transport(req, {redirect:'error',signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error('Listing HTTP ' + response.status);
    const xml = await response.text();
    const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(match => match[1]);
    const expected = new Set(entries.map(item => item.objectKey));
    if (!xml.includes('<IsTruncated>false</IsTruncated>') ||
        keys.length !== entries.length || keys.some(key => !expected.delete(key)) || expected.size)
      throw new Error('Incomplete or unexpected import listing');
    return keys.length;
  }
  async function signedRead(key) {
    const target = url(key);
    target.searchParams.set('X-Amz-Expires', '300');
    return (await client.sign(target.href, {method:'GET', aws:{signQuery:true}})).url;
  }
  return { put, verify, signedRead, audit, bucket };
}
module.exports = { filebase, hash, validatePdf, readBytes, maxBytes };
