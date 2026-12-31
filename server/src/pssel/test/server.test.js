'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const dgram=require('node:dgram');
const http=require('node:http');
const {once}=require('node:events');
const {PsselServer}=require('../server');
const {PsselService}=require('../service');
const {Outbox}=require('../outbox');
const {envelope}=require('../model');
const bindings=[{sourceId:'pss-1',address:'127.0.0.1',ring:1,mappingVersion:'1'}];
async function temp(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pssel-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}
async function intake(t,dir,config={}) {
  const service=new PsselService({dbPath:path.join(dir,'freeplay.sqlite'),config:{enabled:true,token:'test-token',bindings,...config}});
  t.after(()=>service.close());
  await service.ready;const server=http.createServer((req,res)=>{void service.handle(req,res);});server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await service.close();});
  return {service,url:`http://127.0.0.1:${server.address().port}/api/ivr/v1/pssel`};
}
function event(id='capture:1:0') {
  const e=envelope({captureId:'capture',connectionId:'connection',address:'127.0.0.1',port:1,profile:'tcp_text',transport:'tcp',binding:bindings[0]},
    {sequence:1,receivedAtEpochUs:'1000000',envelope:{}},{type:'hit.observed',data:{side:'hong',hitLevel:31,units:null},context:{matchNumber:'101',sourceMatchId:'guid',matchEpisodeId:'load-1',round:1}},0);
  e.eventId=id;return e;
}
const post=(url,body,token='test-token')=>fetch(`${url}/events`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});
async function eventually(check,timeout=5000) {const start=Date.now();while(!await check()){if(Date.now()-start>timeout)throw new Error('Timed out');await new Promise(resolve=>setTimeout(resolve,10));}}
async function receiver(t,dir,url,options={}) {
  const server=new PsselServer({host:'127.0.0.1',port:0,healthPort:0,bindings,token:'test-token',endpoint:`${url}/events`,outboxPath:path.join(dir,'outbox'),...options});
  const errors=[];server.on('diagnostic',e=>errors.push(e));await server.start();t.after(()=>server.close());return {server,errors};
}
test('intake durably stores, deduplicates canonical JSON, rejects changed-ID payload and authenticates',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),e=event();
  assert.equal((await post(url,e,'wrong')).status,401);
  const created=await post(url,e);assert.equal(created.status,201);assert.equal((await created.json()).data.persisted,true);
  const duplicate=await post(url,Object.fromEntries(Object.entries(e).reverse()));assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).data.duplicate,true);
  assert.equal((await post(url,{...e,data:{...e.data,hitLevel:99}})).status,409);
  assert.equal((await post(url,{...e,eventId:'bad',data:{...e.data,hitLevel:101}})).status,400);
  assert.equal((await post(url,{...e,eventId:'bad',ring:2})).status,409);
  const history=await (await fetch(`${url}/events?ring=1`,{headers:{Authorization:'Bearer test-token'}})).json();
  assert.equal(history.data.events.length,1);assert.equal(history.data.events[0].event.receivedAtEpochUs,'1000000');
  assert.equal((await fetch(`${url}/events?ring=1&cursor=NaN`,{headers:{Authorization:'Bearer test-token'}})).status,400);
});
test('durable events survive writer restart',async t=>{
  const dir=await temp(t);let service=new PsselService({dbPath:path.join(dir,'db'),config:{enabled:true,token:'x',bindings}});await service.ready;
  await service.call('insert',{event:event(),payload:require('../model').canonical(event())});await service.close();
  service=new PsselService({dbPath:path.join(dir,'db'),config:{enabled:true,token:'x',bindings}});await service.ready;t.after(()=>service.close());
  assert.equal((await service.call('status')).events,1);
});
test('TCP split/coalesced records, Unicode, UDP and capture wrappers reach real intake',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),{server}=await receiver(t,dir,url);
  const socket=net.createConnection(server.address().port,'127.0.0.1');await once(socket,'connect');t.after(()=>socket.destroy());
  const payload=Buffer.from('pre;\r\nat1;Éva;Éva;CAN;at2;Hong;Hong;CAN;\r\nhl2;31;\r\n');
  const split=payload.indexOf(0xc3)+1;socket.write(payload.subarray(0,split));socket.write(payload.subarray(split));
  const udp=dgram.createSocket('udp4');t.after(()=>udp.close());udp.send(Buffer.from('hl1;99;'),server.address().port,'127.0.0.1');
  const wrapper=net.createConnection(server.address().port,'127.0.0.1');await once(wrapper,'connect');t.after(()=>wrapper.destroy());
  wrapper.write(JSON.stringify({MessageType:'UDP',data:{encoding:'utf8',payload:'hl2;31;\r\n',bytes:9}})+'\n');
  await eventually(()=>server.metrics.records===5);await server.outbox.idle();
  const rows=(await (await fetch(`${url}/events?ring=1`,{headers:{Authorization:'Bearer test-token'}})).json()).data.events;
  assert.ok(rows.some(x=>x.event.data.athletes?.chung.displayName==='Éva'));
  assert.equal(rows.filter(x=>x.event.type==='hit.observed').length,3);
  assert.equal(new Set(rows.map(x=>x.event.captureId)).size,3);
});
test('malformed and oversized input is journaled and another source keeps working',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),{server}=await receiver(t,dir,url,{maxRecordBytes:100});
  const udp=dgram.createSocket('udp4');t.after(()=>udp.close());
  for(const payload of ['bad;','x'.repeat(150),'hl2;31;'])udp.send(Buffer.from(payload),server.address().port,'127.0.0.1');
  await eventually(()=>server.metrics.records===3);await server.outbox.idle();assert.equal(server.metrics.diagnostics,2);
  const rows=await server.outbox.metrics;assert.equal(rows.delivered,3);
  const archive=await fs.readdir(path.join(dir,'outbox','delivered'));assert.equal(archive.length,3);
});
test('unregistered sender produces network diagnostics, never guessed ring events',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),{server}=await receiver(t,dir,url,{bindings:[]});
  const socket=net.createConnection(server.address().port,'127.0.0.1');await once(socket,'connect');t.after(()=>socket.destroy());socket.write('hl2;31;\n');
  await eventually(()=>server.metrics.records===1);await server.outbox.idle();
  const stored=JSON.parse(await fs.readFile(path.join(dir,'outbox','delivered',(await fs.readdir(path.join(dir,'outbox','delivered')))[0]),'utf8'));
  assert.equal(stored.events[0].ring,null);assert.equal(stored.events[0].data.code,'unregistered_source');
});
test('outbox retains and recovers original identities after outage; permanent rejection is quarantined',async t=>{
  const dir=await temp(t);const config={directory:dir,endpoint:'http://unused',token:'x',retryMs:10,timeoutMs:100};
  const first=new Outbox({...config,fetchImpl:async()=>{throw new Error('offline');}});await first.start();
  await first.enqueue({captureId:'capture',sequence:1,events:[event()]});await eventually(()=>first.metrics.retries>0);await first.close();
  const seen=[];const recovered=new Outbox({...config,fetchImpl:async(_url,request)=>{seen.push(JSON.parse(request.body));return {status:201,json:async()=>({data:{eventId:'capture:1:0',persisted:true}})};}});
  await recovered.start();await recovered.idle();await recovered.close();assert.deepEqual(seen[0],event());
  const bad=new Outbox({...config,fetchImpl:async()=>({status:400,json:async()=>({error:{message:'bad'}})})});bad.on('fault',()=>{});await bad.start();
  await bad.enqueue({captureId:'bad',sequence:2,events:[event('bad')]});await bad.idle();await bad.close();assert.equal(bad.metrics.quarantined,1);
});
test('outbox is bounded rather than silently dropping pending durable records',async t=>{
  const dir=await temp(t),outbox=new Outbox({directory:dir,endpoint:'http://unused',token:'x',maxPending:1,fetchImpl:async()=>{throw new Error('offline');}});await outbox.start();t.after(()=>outbox.close());
  await outbox.enqueue({captureId:'a',sequence:1,events:[event()]});await assert.rejects(outbox.enqueue({captureId:'a',sequence:2,events:[event()]}),/full/);
});
test('prototype intake load: 100 distinct events stay responsive with async SQLite writer',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir);const durations=[];
  for(let batch=0;batch<10;batch++)await Promise.all(Array.from({length:10},async(_,i)=>{
    const e=event(`load:${batch*10+i}:0`);e.recordSequence=String(batch*10+i+1);
    const start=performance.now();assert.equal((await post(url,e)).status,201);durations.push(performance.now()-start);
  }));
  durations.sort((a,b)=>a-b);const p99=durations[Math.ceil(durations.length*.99)-1];t.diagnostic(`Local intake durable-ack p99=${p99.toFixed(1)}ms (not a tournament/UI latency qualification)`);
  assert.ok(p99<2000,'Local intake must not hang under a small burst');
});

