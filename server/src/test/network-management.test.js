'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync,spawn}=require('node:child_process');
const root=path.join(__dirname,'../..');
const php=process.env.FREEPLAY_PHP||'/opt/homebrew/bin/php';
function run(script,args=[],env={}){return spawnSync(php,['-r',script,...args],{encoding:'utf8',env:{...process.env,...env}});}

test('network inventory sorts rings numerically, fills four devices, uses latest camera IPs and configured overrides',t=>{
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const result=run(`require $argv[1];$db=new PDO('sqlite::memory:');$db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE,PDO::FETCH_ASSOC);$db->exec(file_get_contents($argv[2]));
    $db->exec("INSERT INTO cameras(id,stream_id,ring,camera) VALUES (1,'old',2,1),(2,'current',2,1),(3,'ten',10,3);
      INSERT INTO sessions(id,camera_id,remote_address) VALUES (1,1,'192.168.1.1'),(2,2,'::ffff:192.168.1.2'),(3,3,'192.168.1.3');");
    $devices=fp_network_devices($db,['dataDir'=>sys_get_temp_dir().'/freeplay-network-inventory-'.getmypid(),'networkDevices'=>[['ring'=>2,'device'=>'laptop','address'=>'192.168.1.4'],['ring'=>10,'device'=>'camera 3','address'=>'192.168.1.5']]]);
    $invalid=false;try{fp_network_devices($db,['dataDir'=>sys_get_temp_dir().'/freeplay-network-inventory-'.getmypid(),'networkDevices'=>[['ring'=>1,'device'=>'laptop','address'=>'127.0.0.1; touch /tmp/not-allowed']]]);}catch(RuntimeException $error){$invalid=true;}
    echo json_encode(['devices'=>$devices,'invalid'=>$invalid,'mapped'=>fp_network_address('::ffff:192.168.1.8')]);`,[path.join(root,'public/admin/network/common.php'),path.join(root,'deploy/db/schema.sql')]);
  assert.equal(result.status,0,result.stderr);const data=JSON.parse(result.stdout);assert.equal(data.devices.length,8);
  assert.deepEqual(data.devices.map(row=>[row.ring,row.device]),[2,10].flatMap(ring=>['camera 1','camera 2','camera 3','laptop'].map(device=>[ring,device])));
  assert.equal(data.devices[0].address,'192.168.1.2');assert.equal(data.devices[1].status,'not_configured');assert.equal(data.devices[3].address,'192.168.1.4');assert.equal(data.devices[6].address,'192.168.1.5');assert.equal(data.invalid,true);assert.equal(data.mapped,'192.168.1.8');
});

test('ping output distinguishes numeric latency, bounds, denied permissions and no response',t=>{
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const result=run(`require $argv[1];echo json_encode([
    fp_network_ping_result('64 bytes: icmp_seq=0 ttl=64 time=1.234 ms',0),
    fp_network_ping_result('64 bytes: time<1 ms',0),
    fp_network_ping_result('ping: Operation not permitted',2),
    fp_network_ping_result('100% packet loss',1)]);`,[path.join(root,'public/admin/network/common.php')]);
  assert.equal(result.status,0,result.stderr);const values=JSON.parse(result.stdout);
  assert.equal(values[0].latencyMs,1.234);assert.equal(values[1].lessThan,true);assert.equal(values[2].status,'permission_denied');assert.equal(values[3].status,'unreachable');assert.equal(values[3].latencyMs,null);
});

