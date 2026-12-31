'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {PsselServer}=require('../server');
async function setup(t,options={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pssel-health-'));
  const server=new PsselServer({host:'127.0.0.1',port:0,healthPort:0,token:'private-test-token',outboxPath:dir,...options});
  t.after(async()=>{await server.close();await fs.rm(dir,{recursive:true,force:true});});
  await server.start();return {server,url:`http://127.0.0.1:${server.healthServer.address().port}`};
}
test('health is healthy while idle, supports UDP-only, contains no secrets, and enforces routes',async t=>{
  const {server,url}=await setup(t,{tcp:false});
  const response=await fetch(url+'/health');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const text=await response.text(),health=JSON.parse(text);assert.equal(health.service,'pssel');assert.equal(health.ok,true);
  assert.equal(health.listeners.udp.listening,true);assert.equal(health.listeners.tcp.enabled,false);
  assert.equal(health.lastReceivedAt,null);assert.equal(health.delivery.lastSuccessfulDeliveryAt,null);assert.doesNotMatch(text,/private-test-token|sourceAddress|rawBase64/);
  assert.equal((await fetch(url+'/missing')).status,404);assert.equal((await fetch(url+'/health',{method:'POST'})).status,405);
  await server.close();await assert.rejects(fetch(url+'/health'));
});
test('health reports retries, recovers on delivery, and reports quarantine without leaking errors',async t=>{
  let mode='offline';
  const ingestion=http.createServer((req,res)=>{
    let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
      const event=JSON.parse(body);res.setHeader('Content-Type','application/json');
      if(mode==='offline'){res.writeHead(503);res.end('{}');}
      else if(mode==='reject'){res.writeHead(401);res.end(JSON.stringify({error:{message:'secret-error'}}));}
      else res.end(JSON.stringify({data:{persisted:true,eventId:event.eventId}}));
    });
  });
  await new Promise(resolve=>ingestion.listen(0,'127.0.0.1',resolve));
  t.after(()=>{ingestion.closeAllConnections();ingestion.close();});
  const {server,url}=await setup(t,{endpoint:`http://127.0.0.1:${ingestion.address().port}/events`});
  const record=n=>({captureId:'capture',sequence:n,events:[{eventId:String(n)}]});
  await server.outbox.enqueue(record(1));
  for(let i=0;i<100&&!server.outbox.failedRecords.size;i++)await new Promise(resolve=>setTimeout(resolve,10));
  let response=await fetch(url+'/health'),health=await response.json();assert.equal(response.status,503);assert.ok(health.reasons.includes('delivery_retrying'));
  mode='healthy';await server.outbox.idle();health=await (await fetch(url+'/health')).json();assert.equal(health.ok,true);assert.ok(health.delivery.lastSuccessfulDeliveryAt);assert.ok(health.delivery.retries>0);
  mode='reject';await server.outbox.enqueue(record(2));await server.outbox.idle();response=await fetch(url+'/health');const text=await response.text();health=JSON.parse(text);
  assert.equal(response.status,503);assert.ok(health.reasons.includes('records_quarantined'));assert.doesNotMatch(text,/secret-error/);
});
test('health port conflict fails startup and releases the source listener',async t=>{
  const {server}=await setup(t);
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pssel-health-conflict-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const other=new PsselServer({host:'127.0.0.1',port:0,healthPort:server.healthServer.address().port,outboxPath:dir});
  await assert.rejects(other.start(),{code:'EADDRINUSE'});assert.equal(other.tcp.listening,false);assert.equal(other.outbox.closed,true);
});
test('health distinguishes full outbox, listener loss, and shutdown',async t=>{
  const {server}=await setup(t);
  server.outbox.maxPending=1;server.outbox.pending.set('test',{});
  assert.ok(server.health().reasons.includes('outbox_full'));server.outbox.pending.clear();
  await new Promise(resolve=>server.tcp.close(resolve));assert.ok(server.health().reasons.includes('listener_unavailable'));
  await server.close();assert.ok(server.health().reasons.includes('shutting_down'));assert.ok(server.health().reasons.includes('outbox_closed'));
});
