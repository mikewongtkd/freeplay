'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
let DatabaseSync;try{({DatabaseSync}=require('node:sqlite'));}catch{/* Test-only adapter requires Node with node:sqlite. */}
const WebSocket=require('ws');
const source=path.resolve(__dirname,'..');
async function fixture(t,simulate) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'simulation-ingestion-')),src=path.join(root,'src');await fs.mkdir(src);await fs.mkdir(path.join(root,'data'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.copyFile(path.join(source,'freeplay.js'),path.join(src,'freeplay.js'));
  for(const name of ['timezone.js','protocol.js','gop.js','recorder.js','replay-service.js','match-schema.js','test','simulation','node_modules','config-default.json'])await fs.symlink(path.join(source,name),path.join(src,name));
  // Test-only compatibility adapter: repository native addon is Linux-built on this Mac.
  // Production still uses better-sqlite3 unchanged.
  const preload=path.join(root,'sqlite-preload.cjs');
  await fs.writeFile(preload,`
    const Module=require('node:module'),{DatabaseSync}=require('node:sqlite');const load=Module._load;
    class Database {
      constructor(file){this.db=new DatabaseSync(file);}
      exec(sql){this.db.exec(sql);return this;}
      prepare(sql){return this.db.prepare(sql);}
      pragma(sql,options={}){const rows=this.db.prepare('PRAGMA '+sql).all();return options.simple?Object.values(rows[0]||{})[0]:rows;}
      close(){this.db.close();}
    }
    Module._load=function(name,...args){return name==='better-sqlite3'?Database:load.call(this,name,...args);};
  `);
  const config={root,dataDir:path.join(root,'data'),db:path.join(root,'data','freeplay.sqlite'),schemaDir:path.resolve(source,'../deploy/db'),videoDir:path.join(root,'data','video'),port:0,timezone:'UTC',simulate};
  await fs.writeFile(path.join(src,'config.json'),JSON.stringify({fpConf:config}));
  let logs='';
  await fs.writeFile(path.join(src,'launch.cjs'),`const app=require('./freeplay');app.server.on('listening',()=>console.log('TEST_PORT='+app.server.address().port));`);
  const server=spawn(process.execPath,['--require',preload,path.join(src,'launch.cjs')],{stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_OPTIONS:''}});
  t.after(async()=>{if(server.exitCode===null){server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));}});
  const port=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Server startup timeout: '+logs)),5000);
    server.stderr.on('data',chunk=>logs+=chunk);server.on('error',reject);server.on('exit',code=>{clearTimeout(timeout);reject(new Error('Server exited '+code+': '+logs));});
    server.stdout.on('data',chunk=>{const match=String(chunk).match(/TEST_PORT=(\d+)/);if(match){clearTimeout(timeout);resolve(Number(match[1]));}});
  });
  return {url:`http://127.0.0.1:${port}`,db:config.db,root};
}
const hello={type:'hello',protocol:'freeplay-ingest',version:1,streamId:'ring1_cam1',ring:1,camera:1,codec:'h264',width:640,height:480,fps:30,bitrate:1000000,keyframeInterval:1};
function connect(url){return new Promise((resolve,reject)=>{const ws=new WebSocket(url.replace('http:','ws:'));ws.on('error',reject);ws.on('open',()=>ws.send(JSON.stringify(hello)));ws.on('message',bytes=>{const reply=JSON.parse(bytes);if(reply.type==='hello_ack'){ws.close();resolve(reply);}});});}
test('selected simulation rejects tablet before registration and blocks live replay without touching curated media',{skip:!DatabaseSync&&'Test-only SQLite adapter requires Node 22.13+'},async t=>{
  const fixtureData=await fixture(t,{cameras:['missing','../invalid']});
  const response=await connect(fixtureData.url);assert.equal(response.accepted,false);assert.equal(response.reason,'simulated_camera_mode');
  const db=new DatabaseSync(fixtureData.db);t.after(()=>db.close());
  for(const table of ['cameras','sessions','codec_configurations','files','gop_index','statistics'])assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,0);
  assert.equal((await fetch(fixtureData.url+'/api/ivr/v1/replay?ring=1')).status,503);
  assert.equal((await fetch(fixtureData.url+'/api/ivr/v1/media/some-old-token')).status,503);
  assert.equal((await fetch(fixtureData.url+'/api/tests')).status,503);
  const report=await (await fetch(fixtureData.url+'/api/ivr/v1/simulation?ring=5')).json();assert.equal(report.data.active,true);assert.ok(report.data.configurationErrors.length);assert.equal(report.data.source,'missing');
  const notification=await fetch(fixtureData.url+'/api/ivr/v1/simulation/events?ring=1');const reader=notification.body.getReader();const first=await reader.read();assert.match(Buffer.from(first.value).toString(),/simulation-camera-rejected/);await reader.cancel();
  assert.deepEqual(await fs.readdir(path.join(fixtureData.root,'data','video')),[]);
});
test('absent simulation retains real hello registration and live replay responses',{skip:!DatabaseSync&&'Test-only SQLite adapter requires Node 22.13+'},async t=>{
  const fixtureData=await fixture(t,undefined);assert.equal((await connect(fixtureData.url)).accepted,true);
  const db=new DatabaseSync(fixtureData.db);t.after(()=>db.close());assert.equal(db.prepare('SELECT count(*) AS n FROM cameras').get().n,1);assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n,1);
  const report=await (await fetch(fixtureData.url+'/api/ivr/v1/simulation?ring=1')).json();assert.equal(report.data.active,false);
  const replay=await fetch(fixtureData.url+'/api/ivr/v1/replay?ring=1&camera=1&timeEpochUs=1000000');assert.equal(replay.status,200);
});
