'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,spawnSync}=require('node:child_process');
const ffprobe=process.env.SIMULATION_FFPROBE||(fs.existsSync('/opt/homebrew/bin/ffprobe')?'/opt/homebrew/bin/ffprobe':'ffprobe');
const root=path.resolve(__dirname,'..'),publicRoot=path.resolve(root,'../..'),php=process.env.FREEPLAY_PHP||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php'),ffmpeg=process.env.SIMULATION_FFMPEG||(fs.existsSync('/opt/homebrew/bin/ffmpeg')?'/opt/homebrew/bin/ffmpeg':'ffmpeg');
async function fixture(t,protectedAdmin=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'simulation-api-')),media=path.join(dir,'simulated');fs.mkdirSync(media);const match=path.join(media,'fixture');fs.mkdirSync(match);for(const camera of [1,2])fs.mkdirSync(path.join(match,'cam'+camera));
 fs.writeFileSync(path.join(match,'match.json'),JSON.stringify({extension:{empty:{},keep:42},curation:{tournament:'Fixture',events:[{timestamp:'0:00.3',round:1,event:'head kick',contestant:'hong'}]}}));
 const output=path.join(match,'cam1','00-00-00.mp4');const generated=spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=10','-t','1','-an','-c:v','libx264','-g','10','-output_ts_offset','30000','-movflags','frag_keyframe+empty_moov+default_base_moof',output],{encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);fs.copyFileSync(output,path.join(match,'cam2','00-00-01.mp4'));
 let adminPass='';if(protectedAdmin){const hash=spawnSync(php,['-r',`echo password_hash('test-password', PASSWORD_DEFAULT);`],{encoding:'utf8'});assert.equal(hash.status,0,hash.stderr);adminPass=hash.stdout;}
 const config=path.join(dir,'config.json');fs.writeFileSync(config,JSON.stringify({fpConf:{dataDir:dir,db:path.join(dir,'never.sqlite'),simulatedMediaRoot:media,simulatedFfprobe:ffprobe,simulatedFfmpeg:ffmpeg,adminPass}}));
 const listener=net.createServer();await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const server=spawn(php,['-d','session.save_path='+dir,'-S',`127.0.0.1:${port}`,'-t',publicRoot],{env:{...process.env,FREEPLAY_CONFIG:config},stdio:['ignore','ignore','pipe']});let logs='';server.stderr.on('data',chunk=>logs+=chunk);
 t.after(async()=>{server.kill();if(server.exitCode===null)await new Promise(resolve=>server.once('exit',resolve));fs.rmSync(dir,{recursive:true,force:true});});
 const base=`http://127.0.0.1:${port}/admin/simulation`;let page;
 for(let i=0;i<80;i++){try{page=await fetch(base+'/index.php');break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}assert.ok(page,logs);
 const cookie=page.headers.get('set-cookie')?.split(';')[0]||'',html=await page.text();
 return {dir,match,base,cookie,html,logs:()=>logs};
}
function token(html){const match=html.match(/id="simulationDashboard"[^>]*>(.*?)<\/script>/s);return match?JSON.parse(match[1]).csrf:html.match(/name="csrf" value="([^"]+)"/)?.[1];}
test('dashboard, annotation CRUD, revisions, protected media ranges and confirmed deletion work without database writes',async t=>{
 const f=await fixture(t),csrf=token(f.html),headers={'Content-Type':'application/json','Cookie':f.cookie,'X-CSRF-Token':csrf};
 assert.match(f.html,/fixture/);assert.match(f.html,/Fixture/);assert.match(f.html,/Camera 3: unavailable/);
 const load=await fetch(f.base+'/api.php?match=fixture',{headers:{Cookie:f.cookie}});assert.equal(load.status,200,f.logs());let model=(await load.json()).data;assert.equal(model.catalog.cameras[0].segments[0].duration,1);assert.equal(model.catalog.duration,2);assert.match(model.catalog.warnings.join(' '),/Camera 3/);
 const before=fs.readFileSync(path.join(f.match,'cam1','00-00-00.mp4'));
 async function post(body,extras={}){const response=await fetch(f.base+'/api.php',{method:'POST',headers:{...headers,...extras},body:JSON.stringify({match:'fixture',revision:model.revision,...body})});return {status:response.status,payload:await response.json()};}
 assert.equal((await post({action:'save-description',description:'No'},{'X-CSRF-Token':'wrong'})).status,403);
 let result=await post({action:'save-description',description:'A useful description'});assert.equal(result.status,200,JSON.stringify(result.payload));const stale=model.revision;Object.assign(model,result.payload.data);
 assert.equal((await post({action:'save-description',revision:stale,description:'Stale'})).status,409);
 const annotation={type:'hit.observed',round:1,offset_ms:600,data:{side:'chung',hitLevel:99},notes:'Sensor hit'};
 result=await post({action:'save-annotation',id:null,annotation});assert.equal(result.status,200,JSON.stringify(result.payload));Object.assign(model,result.payload.data);const id=model.selected;assert.equal(model.annotations.length,2);
 const withClock=JSON.parse(fs.readFileSync(path.join(f.match,'match.json')));const older=withClock.curation.events.find(event=>event.id===id);older.data.clock='1:23';older.data.extension='preserved';fs.writeFileSync(path.join(f.match,'match.json'),JSON.stringify(withClock));
 model=(await (await fetch(f.base+'/api.php?match=fixture',{headers:{Cookie:f.cookie}})).json()).data;
 assert.ok(Object.values(model.schema).every(event=>event.fields.every(field=>field.key!=='clock')));
 result=await post({action:'save-annotation',id,annotation});assert.equal(result.status,200);Object.assign(model,result.payload.data);const updated=model.annotations.find(event=>event.id===id);assert.equal(updated.data.clock,undefined);assert.equal(updated.data.extension,'preserved');

 result=await post({action:'save-annotation',id:model.annotations.find(item=>item.type==='points.awarded').id,annotation:{type:'points.awarded',round:1,offset_ms:400,data:{side:'hong',points:3},notes:'Edited legacy'}});assert.equal(result.status,200);Object.assign(model,result.payload.data);assert.ok(model.annotations.find(item=>item.type==='points.awarded').legacy);
 const raw=JSON.parse(fs.readFileSync(path.join(f.match,'match.json')));assert.deepEqual(raw.extension,{empty:{},keep:42});assert.equal(raw.curation.description,'A useful description');
 const video=await fetch(f.base+'/media.php?match=fixture&camera=1&segment=00-00-00.mp4',{headers:{Cookie:f.cookie,Range:'bytes=0-31'}});assert.equal(video.status,206,f.logs());const bytes=Buffer.from(await video.arrayBuffer());assert.equal(bytes.length,32);assert.equal(bytes.toString('ascii',4,8),'ftyp');assert.equal((await fetch(f.base+'/media.php?match=fixture&camera=1&segment=../outside',{headers:{Cookie:f.cookie}})).status,404);
 const full=await fetch(f.base+'/media.php?match=fixture&camera=1&segment=00-00-00.mp4',{headers:{Cookie:f.cookie}});const remuxed=path.join(f.dir,'remuxed.mp4');fs.writeFileSync(remuxed,Buffer.from(await full.arrayBuffer()));const probe=spawnSync(ffprobe,['-v','error','-select_streams','v:0','-show_entries','packet=pts_time','-of','csv=p=0',remuxed],{encoding:'utf8'});assert.equal(probe.status,0,probe.stderr);assert.ok(Number(probe.stdout.trim().split('\n')[0])<1,probe.stdout);
 assert.deepEqual(fs.readFileSync(path.join(f.match,'cam1','00-00-00.mp4')),before);
 result=await post({action:'delete-annotation',id});assert.equal(result.status,200);Object.assign(model,result.payload.data);assert.equal(model.annotations.length,1);
 assert.equal((await post({action:'delete-match',confirm:'wrong'})).status,400);assert.ok(fs.existsSync(f.match));
 assert.equal((await post({action:'delete-match',confirm:'fixture'})).status,200);assert.equal(fs.existsSync(f.match),false);assert.equal(fs.existsSync(path.join(f.dir,'never.sqlite')),false);
});
test('configured administrator password protects listing, annotations and media',async t=>{
 const f=await fixture(t,true);assert.match(f.html,/administrator password/);assert.doesNotMatch(f.html,/Camera 3/);
 assert.equal((await fetch(f.base+'/api.php?match=fixture',{headers:{Cookie:f.cookie}})).status,401);assert.equal((await fetch(f.base+'/media.php?match=fixture&camera=1&segment=00-00-00.mp4',{headers:{Cookie:f.cookie}})).status,401);
 const response=await fetch(f.base+'/index.php',{method:'POST',headers:{Cookie:f.cookie,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({action:'login',csrf:token(f.html),password:'test-password'}),redirect:'manual'});assert.equal(response.status,303);const cookie=response.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(f.base+'/api.php?match=fixture',{headers:{Cookie:cookie}})).status,200);
});
