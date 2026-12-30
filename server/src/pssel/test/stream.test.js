'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),http=require('node:http'),{once}=require('node:events');
const {PsselService}=require('../../pssel-service');
const {readTicket,TICKET_CONTEXT}=require('../../pssel-stream');
const {envelope}=require('../model');
const secret='test-sse-secret',origin='http://localhost:3137';
const bindings=[{sourceId:'pss-1',address:'127.0.0.1',ring:1,mappingVersion:'1'},{sourceId:'pss-2',address:'127.0.0.2',ring:2,mappingVersion:'1'}];
function ticket(ring=1,overrides={}) {const body=Buffer.from(JSON.stringify({v:1,ring,origin,exp:Math.floor(Date.now()/1000)+300,...overrides})).toString('base64url');return `${body}.${crypto.createHmac('sha256',secret).update(TICKET_CONTEXT+body).digest('base64url')}`;}
function event(sequence,ring=1) {return envelope({captureId:`sse-${ring}`,connectionId:'connection',address:bindings[ring-1].address,port:1,transport:'tcp',profile:'tcp_text',binding:bindings[ring-1]},
  {sequence,receivedAtEpochUs:String(BigInt(Date.now())*1000n),envelope:{}},{type:'hit.observed',data:{side:'hong',hitLevel:31,units:null},context:{matchNumber:`${ring}01`,round:1,matchEpisodeId:'load-1',sourceMatchId:'guid',observationMode:'live'}},0);}
