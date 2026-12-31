'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync,spawn}=require('node:child_process');
const http=require('node:http');
const path=require('node:path');
const php=process.env.FREEPLAY_PHP||'/opt/homebrew/bin/php';
const helper=path.resolve(__dirname,'../../public/includes/service-status.php');
function status(config,env={}) {
  const result=spawnSync(php,['-r','require $argv[1]; echo json_encode(fp_pssel_status(json_decode($argv[2], true)));',helper,JSON.stringify(config)],{encoding:'utf8',env:{...process.env,FREEPLAY_NODE_URL:'',FREEPLAY_PSSEL_HOST:'',...env}});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
}
test('PSSEL status distinguishes unavailable configuration and disabled or invalid health settings',()=>{
  assert.equal(status(null).label,'Unknown');assert.equal(status({}).label,'Disabled');
  assert.equal(status({pssel:{enabled:true,healthPort:0}}).label,'Unknown');
  assert.equal(status({pssel:{enabled:true,healthHost:'http://invalid'}}).label,'Unknown');
  assert.equal(status({pssel:{enabled:true,healthPort:1}}).label,'Unavailable');
});
test('dashboard validates PSSEL health identity and reports healthy and degraded UDP-only receivers',async t=>{
  let payload={service:'pssel',ok:true};
  const server=http.createServer((req,res)=>{assert.equal(req.url,'/health');res.writeHead(payload.ok?200:503);res.end(JSON.stringify(payload));});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>{server.closeAllConnections();server.close();});
  async function check(env={}) {
    const config={pssel:{enabled:true,tcp:false,healthHost:'0.0.0.0',healthPort:server.address().port}};
    const child=spawn(php,['-r','require $argv[1]; echo json_encode(fp_pssel_status(json_decode($argv[2], true)));',helper,JSON.stringify(config)],{env:{...process.env,FREEPLAY_PSSEL_HOST:'',FREEPLAY_NODE_URL:'http://127.0.0.1:9000',...env}});
    let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
    await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(errors)));});return JSON.parse(output);
  }
  assert.equal((await check()).label,'Running');
  assert.equal((await check({FREEPLAY_PSSEL_HOST:'127.0.0.1'})).label,'Running');
  payload={service:'pssel',ok:false,reasons:['delivery_retrying','records_quarantined']};
  const degraded=await check();assert.equal(degraded.label,'Running — degraded');assert.match(degraded.message,/retrying/);assert.match(degraded.message,/quarantined/);
  payload={service:'other',ok:true};assert.equal((await check()).label,'Unknown');
});
