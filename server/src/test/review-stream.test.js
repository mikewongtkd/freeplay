'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/review-stream.js'),'utf8').replace('export class ReviewStream','globalThis.ReviewStream=class ReviewStream');
function harness() {
  const instances=[],messages=[],states=[],requests=[],timers=new Map();let timer=0;
  class EventSource {constructor(url){this.url=url;instances.push(this);}close(){this.closed=true;}send(message,id=''){this.onmessage({data:JSON.stringify(message),lastEventId:id});}}
  const context={URL,AbortSignal,window:{location:{protocol:'http:',hostname:'freeplay',href:'http://freeplay:3137/review/'},FREEPLAY_IVR:{config:{}}},
    setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;},clearTimeout:id=>timers.delete(id)};
  vm.runInNewContext(source,context);
  const stream=new context.ReviewStream({ring:1,EventSourceImpl:EventSource,onMessage:m=>messages.push(m),onState:s=>states.push(s),fetchImpl:async url=>{requests.push(url);return {ok:true,json:async()=>({ok:true,data:{ticket:`ticket-${requests.length}`}})};}});
  return {stream,instances,messages,states,requests,timers};
}
const tick=()=>new Promise(setImmediate);
test('browser subscribes using a short-lived ticket and forwards messages without database polling',async()=>{
  const h=harness(),connected=h.stream.connect();await tick();
  assert.equal(h.instances.length,1);assert.match(h.instances[0].url,/http:\/\/freeplay:9000\/api\/ivr\/v1\/pssel\/stream/);assert.match(h.instances[0].url,/ticket=ticket-1/);
  h.instances[0].send({type:'stream-ready',ring:1},'boot:0');assert.equal(await connected,true);
  h.instances[0].send({type:'pssel-event',ring:2,event:{}},'boot:1');assert.equal(h.messages.length,1,'wrong-ring message is ignored');
  h.instances[0].send({type:'heartbeat',ring:1},'boot:2');assert.equal(h.messages.length,2);assert.equal(h.requests.length,1);assert.equal(h.timers.size,0);h.stream.close();
});
test('network reconnection renews authorization and resumes the last live cursor',async()=>{
  const h=harness(),connected=h.stream.connect();await tick();h.instances[0].send({type:'stream-ready',ring:1},'boot:7');await connected;
  h.instances[0].onerror();assert.equal(h.instances[0].closed,true);assert.ok(h.states.includes('disconnected'));
  const retry=[...h.timers.values()].find(t=>t.ms===1000);assert.ok(retry);retry.fn();await tick();
  assert.equal(h.requests.length,2);assert.match(h.instances[1].url,/ticket=ticket-2/);assert.match(h.instances[1].url,/after=boot%3A7/);
  h.instances[1].send({type:'stream-ready',ring:1},'boot:9');h.stream.close();
});
test('ticket expiry renews the stream, and explicit close cancels retries',async()=>{
  const h=harness(),connected=h.stream.connect();await tick();h.instances[0].send({type:'stream-ready',ring:1},'boot:2');await connected;
  h.instances[0].send({type:'stream-auth-expired'});assert.ok([...h.timers.values()].some(t=>t.ms===0));
  h.stream.close();assert.equal(h.timers.size,0);assert.equal(h.instances[0].closed,true);
});
