'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {existsSync}=require('node:fs');
const {simulationConfig,sourceForRing}=require('../simulation/config');
const {SimulationCatalog}=require('../simulation/catalog');
const {SimulationService}=require('../simulation/service');
const metadata={streams:[{codec_name:'h264',width:320,height:240,avg_frame_rate:'30/1'}],format:{duration:'0.5',format_name:'mov,mp4'}};
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'simulation-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('missing/null camera selection preserves live mode; scalar and arrays select by actual ring number',()=>{
  for(const simulate of [undefined,null,{}, {cameras:null}])assert.equal(simulationConfig({simulate}).active,false);
  const scalar=simulationConfig({simulate:{cameras:'another-match'}});assert.equal(sourceForRing(scalar,14),'another-match');
  const settings=simulationConfig({simulate:{cameras:['a','b','c']}});
  assert.deepEqual([1,2,3,4,5,6,8,12].map(ring=>sourceForRing(settings,ring)),['a','b','c','a','b','c','b','c']);
  assert.throws(()=>sourceForRing(settings,0),/positive/);
});
test('invalid selections never fall back to live, including every invalid array member',()=>{
  for(const cameras of ['',[],false,42,{},['ok','../bad'],['/abs'],['bad\\name'],['.'],['..'],['x\0y'],[' x'],['x',null]]){
    const result=simulationConfig({simulate:{cameras}});assert.equal(result.active,true);assert.ok(result.errors.length,JSON.stringify(cameras));
  }
  for(const simulate of [false,[],12,'bad'])assert.ok(simulationConfig({simulate}).errors.length);
  assert.ok(simulationConfig({simulate:{cameras:'a'},simulatedMediaRoot:42}).errors.length);
});
test('configured root resolves relative to config location and catalog remains cached/read-only',async t=>{
  const root=await fixture(t);await fs.mkdir(path.join(root,'match','round','camera'),{recursive:true});
  const file=path.join(root,'match','round','camera','00-00-00.mp4');await fs.writeFile(file,'original bytes');
  assert.equal(simulationConfig({simulate:{cameras:'match'},simulatedMediaRoot:'media'},root).root,path.join(root,'media'));
  let probes=0;const catalog=new SimulationCatalog({root,probeImpl:async()=>{probes++;return metadata;}});
  assert.deepEqual(await catalog.discover(),['match']);
  const [a,b]=await Promise.all([catalog.inspect('match'),catalog.inspect('match')]);assert.equal(probes,1);assert.equal(a,b);
  assert.equal(a.files[0].duration,0.5);assert.equal(a.files[0].path,path.join('round','camera','00-00-00.mp4'));
  assert.equal(a.layoutVerified,false);assert.equal(a.playbackReady,false);assert.equal(a.files[0].decodabilityVerified,false);
  assert.equal(await fs.readFile(file,'utf8'),'original bytes');
});
test('catalog reports missing, empty, malformed, traversal, symlink and bounds failures',async t=>{
  const root=await fixture(t),outside=await fixture(t);await fs.mkdir(path.join(root,'empty'));await fs.mkdir(path.join(root,'bad'));
  await fs.writeFile(path.join(root,'bad','bad.mp4'),'not video');
  const catalog=new SimulationCatalog({root,probeImpl:async()=>{throw new Error('malformed video');}});
  assert.match((await catalog.inspect('missing')).errors[0].message,/Cannot inspect/);
  assert.match((await catalog.inspect('empty')).errors[0].message,/No supported/);
  assert.match((await catalog.inspect('bad')).errors[0].message,/malformed/);
  await assert.rejects(catalog.inspect('../escape'),/Invalid/);
  await fs.symlink(outside,path.join(root,'escape'));assert.match((await catalog.inspect('escape')).errors[0].message,/escapes/);
  await fs.symlink(path.join(root,'bad','bad.mp4'),path.join(root,'empty','link.mp4'));
  assert.match((await new SimulationCatalog({root}).inspect('empty')).errors[0].message,/Symbolic links/);
  assert.match((await new SimulationCatalog({root,maxEntries:0}).inspect('bad')).errors[0].message,/limit/);
});
test('preflight inspects every configured valid source, including unassigned and alongside invalid values',async t=>{
  const root=await fixture(t);await fs.mkdir(path.join(root,'present'));await fs.writeFile(path.join(root,'present','video.mp4'),'x');
  const service=new SimulationService({config:{simulate:{cameras:['present','missing','../bad']},simulatedMediaRoot:root},catalog:new SimulationCatalog({root,probeImpl:async()=>metadata})});
  await service.ready;const status=await service.status(1);assert.equal(status.catalog.length,2);assert.equal(status.configurationErrors.length,1);
  assert.equal(status.source,'present');assert.equal(status.writesBlocked,true);assert.equal(status.playbackReady,false);
  assert.match(status.catalog.find(source=>source.source==='missing').errors[0].message,/Cannot inspect/);
});
test('rejection diagnostics are rate-limited per ring and do not create storage',async()=>{
  let now=100000;const service=new SimulationService({config:{simulate:{cameras:'missing'}},now:()=>now,catalog:{inspect:async source=>({source,errors:[]})}});
  await service.ready;service.reject(1,1);service.reject(1,2);service.reject(2,1);assert.equal(service.sequence,2);
  now+=10000;service.reject(1,3);assert.equal(service.sequence,3);assert.equal(service.rejections.size,2);
  assert.equal(service.rejections.get(1).notification.camera,3);service.close();
});
test('FFprobe inventory reads a generated silent fixture without assuming curated layout',async t=>{
  const root=await fixture(t),dir=path.join(root,'fixture');await fs.mkdir(dir);
  const ffmpeg=process.env.SIMULATION_FFMPEG||(existsSync('/opt/homebrew/bin/ffmpeg')?'/opt/homebrew/bin/ffmpeg':'ffmpeg'),ffprobe=process.env.SIMULATION_FFPROBE||(existsSync('/opt/homebrew/bin/ffprobe')?'/opt/homebrew/bin/ffprobe':'ffprobe');
  const generated=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=10','-t','0.3','-an','-c:v','libx264',path.join(dir,'silent.mp4')],{encoding:'utf8'});
  if(generated.error?.code==='ENOENT'){t.skip('FFmpeg unavailable');return;}assert.equal(generated.status,0,generated.stderr);
  const result=await new SimulationCatalog({root,probe:ffprobe}).inspect('fixture');assert.equal(result.files.length,1,JSON.stringify(result.errors));assert.equal(result.files[0].codec,'h264');assert.ok(result.files[0].duration>0);
});
test('PHP simulation gate blocks database initialization before opening a database and renders page indicator',async t=>{
  const root=await fixture(t),config=path.join(root,'config.json'),db=path.join(root,'never-created.sqlite');
  await fs.writeFile(config,JSON.stringify({fpConf:{simulate:{cameras:'missing'}}}));
  const php=process.env.FREEPLAY_PHP||(existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php');
  const result=spawnSync(php,['-r',`require $argv[1];try{ivr_db();}catch(Throwable $error){echo $error->getMessage();}`,path.resolve(__dirname,'../../public/review/includes/api-common.php')],{encoding:'utf8',env:{...process.env,FREEPLAY_CONFIG:config,FREEPLAY_DB:db}});
  assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/blocked/);await assert.rejects(fs.stat(db),{code:'ENOENT'});
  const page=spawnSync(php,[path.resolve(__dirname,'../../public/review/index.php')],{encoding:'utf8',env:{...process.env,FREEPLAY_CONFIG:config,FREEPLAY_DB:db}});
  assert.equal(page.status,0,page.stderr);assert.match(page.stdout,/Simulated cameras — preparation only/);assert.match(page.stdout,/"simulationSelected":true/);
});
