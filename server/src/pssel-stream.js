'use strict';
const crypto=require('node:crypto');
const {EventEmitter}=require('node:events');

const TICKET_CONTEXT='freeplay-pssel-stream-v1.';
function readTicket(ticket,secret,ring,origin,now=Date.now()) {
  if(typeof ticket!=='string'||ticket.length>2048)throw new Error('Missing or invalid stream ticket');
  const parts=ticket.split('.');if(parts.length!==2)throw new Error('Invalid stream ticket');
  const expected=crypto.createHmac('sha256',secret).update(TICKET_CONTEXT+parts[0]).digest('base64url');
  const actual=Buffer.from(parts[1]), wanted=Buffer.from(expected);
  if(actual.length!==wanted.length||!crypto.timingSafeEqual(actual,wanted))throw new Error('Invalid stream ticket');
  const claims=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
  if(claims.v!==1||claims.ring!==ring||!Number.isInteger(claims.exp)||claims.exp*1000<=now||claims.exp*1000>now+600000)throw new Error('Expired or invalid stream ticket');
  if(typeof claims.origin!=='string'||new URL(claims.origin).origin!==claims.origin||!/^https?:/.test(claims.origin)||(origin && origin!==claims.origin))throw new Error('Stream origin does not match ticket');
  return claims;
}

/** Transport-neutral bounded event distribution. SSE is the first browser transport. */
class ReviewEventHub extends EventEmitter {
  constructor({retention=4096,maxClients=100,maxBufferedBytes=1048576,heartbeatMs=15000}={}) {
    super();
    for(const [key,value] of Object.entries({retention,maxClients,maxBufferedBytes,heartbeatMs}))if(!Number.isSafeInteger(value)||value<1)throw new Error(`Invalid stream ${key}`);
    Object.assign(this,{retention,maxClients,maxBufferedBytes,heartbeatMs});
    this.boot=crypto.randomUUID();this.sequence=0;this.records=[];this.clients=new Set();this.published=new Map();this.closed=false;
    this.heartbeat=setInterval(()=>{
      for(const client of this.clients) {
        if(Date.now()>=client.expiresAt){this.send(client,{type:'stream-auth-expired'});client.res.end();continue;}
        this.send(client,{type:'heartbeat',ring:client.ring,serverTimestampEpochUs:String(BigInt(Date.now())*1000n)});
      }
    },heartbeatMs);this.heartbeat.unref();
  }
  get cursor(){return `${this.boot}:${this.sequence}`;}
  publish(ring,message) {
    if(this.closed)return;
    const cursor=`${this.boot}:${++this.sequence}`,record={ring,cursor,message:{...message,ring,serverTimestampEpochUs:String(BigInt(Date.now())*1000n)}};
    this.emit('event',record);
    this.records.push(record);if(this.records.length>this.retention)this.records.shift();
    for(const client of this.clients)if(client.ring===ring)this.send(client,record.message,cursor);
  }
  publishEvent(event,payload) {
    const previous=this.published.get(event.eventId);
    if(previous)return;
    this.published.set(event.eventId,{payload,persisted:false});
    // Bound retry bookkeeping as well as the replay buffer. Browser IDs remain the merge key.
    if(this.published.size>this.retention*2)this.published.delete(this.published.keys().next().value);
    this.publish(event.ring,{type:'pssel-event',event,eventTimeEpochUs:event.receivedAtEpochUs,persisted:false});
  }
  persisted(event,result) {
    const entry=this.published.get(event.eventId);if(!entry||entry.persisted)return;
    entry.persisted=true;this.publish(event.ring,{type:'pssel-persisted',eventId:event.eventId,event,cursor:result.cursor});
  }
  persistenceFailed(event) {
    if(this.published.has(event.eventId))this.publish(event.ring,{type:'pssel-persistence-error',eventId:event.eventId,message:'PSS event storage is delayed; the adapter will retry.'});
  }
  send(client,message,cursor) {
    if(client.res.destroyed||client.res.writableEnded)return;
    const frame=`${cursor?`id: ${cursor}\n`:''}data: ${JSON.stringify(message)}\n\n`;
    if(client.queuedBytes+client.res.writableLength+Buffer.byteLength(frame)>this.maxBufferedBytes){client.res.destroy();return;}
    if(client.blocked){client.queue.push(frame);client.queuedBytes+=Buffer.byteLength(frame);return;}
    client.blocked=!client.res.write(frame);
  }
  open(req,res,{ring,after,claims}) {
    if(this.closed||this.clients.size>=this.maxClients)throw Object.assign(new Error('Review stream capacity unavailable'),{status:503,code:'stream_capacity'});
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no','Access-Control-Allow-Origin':claims.origin,Vary:'Origin'});
    res.flushHeaders();req.socket?.setNoDelay(true);res.write('retry: 1000\n\n');
    const client={res,ring,expiresAt:claims.exp*1000,queue:[],queuedBytes:0,blocked:false};this.clients.add(client);
    res.on('close',()=>this.clients.delete(client));res.on('error',()=>this.clients.delete(client));
    res.on('drain',()=>{
      client.blocked=false;
      while(client.queue.length&&!client.blocked&&!res.destroyed){const frame=client.queue.shift();client.queuedBytes-=Buffer.byteLength(frame);client.blocked=!res.write(frame);}
    });
    if(after) {
      const prefix=`${this.boot}:`,number=after.startsWith(prefix)&&/^\d+$/.test(after.slice(prefix.length))?Number(after.slice(prefix.length)):NaN;
      const oldest=this.records[0]?Number(this.records[0].cursor.slice(prefix.length)):this.sequence+1;
      if(!Number.isSafeInteger(number)||number<oldest-1||number>this.sequence)this.send(client,{type:'pssel-resync-required',ring});
      else for(const record of this.records)if(record.ring===ring&&Number(record.cursor.slice(prefix.length))>number)this.send(client,{...record.message,recovered:true,serverTimestampEpochUs:String(BigInt(Date.now())*1000n)},record.cursor);
    }
    this.send(client,{type:'stream-ready',ring,serverTimestampEpochUs:String(BigInt(Date.now())*1000n)},this.cursor);
  }
  close() {
    this.closed=true;clearInterval(this.heartbeat);for(const client of this.clients)client.res.end();this.clients.clear();
  }
}
module.exports={ReviewEventHub,readTicket,TICKET_CONTEXT};
