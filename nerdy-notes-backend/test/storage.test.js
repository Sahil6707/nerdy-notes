const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { filebase, hash } = require('../storage/filebase');
const { run } = require('../storage/recover');
const storage = require('../storage/notes');

const env = {FILEBASE_ACCESS_KEY_ID:'fixture', FILEBASE_SECRET_ACCESS_KEY:'fixture',
  FILEBASE_BUCKET:'nerdy-test', SUPABASE_URL:'https://fixture.supabase.co'};
const pdf = Buffer.from('%PDF-1.7\nfixture\n%%EOF');
const source = env.SUPABASE_URL + '/storage/v1/object/public/notes/test.pdf';
const note = {_id:'abc', fileUrl:source};
const object = {id:'1'.repeat(36),name:'test.pdf',source,note,
  metadata:{size:pdf.length,eTag:hash(pdf,'md5')}};

function listing() {
  return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>imports/' +
    object.id + '/' + hash(pdf) + '.pdf</Key></Contents></ListBucketResult>');
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'notes-'));
  const input = path.join(dir,'inventory.json');
  fs.writeFileSync(input,JSON.stringify({objects:[object]}));
  return {dir,input};
}

test('backup, immutable Filebase transfer, resume, independent verification, read and rollback',async () => {
  const {dir,input} = setup();
  let stored;
  const transport = async req => {
    if (req === source) return new Response(pdf);
    if (req.url.includes('list-type=2')) return listing();
    assert.match(req.headers.get('Authorization'),/^AWS4-HMAC-SHA256/);
    assert.equal(new URL(req.url).host, 's3.filebase.io');
    if (req.method === 'HEAD') return new Response(null,{status:stored ? 200 : 404});
    if (req.method === 'PUT') {
      assert.equal(req.headers.get('if-none-match'),'*');
      if (stored) return new Response(null,{status:412});
      stored = Buffer.from(await req.arrayBuffer());
      return new Response(null);
    }
    return new Response(stored);
  };
  const execute = mode => run(mode,input,dir,transport,env);
  await execute('backup');
  await execute('transfer');
  await execute('transfer');
  const manifest = await execute('verify');
  assert.deepEqual(stored,pdf);
  const current = storage({...env,NOTE_STORAGE:'filebase',FILEBASE_VERIFIED_MANIFEST:manifest});
  const url = new URL(await current.locate(note));
  assert.equal(url.searchParams.get('X-Amz-Expires'),'300');
  assert.ok(url.searchParams.has('X-Amz-Signature'));
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'),'host');
  await assert.rejects(current.locate({...note,fileUrl:source+'changed'}));
  assert.equal(await storage(env).locate(note),source);
  stored[10] ^= 1;
  await assert.rejects(execute('verify'),/checksum/);
  await assert.rejects(execute('transfer'),/checksum/);
});

test('reject quota errors, false PDF responses, partial files and wrong source metadata',async () => {
  const {dir,input} = setup();
  for (const response of [new Response('quota',{status:402}),new Response('quota'),
    new Response(pdf.subarray(0,8)), new Response(Buffer.from('%PDF-1.7\nchanged\n%%EOF'))]) {
    await assert.rejects(run('backup',input,dir,async()=>response,env));
    assert.equal(fs.existsSync(path.join(dir,object.name)),false);
  }
  assert.throws(()=>filebase({}));
  await assert.rejects(filebase(env).signedRead('../invalid'));
});

test('upload verifies its own bytes before returning a new private reference',async () => {
  const {dir,input} = setup();
  let bytes;
  const transport = async req => {
    if (req === source) return new Response(pdf);
    if (req.url.includes('list-type=2')) return listing();
    if (req.method==='HEAD') return new Response(null,{status:404});
    if (req.method==='PUT') bytes = Buffer.from(await req.arrayBuffer());
    return new Response(bytes);
  };
  for (const mode of ['backup','transfer']) await run(mode,input,dir,transport,env);
  const report = await run('verify',input,dir,transport,env);
  const store = storage({...env,NOTE_STORAGE:'filebase',FILEBASE_VERIFIED_MANIFEST:report}, e => filebase(e,transport));
  const fileUrl = await store.upload({buffer:pdf});
  assert.match(fileUrl,/^filebase:\/\/nerdy-test\/uploads\//);
  assert.match(await store.locate({fileUrl}),/X-Amz-Signature/);
  await assert.rejects(store.upload({buffer:Buffer.from('invalid')}));
});

test('refuse uncertain destination state without any writes', async () => {
  for (const status of [403,429,503]) {
    const calls = [];
    const dest = filebase(env, async req => {
      calls.push(req.method);
      return new Response(null, {status});
    });
    await assert.rejects(dest.put('imports/' + object.id, pdf), /HEAD HTTP/);
    assert.deepEqual(calls, ['HEAD']);
  }
});

test('a partial or mismatched bucket listing never approves cutover',async () => {
  const entries = [{objectKey:'imports/expected'}];
  for (const xml of ['<IsTruncated>true</IsTruncated><Key>imports/expected</Key>',
    '<IsTruncated>false</IsTruncated><Key>imports/unexpected</Key>']) {
    await assert.rejects(filebase(env,async () => new Response(xml)).audit(entries), /listing/);
  }
});
