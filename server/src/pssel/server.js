#!/usr/bin/env node
'use strict';
const net = require('node:net');
const http = require('node:http');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {TextDecoder} = require('node:util');
const {AdapterRegistry} = require('./adapter/base');
const {DaedoGen3Fop} = require('./adapter/daedo-gen3-fop');
const {Outbox} = require('./outbox');
const {normalizeAddress,epochUs,randomId,bindingFor,validateBindings,envelope} = require('./model');

class PsselServer extends EventEmitter {
  constructor(options={}) {
    super(); this.options={host:'0.0.0.0',port:6000,healthHost:'127.0.0.1',healthPort:6001,tcp:true,udp:true,inputProfile:'auto',maxRecordBytes:65536,maxSources:256,maxBufferedRecords:256,sourceIdleMs:300000,bindings:[],...options};
    validateBindings(this.options.bindings);
    if(!Number.isInteger(this.options.healthPort)||this.options.healthPort<0||this.options.healthPort>65535)throw new Error('Invalid healthPort');
    this.startedAt=null;this.lastReceivedAt=null;this.listenerFault=false;this.udpListening=false;
    for(const key of ['maxRecordBytes','maxSources','maxBufferedRecords','sourceIdleMs'])if(!Number.isSafeInteger(this.options[key])||this.options[key]<1)throw new Error(`Invalid ${key}`);
    if (!['auto','tcp_text','wrapper_ndjson'].includes(this.options.inputProfile)) throw new Error('Unknown input profile');
    if (!this.options.tcp && !this.options.udp) throw new Error('Enable TCP or UDP');
    this.registry=new AdapterRegistry(options.adapters ?? [DaedoGen3Fop]); this.sessions=new Set(); this.udpSources=new Map();
    this.metrics={records:0,diagnostics:0,dropped:0,connections:0}; this.sockets=new Set(); this.stopping=false;
    this.outbox=options.outbox ?? new Outbox({directory:options.outboxPath ?? path.join(__dirname,'var'),endpoint:options.endpoint ?? 'http://127.0.0.1:9000/api/ivr/v1/pssel/events',token:options.token ?? '',maxPending:options.maxPending ?? 10000});
    this.outbox.on('fault',error=>this.emit('diagnostic',{code:'delivery_quarantined',message:error.message}));
  }
  session(address, port, transport) {
    if (this.sessions.size>=this.options.maxSources) throw new Error('Source limit exceeded');
    const s={captureId:randomId(),connectionId:transport==='tcp' ? randomId() : null,address:normalizeAddress(address),port,transport,profile:transport==='udp'?'udp_datagram':null,
      adapter:null,binding:null,sequence:0,chain:Promise.resolve(),queued:0,lastSeen:Date.now()}; this.sessions.add(s); return s;
  }
  async start() {
    await this.outbox.start();
    try {
      if (this.options.tcp) {
        this.tcp=net.createServer(socket=>this.accept(socket));
        await new Promise((resolve,reject)=>{this.tcp.once('error',reject);this.tcp.listen(this.options.port,this.options.host,resolve);});
        this.tcp.on('error',error=>{this.listenerFault=true;this.emit('diagnostic',{code:'tcp_error',message:error.message});});
      }
      if (this.options.udp) {
        this.udp=dgram.createSocket(net.isIP(this.options.host)===6?'udp6':'udp4');
        this.udp.on('message',(bytes,peer)=>{
          const key=`${normalizeAddress(peer.address)}:${peer.port}`;
          let s=this.udpSources.get(key);
          if (!s) {
            try { s=this.session(peer.address,peer.port,'udp'); this.udpSources.set(key,s); }
            catch(error) { this.metrics.dropped++;this.emit('diagnostic',{code:'source_limit',message:error.message});return; }
          }
          this.receive(s,bytes);
        });
        const port=this.options.port===0 && this.tcp ? this.tcp.address().port : this.options.port;
        await new Promise((resolve,reject)=>{this.udp.once('error',reject);this.udp.bind(port,this.options.host,resolve);});
        this.udpListening=true;this.udp.on('close',()=>{this.udpListening=false;});
        this.udp.on('error',error=>{this.listenerFault=true;this.emit('diagnostic',{code:'udp_error',message:error.message});});
      }
      this.healthServer=http.createServer({requestTimeout:5000,headersTimeout:5000,maxHeaderSize:8192},(req,res)=>{
        res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
        if(req.url!=='/health'){res.writeHead(404);res.end(JSON.stringify({ok:false,error:'not_found'}));return;}
        if(req.method!=='GET'){res.setHeader('Allow','GET');res.writeHead(405);res.end(JSON.stringify({ok:false,error:'method_not_allowed'}));return;}
        const health=this.health();res.writeHead(health.ok?200:503);res.end(JSON.stringify(health));
      });
      this.healthServer.timeout=5000;this.healthServer.keepAliveTimeout=1000;this.healthServer.maxRequestsPerSocket=100;
      await new Promise((resolve,reject)=>{this.healthServer.once('error',reject);this.healthServer.listen(this.options.healthPort,this.options.healthHost,resolve);});
      this.healthServer.on('error',error=>this.emit('diagnostic',{code:'health_error',message:error.message}));
      this.startedAt=Date.now();
      this.cleanup=setInterval(()=>{for(const [key,s] of this.udpSources) if(!s.queued && Date.now()-s.lastSeen>this.options.sourceIdleMs){this.udpSources.delete(key);this.sessions.delete(s);}},1000); this.cleanup.unref();
      return this;
    } catch(error) { await this.close(); throw error; }
  }
  accept(socket) {
    let s; try { s=this.session(socket.remoteAddress,socket.remotePort,'tcp'); } catch { socket.destroy(); return; }
    this.metrics.connections++; this.sockets.add(socket); socket.setNoDelay(true); socket.setTimeout(this.options.sourceIdleMs,()=>socket.destroy());
    let buffer=Buffer.alloc(0), waiting=false,receivedBytes=0,consumedBytes=0;
    const arrivals=[];
    const drain=()=>{
      let index;
      while(s.queued<this.options.maxBufferedRecords/2 && (index=buffer.indexOf(10))!==-1) {
        const bytes=buffer.subarray(0,index+1);buffer=buffer.subarray(index+1);
        consumedBytes+=bytes.length;
        const arrival=arrivals.find(item=>item.end>=consumedBytes)?.at??epochUs();
        while(arrivals[0]?.end<=consumedBytes)arrivals.shift();
        this.receive(s,bytes,socket,null,arrival);
      }
      if(buffer.includes(10)) {
        socket.pause();
        if(!waiting) {waiting=true;void s.chain.finally(()=>{waiting=false;drain();});}
      } else if(buffer.length>this.options.maxRecordBytes) {
        this.receive(s,buffer,socket);buffer=Buffer.alloc(0);socket.destroy();
      } else socket.resume();
    };
    socket.on('data',chunk=>{receivedBytes+=chunk.length;arrivals.push({end:receivedBytes,at:epochUs()});buffer=Buffer.concat([buffer,chunk]);drain();});
    socket.on('error',error=>this.emit('diagnostic',{code:'tcp_peer_error',message:error.message}));
    socket.on('close',()=>{
      this.sockets.delete(socket);
      s.closePromise=(async()=>{
        // A peer may send its entire replay and immediately close. Drain complete
        // buffered frames before diagnosing the final unterminated remainder.
        while(buffer.includes(10)) {await s.chain;drain();}
        await s.chain;
        if(buffer.length) {this.receive(s,buffer,null,'incomplete_record');buffer=Buffer.alloc(0);}
        await s.chain; this.sessions.delete(s);
      })();
    });
  }
  receive(s,bytes,socket=null,forcedError=null,receivedAtEpochUs=epochUs()) {
    if (this.stopping) { this.metrics.dropped++;return; }
    this.lastReceivedAt=new Date().toISOString();
    const record={sequence:++s.sequence,receivedAtEpochUs,bytes:Buffer.from(bytes),error:forcedError}; s.lastSeen=Date.now();
    if(s.queued>=this.options.maxBufferedRecords){this.metrics.dropped++;this.emit('diagnostic',{code:'source_overload',message:'Input queue full; record not journaled'});socket?.destroy();return;}
    s.queued++; 
    s.chain=s.chain.then(()=>this.process(s,record)).catch(error=>{this.metrics.dropped++;this.emit('diagnostic',{code:error.code??'capture_failed',message:error.message});socket?.destroy();})
      .finally(()=>{s.queued--;});
  }
  async process(s,record) {
    this.metrics.records++;
    const binding=bindingFor(this.options.bindings,s.address);
    if (s.binding?.sourceId!==binding?.sourceId || s.binding?.mappingVersion!==binding?.mappingVersion) { s.adapter=null; }
    s.binding=binding;
    let observations;
    try {
      if(record.error) throw Object.assign(new Error('TCP connection ended within a record'),{code:record.error});
      if(record.bytes.length>this.options.maxRecordBytes) throw Object.assign(new Error('Record size exceeds limit'),{code:'record_too_large'});
      let payload=new TextDecoder('utf-8',{fatal:true}).decode(record.bytes);
      if(s.profile===null) s.profile=this.options.inputProfile==='auto' ? (payload.trimStart().startsWith('{')?'wrapper_ndjson':'tcp_text') : this.options.inputProfile;
      if(s.profile==='wrapper_ndjson' || (s.transport==='udp' && payload.trimStart().startsWith('{'))) {
        if(s.transport==='udp')s.profile='wrapper_ndjson';
        record.envelope=JSON.parse(payload);
        const d=record.envelope?.data;
        if(d?.encoding!=='utf8' || typeof d.payload!=='string' || d.bytes!==Buffer.byteLength(d.payload)) throw Object.assign(new Error('Invalid capture envelope/byte count'),{code:'invalid_envelope'});
        payload=d.payload;
      } else record.envelope={MessageType:s.transport.toUpperCase(),data:{encoding:'utf8',payload,bytes:record.bytes.length}};
      if(!s.adapter) s.adapter=this.registry.identify(payload,this.options.adapter);
      observations=s.adapter.parse(payload,{recordSequence:String(record.sequence)});
      if(!binding) observations=[this.diagnostic('unregistered_source','PSS source has no registered ring; original data retained')];
    } catch(error) { observations=[this.diagnostic(error.code??'invalid_source_message',error.message)]; }
    let events=observations.map((o,i)=>envelope(s,record,o,i));
    const mismatch=events.find(e=>e.contextStatus==='ring_mismatch');
    if(mismatch) events.push(envelope(s,record,{type:'source.diagnostic',context:observations[0]?.context,data:{code:s.adapter?.reportedCourt!==binding.ring?'court_ring_mismatch':'ring_match_mismatch',severity:'warning',scope:'ring',message:'Registered ring differs from source court or match-number convention',registeredRing:binding.ring,reportedCourt:s.adapter?.reportedCourt??null,resolved:false}},events.length));
    if(!binding) events=events.filter(e=>e.type==='source.diagnostic');
    for(const event of events)if(event.data.externalReviewId)event.data.externalReviewId=`${s.captureId}:${event.matchEpisodeId??'unknown'}:${event.data.externalReviewId}`;
    await this.outbox.enqueue({captureId:s.captureId,sequence:record.sequence,receivedAtEpochUs:record.receivedAtEpochUs,sourceAddress:s.address,sourcePort:s.port,transport:s.transport,inputProfile:s.profile,
      rawBase64:record.bytes.toString('base64'),events});
    for(const event of events) this.emit('event',event);
  }
  diagnostic(code,message) {this.metrics.diagnostics++;this.emit('diagnostic',{code,message});return {type:'source.diagnostic',data:{code,message,severity:'warning',scope:'network'},context:{}};}
  health() {
    const listeners={tcp:{enabled:this.options.tcp,listening:!!this.tcp?.listening},udp:{enabled:this.options.udp,listening:this.udpListening}};
    const reasons=[];
    if(this.stopping)reasons.push('shutting_down');
    if(this.listenerFault || Object.values(listeners).some(listener=>listener.enabled&&!listener.listening))reasons.push('listener_unavailable');
    if(this.outbox.closed)reasons.push('outbox_closed');
    if(this.outbox.failedRecords?.size)reasons.push('delivery_retrying');
    if(this.outbox.metrics.quarantined)reasons.push('records_quarantined');
    if(this.outbox.pending.size>=this.outbox.maxPending)reasons.push('outbox_full');
    return {service:'pssel',version:1,ok:reasons.length===0,status:reasons.length?'degraded':'running',reasons,
      uptimeSeconds:this.startedAt===null?0:Math.floor((Date.now()-this.startedAt)/1000),listeners,lastReceivedAt:this.lastReceivedAt,
      delivery:{pendingRecords:this.outbox.pending.size,retryingRecords:this.outbox.failedRecords?.size??0,retries:this.outbox.metrics.retries,
        quarantinedRecords:this.outbox.metrics.quarantined,deliveredEvents:this.outbox.metrics.delivered,lastSuccessfulDeliveryAt:this.outbox.lastSuccessfulDeliveryAt??null}};
  }
  address() {return this.tcp?.address()??this.udp?.address();}
  async close() {
    this.stopping=true; clearInterval(this.cleanup);
    if(this.healthServer?.listening){const closed=new Promise(resolve=>this.healthServer.close(resolve));this.healthServer.closeAllConnections();await closed;}
    for(const socket of this.sockets)socket.destroy();
    await Promise.all([this.tcp?.listening ? new Promise(resolve=>this.tcp.close(resolve)):null,this.udp ? new Promise(resolve=>{try{this.udp.close(resolve);}catch{resolve();}}):null]);
    await Promise.all([...this.sessions].map(s=>s.closePromise??s.chain)); await this.outbox.close();
  }
}

