const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {latestCrash,acknowledgeCrash}=require('../src/shared/crash-reports.cjs');

async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'starquill-crash-ack-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'.starquill','crash-reports');
  await fs.mkdir(dir,{recursive:true});
  const id='2026-12-01T10-00-00Z-abcdef123456';
  await fs.writeFile(path.join(dir,id+'.zip'),'archive');
  const write=createdAt=>fs.writeFile(path.join(dir,'latest.json'),JSON.stringify({id,createdAt,exitCode:1,findings:[{title:'旧崩溃'}]}));
  return {root,dir,id,write};
}

test('a successful launch acknowledges older crash reports but keeps the archive on disk',async t=>{
  const f=await fixture(t);
  await f.write('2026-12-01T10:00:00.000Z');
  assert.equal((await latestCrash(f.root)).id,f.id,'the report is offered before a successful launch');
  await acknowledgeCrash(f.root);
  assert.equal(await latestCrash(f.root),null,'acknowledged reports stop showing');
  assert.equal(await fs.readFile(path.join(f.dir,f.id+'.zip'),'utf8'),'archive','the ZIP is not deleted');
});

test('a crash that happens after the acknowledgement is still reported',async t=>{
  const f=await fixture(t);
  await acknowledgeCrash(f.root);
  await f.write(new Date(Date.now()+3600000).toISOString());
  const report=await latestCrash(f.root);
  assert.equal(report.id,f.id);
  assert.equal(report.findings[0].title,'旧崩溃');
});