test('network page owns service status and latency API rejects unrequested probes',async t=>{
  if(spawnSync(php,['-v']).error){t.skip('PHP unavailable');return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'freeplay-network-'));const config=path.join(dir,'config.json');
  fs.writeFileSync(config,JSON.stringify({fpConf:{timezone:'UTC',db:path.join(dir,'missing.sqlite'),managementDb:path.join(dir,'management.sqlite'),port:1,networkDevices:[{ring:3,device:'laptop',address:'127.0.0.1'}]}}));
  const listener=require('node:net').createServer();await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const server=spawn(php,['-S',`127.0.0.1:${port}`,'-t',path.join(root,'public')],{stdio:['ignore','ignore','pipe'],env:{...process.env,FREEPLAY_CONFIG:config,FREEPLAY_DB:path.join(dir,'missing.sqlite'),FREEPLAY_NODE_URL:'http://127.0.0.1:1'}});let logs='';server.stderr.on('data',data=>logs+=data);
  t.after(async()=>{server.kill();if(server.exitCode===null)await new Promise(resolve=>server.once('exit',resolve));fs.rmSync(dir,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${port}`;let page;
  for(let i=0;i<60;i++){try{page=await fetch(base+'/admin/network/index.php');break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}
  assert.ok(page,logs);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Server and Worker Dashboard/);assert.match(html,/Network Management/);assert.match(html,/Latency \(ms\)/);assert.equal((html.match(/data-ring="3"/g)||[]).length,4);
  const dashboard=await (await fetch(base+'/index.php')).text();assert.doesNotMatch(dashboard,/Server and Worker Dashboard/);assert.match(dashboard,/href="\/admin\/network\/index.php"/);
  assert.equal((await fetch(base+'/admin/network/api.php')).status,405);
  assert.equal((await fetch(base+'/admin/network/api.php',{method:'POST'})).status,403);
  const registration=await fetch(base+'/admin/network/register.php',{method:'POST',headers:{'Content-Type':'application/json','X-FreePlay-Network':'1'},body:JSON.stringify({ring:4,address:'192.168.1.99'})});assert.equal(registration.status,200);
  const registry=JSON.parse(fs.readFileSync(path.join(dir,'network-laptops.json'),'utf8'));assert.equal(registry['4'].address,'127.0.0.1');
  const detectedPage=await (await fetch(base+'/admin/network/index.php')).text();assert.equal((detectedPage.match(/data-ring="4"/g)||[]).length,4);
  assert.equal((await fetch(base+'/admin/network/register.php',{method:'POST',headers:{'Content-Type':'application/json','X-FreePlay-Network':'1'},body:JSON.stringify({ring:15})})).status,400);
  const response=await fetch(base+'/admin/network/api.php',{method:'POST',headers:{'X-FreePlay-Network':'1'}});assert.equal(response.status,200);const data=await response.json();assert.equal(data.ok,true);assert.equal(data.devices.length,8);assert.equal(data.devices[3].address,'127.0.0.1');assert.ok(['reachable','permission_denied','probe_unavailable','unreachable'].includes(data.devices[3].status));assert.equal(fs.existsSync(path.join(dir,'missing.sqlite')),false);
  const ping=['/bin/ping','/usr/bin/ping','/sbin/ping','/usr/sbin/ping'].find(file=>fs.existsSync(file));
  if(ping && spawnSync(ping,['-n','-c','1','-W',process.platform==='darwin'?'1000':'1','127.0.0.1']).status===0) {
    assert.equal(data.devices[3].status,'reachable');assert.equal(typeof data.devices[3].latencyMs,'number');assert.ok(data.devices[3].latencyMs>=0);
    assert.equal(data.devices[7].latencyMs,data.devices[3].latencyMs);
  }

});

test('review laptop registration sends the ring and tolerates unavailable network administration',async()=>{
  const source=fs.readFileSync(path.join(root,'public/review/assets/js/laptop-presence.js'),'utf8');
  const {registerReviewLaptop}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const previous=global.fetch;
  try {
    global.fetch=async(url,options)=>{assert.equal(url,'/admin/network/register.php');assert.deepEqual(JSON.parse(options.body),{ring:12});assert.equal(options.headers['X-FreePlay-Network'],'1');return {ok:true};};
    assert.equal(await registerReviewLaptop(12),true);
    global.fetch=async()=>{throw new Error('Unavailable');};assert.equal(await registerReviewLaptop(12),false);
  } finally {global.fetch=previous;}
});