async function main() {
  const configPath=path.join(__dirname,'../config.json');
  const defaults=require('../config-default.json').fpConf;
  const config=fs.existsSync(configPath)?JSON.parse(fs.readFileSync(configPath,'utf8')).fpConf:defaults;
  const pssel={...defaults.pssel,...config.pssel};
  if(!pssel.enabled) throw new Error('Set fpConf.pssel.enabled=true in src/config.json to enable PSSEL');
  if(!pssel.token) throw new Error('Set a shared nonempty fpConf.pssel.token before starting PSSEL. This token is used to authenticate the PSSEL server to the FreePlay ingestion server. The token can be generated with the command: openssl rand -hex 32');
  const options={...pssel,endpoint:pssel.ingestionUrl??`http://127.0.0.1:${config.port??9000}/api/ivr/v1/pssel/events`,outboxPath:path.resolve(__dirname,pssel.outboxPath??'var')};
  const server=new PsselServer(options);
  server.on('diagnostic',data=>console.warn(JSON.stringify({timestamp:new Date().toISOString(),...data})));
  await server.start(); console.log(JSON.stringify({service:'pssel',address:server.address(),healthAddress:server.healthServer.address(),tcp:options.tcp,udp:options.udp}));
  let closing=false; for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(closing)return;closing=true;void server.close().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});});
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={PsselServer};