async function setup(t,stream={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'freeplay-sse-'));const dbPath=path.join(dir,'freeplay.sqlite');
  const service=new PsselService({dbPath,config:{enabled:true,token:secret,bindings,stream}});await service.ready;
  const server=http.createServer((req,res)=>void service.handle(req,res));server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{service.stopStreams();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await service.close();await fs.rm(dir,{recursive:true,force:true});});
  return {service,dbPath,url:`http://127.0.0.1:${server.address().port}/api/ivr/v1/pssel`};
}
async function post(url,e) {return fetch(`${url}/events`,{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json'},body:JSON.stringify(e)});}
async function open(t,url,{ring=1,after=null,grant=ticket(ring)}={}) {
  const controller=new AbortController();t.after(()=>controller.abort());
  const response=await fetch(`${url}/stream?ring=${ring}&ticket=${encodeURIComponent(grant)}${after?`&after=${encodeURIComponent(after)}`:''}`,{headers:{Origin:origin},signal:controller.signal});
  assert.equal(response.status,200);const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
  return {response,controller,async next(type){
    const timeout=setTimeout(()=>controller.abort(),3000);
    try {
      while(true){
        let split;
        while((split=buffer.indexOf('\n\n'))!==-1){const frame=buffer.slice(0,split);buffer=buffer.slice(split+2);const data=frame.split('\n').find(l=>l.startsWith('data: '));if(!data)continue;const message=JSON.parse(data.slice(6));const id=frame.split('\n').find(l=>l.startsWith('id: '))?.slice(4);if(!type||message.type===type)return {...message,liveCursor:id};}
        const result=await reader.read();if(result.done)throw new Error('Stream ended before expected message');buffer+=decoder.decode(result.value,{stream:true});
      }
    }finally{clearTimeout(timeout);}
  }};
}
test('browser stream tickets are signed, ring/origin scoped and expiring',()=>{
  assert.equal(readTicket(ticket(),secret,1,origin).ring,1);
  for(const [value,ring,requestOrigin] of [[ticket()+'x',1,origin],[ticket(),2,origin],[ticket(),1,'http://other'],[ticket(1,{exp:1}),1,origin],[ticket(1,{exp:Math.floor(Date.now()/1000)+3600}),1,origin]])assert.throws(()=>readTicket(value,secret,ring,requestOrigin));
});
test('real SSE delivers live events and durable confirmations once, scoped by ring',async t=>{
  const {url}=await setup(t);const stream=await open(t,url);await stream.next('stream-ready');
  const e=event(1);assert.equal((await post(url,e)).status,201);
  const live=await stream.next('pssel-event');assert.equal(live.event.eventId,e.eventId);assert.equal(live.persisted,false);assert.ok(live.liveCursor);
  const persisted=await stream.next('pssel-persisted');assert.equal(persisted.eventId,e.eventId);assert.equal(persisted.cursor,'1');
  assert.equal((await post(url,e)).status,200);await post(url,event(1,2));await post(url,event(2));
  const next=await stream.next('pssel-event');assert.equal(next.event.eventId,'sse-1:2:0');assert.equal(next.ring,1);
  assert.equal(stream.response.headers.get('access-control-allow-origin'),origin);
});
test('reconnection replays retained messages with recovery flag and opaque live cursor',async t=>{
  const {url}=await setup(t);const first=await open(t,url);await first.next('stream-ready');await post(url,event(1));
  await first.next('pssel-event');const persisted=await first.next('pssel-persisted');first.controller.abort();
  await post(url,event(2));const second=await open(t,url,{after:persisted.liveCursor});
  const recovered=await second.next('pssel-event');assert.equal(recovered.event.eventId,'sse-1:2:0');assert.equal(recovered.recovered,true);await second.next('stream-ready');
});
test('stale or previous-process cursors explicitly request history resynchronization',async t=>{
  const {url}=await setup(t,{retention:2});const first=await open(t,url);const start=await first.next('stream-ready');first.controller.abort();
  await post(url,event(1));await post(url,event(2));
  const second=await open(t,url,{after:start.liveCursor});assert.equal((await second.next()).type,'pssel-resync-required');await second.next('stream-ready');
  const third=await open(t,url,{after:'previous-boot:42'});assert.equal((await third.next()).type,'pssel-resync-required');
});
test('stream route rejects adapter bearer tokens, wrong ring grants and wrong origins',async t=>{
  const {url}=await setup(t);
  assert.equal((await fetch(`${url}/stream?ring=1`,{headers:{Authorization:`Bearer ${secret}`}})).status,401);
  assert.equal((await fetch(`${url}/stream?ring=2&ticket=${ticket(1)}`)).status,401);
  assert.equal((await fetch(`${url}/stream?ring=1&ticket=${ticket()}`,{headers:{Origin:'http://evil'}})).status,401);
});
test('live delivery precedes a contended SQLite commit, with separate durable acknowledgement',async t=>{
  const {DatabaseSync}=require('node:sqlite');const {url,dbPath}=await setup(t);const stream=await open(t,url);await stream.next('stream-ready');
  const lock=new DatabaseSync(dbPath);lock.exec('BEGIN IMMEDIATE');let acknowledged=false;
  try {
    const posted=post(url,event(1)).then(r=>{acknowledged=true;return r;});
    await stream.next('pssel-event');assert.equal(acknowledged,false);
    lock.exec('ROLLBACK');assert.equal((await posted).status,201);await stream.next('pssel-persisted');
  }finally{try{lock.exec('ROLLBACK');}catch{}lock.close();}
});
test('camera notifications share the ring stream, and stream capacity is bounded',async t=>{
  const {url,service}=await setup(t,{maxClients:1});const stream=await open(t,url);await stream.next('stream-ready');
  service.publishNotification({type:'camera-start-recording',ring:1,camera:2});assert.equal((await stream.next('camera-start-recording')).camera,2);
  assert.equal((await fetch(`${url}/stream?ring=1&ticket=${ticket()}`)).status,503);
});

test('slow stream consumers are disconnected at the bounded write buffer',()=>{
  const {EventEmitter}=require('node:events'),{ReviewEventHub}=require('../../pssel-stream');
  class SlowResponse extends EventEmitter {
    constructor(){super();this.writableLength=0;this.destroyed=false;this.writableEnded=false;}
    writeHead(){}flushHeaders(){}write(frame){this.writableLength+=Buffer.byteLength(frame);return false;}
    destroy(){this.destroyed=true;this.emit('close');}end(){this.writableEnded=true;this.emit('close');}
  }
  const hub=new ReviewEventHub({maxBufferedBytes:1024,retention:2}),res=new SlowResponse();
  try {
    hub.open({socket:{setNoDelay(){}}},res,{ring:1,claims:{origin,exp:Math.floor(Date.now()/1000)+300}});
    for(let i=0;i<100;i++)hub.publish(1,{type:'test',payload:'x'.repeat(200)});
    assert.equal(res.destroyed,true);assert.equal(hub.clients.size,0);assert.equal(hub.records.length,2);
  }finally{hub.close();}
});
test('PHP issues stream tickets that Node validates without disclosing the adapter token',async t=>{
  const {execFileSync}=require('node:child_process');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pssel-ticket-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const configFile=path.join(dir,'config.json');await fs.writeFile(configFile,JSON.stringify({fpConf:{timezone:'UTC',dataDir:dir,pssel:{enabled:true,token:secret}}}));
  const api=path.resolve(__dirname,'../../../public/review/api/pssel-stream.php');
  const php=process.env.FREEPLAY_PHP||'/opt/homebrew/bin/php';
  const output=execFileSync(php,['-d',`session.save_path=${dir}`,'-r','$_SERVER["REQUEST_METHOD"]="GET"; $_SERVER["HTTP_HOST"]="localhost:3137"; require $argv[1];',api],{encoding:'utf8',env:{...process.env,FREEPLAY_CONFIG:configFile}});
  const grant=JSON.parse(output);assert.equal(grant.ok,true);assert.equal(readTicket(grant.data.ticket,secret,1,origin).ring,1);assert.ok(!output.includes(secret));
});