test('replay all 1,016 capture records through normalization and intake validation',async t=>{
  const {EventEmitter}=require('node:events');const {validateEvent}=require('../model');
  class MemoryOutbox extends EventEmitter {constructor(){super();this.records=[];}async enqueue(record){this.records.push(record);}async close(){}}
  const outbox=new MemoryOutbox(),server=new PsselServer({bindings,outbox});
  const input=await Promise.all(['log01.ndjson','log02.ndjson'].map(name=>fs.readFile(path.join(__dirname,'fixtures',name),'utf8')));
  for(const text of input){const s=server.session('127.0.0.1',1234,'tcp');for(const line of text.trim().split('\n'))await server.process(s,{sequence:++s.sequence,receivedAtEpochUs:'1000000',bytes:Buffer.from(line+'\n')});}
  assert.equal(outbox.records.length,1016);
  const events=outbox.records.flatMap(r=>r.events);
  for(const e of events)validateEvent(e,bindings);
  assert.equal(events.filter(e=>e.type==='source.diagnostic').length,0);
  assert.equal(events.filter(e=>e.type==='source.announced').length,1);
});
test('TCP backpressure preserves a coalesced burst beyond the per-source queue bound',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),{server}=await receiver(t,dir,url,{maxBufferedRecords:8});
  const socket=net.createConnection(server.address().port,'127.0.0.1');await once(socket,'connect');t.after(()=>socket.destroy());
  socket.end('hl2;31;\n'.repeat(100));
  await eventually(()=>server.metrics.records===100,10000);await server.outbox.idle(10000);
  assert.equal(server.metrics.dropped,0);assert.equal(server.outbox.metrics.delivered,100);
});
test('ring mismatch remains assigned to registered ring and emits persistent diagnostic evidence',async t=>{
  const dir=await temp(t),{url}=await intake(t,dir),{server}=await receiver(t,dir,url);
  const socket=net.createConnection(server.address().port,'127.0.0.1');await once(socket,'connect');t.after(()=>socket.destroy());
  socket.write('mch;1202;Final;W -52kg;12;#0000FF;#FFFFFF;#FF0000;#FFFFFF;guid;Juniors;3;1:30;cntDown;17;5;\n');
  await eventually(()=>server.metrics.records===1);await server.outbox.idle();
  const rows=(await(await fetch(`${url}/events?ring=1`,{headers:{Authorization:'Bearer test-token'}})).json()).data.events;
  assert.ok(rows.every(x=>x.event.contextStatus==='ring_mismatch'));assert.ok(rows.some(x=>x.event.data.code==='court_ring_mismatch'));
});
