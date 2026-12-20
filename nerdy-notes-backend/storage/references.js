// External mapping only. This module has no credentials and never writes MongoDB.
const fs=require('node:fs');
function plan(manifest,notes){
  const linked=manifest.objects.filter(o=>o.note);
  if(manifest.destination?.verified!==true||manifest.objects.length!==21||linked.length!==18||
    notes.length!==linked.length||new Set(linked.map(o=>o.note._id)).size!==18)
    throw Error('Inventory drift: reconcile new or missing records');
  return linked.map(o=>{
    const note=notes.find(n=>String(n._id)===o.note._id);
    if(!note||note.fileUrl!==o.source||note.subject!==o.note.subject||
       note.isPremium!==o.note.isPremium||o.destination.sha256!==o.sha256||
       o.destination.bytes!==o.metadata.size)throw Error('Source mapping drift');
    return {id:o.note._id,subject:note.subject,old:note.fileUrl,next:o.localPath,parts:o.destination.keys,sha256:o.sha256};
  }).sort((a,b)=>a.id.localeCompare(b.id));
}
function apply(db,rows,rollback=false,dryRun=true){
  const changes=[];
  db.exec('BEGIN IMMEDIATE');
  try{
    for(const row of rows){
      const existing=db.prepare('SELECT body FROM pdf_map WHERE id=?').get(row.id);
      const data=JSON.stringify(row);
      if(existing&&existing.body!==data)throw Error('Conflicting mapping');
      if(rollback?!existing:existing)continue;
      changes.push(row.id);
      if(!dryRun){
        if(rollback)db.prepare('DELETE FROM pdf_map WHERE id=? AND body=?').run(row.id,data);
        else db.prepare('INSERT INTO pdf_map VALUES (?,?)').run(row.id,data);
      }
    }
    db.exec(dryRun?'ROLLBACK':'COMMIT');
    return changes.length;
  }catch(e){db.exec('ROLLBACK');throw e}
}
if(require.main===module){
  const [manifest,exportPath,mode='--dry-run',path]=process.argv.slice(2);
  const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
  const docs=read(exportPath);
  const rows=plan(read(manifest),docs.map(x=>({...x,_id:x._id?.$oid||x._id})));
  if(!['--dry-run','--apply','--rollback','--rollback-dry-run'].includes(mode))throw Error('Invalid mode');
  if(mode!=='--dry-run'&&(!path||!path.endsWith('.sqlite')))throw Error('Specify a private SQLite sidecar file');
  const db=new (require('node:sqlite').DatabaseSync)(path||':memory:');
  db.exec('CREATE TABLE IF NOT EXISTS pdf_map(id TEXT PRIMARY KEY,body TEXT NOT NULL)');
  console.log({mode,changes:apply(db,rows,mode.startsWith('--rollback'),mode.endsWith('dry-run')),mongoWrites:0});
  db.close();
}
module.exports={plan,apply};
