const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Loaders}=require('../src/shared/loaders.cjs');
const {OfflinePacks}=require('../src/shared/offline-pack.cjs');
const {layout,readJSON,resolveVersion}=require('../src/shared/storage.cjs');
const {javaBinary}=require('../src/shared/platform.cjs');

const sha1=value=>crypto.createHash('sha1').update(value).digest('hex');
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});

async function fixture(t){
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'starquill-single-version-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const root=path.join(base,'source');
  const javaHome=path.join(base,'java');
  await fs.mkdir(path.join(javaHome,'bin'),{recursive:true});
  await fs.writeFile(path.join(javaHome,'bin',javaBinary),'fixture-java');
  await fs.writeFile(path.join(javaHome,'release'),'JAVA_VERSION="21"');
  const client=Buffer.from('client-jar');
  const version={id:'1.21.1',mainClass:'net.minecraft.client.main.Main',javaVersion:{majorVersion:21},
    downloads:{client:{url:'https://piston-meta.mojang.com/v1/objects/client.jar',sha1:sha1(client),size:client.length}},libraries:[]};
  const manifest={versions:[{id:'1.21.1',url:'https://piston-meta.mojang.com/v1/packages/1.21.1.json'}]};
  const fabric={id:'fabric',inheritsFrom:'1.21.1',mainClass:'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries:[],arguments:{game:[],jvm:[]}};
  const fetcher=async url=>{
    if(url==='https://piston-meta.mojang.com/v1/packages/1.21.1.json')return json(version);
    if(url.startsWith('https://meta.fabricmc.net/'))return json(fabric);
    if(url==='https://piston-meta.mojang.com/v1/objects/client.jar')return new Response(client);
    throw Error('unexpected request: '+url);
  };
  const runtime={path:path.join(javaHome,'bin',javaBinary),home:javaHome,major:21,bits:64,arch:'amd64',version:'21-fixture'};
  const loaders=new Loaders({root,fetcher,getManifest:async()=>manifest,chooseJava:async()=>runtime});
  return {base,root,javaHome,runtime,loaders};
}

test('a loader install publishes exactly one merged version, without a visible vanilla base',async t=>{
  const f=await fixture(t);
  const id=await f.loaders.install({game:'1.21.1',loader:'fabric',version:'0.16.10'},'Fabric Only');
  const dirs=(await fs.readdir(path.join(f.root,'versions'),{withFileTypes:true})).filter(entry=>entry.isDirectory()).map(entry=>entry.name);
  assert.deepEqual(dirs,['Fabric Only'],'only the requested version exists');
  const raw=await readJSON(layout(f.root,id).json);
  assert.equal(raw.id,id);
  assert.equal(raw.inheritsFrom,undefined,'the vanilla parent is folded into the version');
  assert.equal(raw.mainClass,'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.equal(raw.starQuill.loader,'fabric');
  assert.equal(raw.starQuill.game,'1.21.1');
  assert.equal(await fs.readFile(layout(f.root,id).jar,'utf8'),'client-jar');
  const resolved=await resolveVersion(f.root,id);
  assert.equal(resolved.chain.length,1,'no parent version is required to launch or export');
});

test('an installed single version exports and imports on an offline machine without errors',async t=>{
  const f=await fixture(t);
  const id=await f.loaders.install({game:'1.21.1',loader:'fabric',version:'0.16.10'},'Fabric Portable');
  const zip=path.join(f.base,'portable.zip');
  const service=new OfflinePacks({root:f.root,chooseJava:async()=>f.runtime});
  await service.export(id,zip);

  // Import into a fresh root; OfflinePacks never uses the network, so any hidden
  // dependency on Minecraft metadata or a parent version would fail here.
  const target=path.join(f.base,'target');
  await fs.mkdir(target,{recursive:true});
  await new OfflinePacks({root:target}).import(zip,'Offline Copy');

  const imported=await readJSON(layout(target,'Offline Copy').json);
  assert.equal(imported.inheritsFrom,undefined);
  assert.equal(imported.starQuill.loader,'fabric');
  assert.equal(imported.starQuill.offlinePack,true);
  const versions=(await fs.readdir(path.join(target,'versions'),{withFileTypes:true}))
    .filter(entry=>entry.isDirectory()).map(entry=>entry.name);
  assert.deepEqual(versions,['Offline Copy'],'a single version is published');
  const restored=await resolveVersion(target,'Offline Copy');
  assert.equal(restored.chain.length,1);
  assert.equal(await fs.readFile(layout(target,'Offline Copy').jar,'utf8'),'client-jar');
});
