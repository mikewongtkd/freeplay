'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const {Worker} = require('node:worker_threads');
const {canonical,validateEvent,validateBindings,epochUs} = require('./pssel/model');
const {ReviewEventHub,readTicket}=require('./pssel-stream');
const PREFIX='/api/ivr/v1/pssel';
function json(res,status,value) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
class PsselService {
  constructor({dbPath,config={},schemaPath=path.join(__dirname,'../deploy/db/pssel.sql')}) {
    this.config={enabled:false,token:'',bindings:[],maxPending:256,maxRequestBytes:1048576,...config};
    this.config.maxPending=config.intakeMaxPending??256;
    validateBindings(this.config.bindings); this.pending=new Map();this.nextId=0;this.metrics={accepted:0,duplicates:0,rejected:0,lastError:null}; this.closed=false;
    if(!this.config.enabled) {this.ready=Promise.resolve();return;}
    if(!this.config.token) throw new Error('PSSEL intake requires a nonempty service token');
    this.hub=new ReviewEventHub(this.config.stream);
    this.worker=new Worker(path.join(__dirname,'pssel-worker.js'),{workerData:{dbPath,schemaPath}});
    this.ready=new Promise((resolve,reject)=>{this.resolveReady=resolve;this.rejectReady=reject;});
    // HTTP requests report startup failures; avoid an unhandled rejection if no request arrives.
    this.ready.catch(()=>{});
    this.worker.on('message',message=>{
      if(message.ready) {this.resolveReady();return;}
      if(message.fatal) {this.fail(new Error(message.fatal));return;}
      const request=this.pending.get(message.id); if(!request)return;
      if(message.prepared){request.onPrepared?.();return;}
      this.pending.delete(message.id);
      if(message.error)request.reject(Object.assign(new Error(message.error.message),message.error));else request.resolve(message.result);
    });
    this.worker.on('error',error=>this.fail(error));
    this.worker.on('exit',code=>{if(!this.closed)this.fail(new Error(`PSSEL writer exited (${code})`));});
  }
  fail(error) {this.hub?.close();this.failure=error;this.metrics.lastError=error.message;this.rejectReady?.(error);for(const request of this.pending.values())request.reject(error);this.pending.clear();}
  async call(operation,data={},onPrepared=null) {
    if(this.closed || this.failure)throw Object.assign(new Error(this.failure?.message??'PSSEL closed'),{status:503,code:'pssel_unavailable'});
    if(this.pending.size>=this.config.maxPending)throw Object.assign(new Error('PSSEL persistence queue full'),{status:429,code:'pssel_queue_full'});
    await this.ready;
    if(this.pending.size>=this.config.maxPending)throw Object.assign(new Error('PSSEL persistence queue full'),{status:429,code:'pssel_queue_full'});
    if(this.closed || this.failure)throw Object.assign(new Error('PSSEL writer unavailable'),{status:503,code:'pssel_unavailable'});
    const id=++this.nextId;
    return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject,onPrepared});this.worker.postMessage({id,operation,data});});
  }
  authorized(req) {
    const expected=Buffer.from(`Bearer ${this.config.token}`),actual=Buffer.from(req.headers.authorization??'');
    return actual.length===expected.length && crypto.timingSafeEqual(actual,expected);
  }
  async body(req) {
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>this.config.maxRequestBytes)throw Object.assign(new Error('PSSEL request too large'),{status:413,code:'request_too_large'});chunks.push(chunk);}
    try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Object.assign(new Error('Invalid JSON'),{status:400,code:'invalid_json'});}
  }
  async handle(req,res,url=new URL(req.url,'http://localhost')) {
    try {
      if(!this.config.enabled)return json(res,503,{ok:false,error:{code:'pssel_disabled',message:'PSSEL intake is disabled'}});
      if(req.method==='GET' && url.pathname===`${PREFIX}/stream`) {
        const ring=Number(url.searchParams.get('ring'));
        if(!Number.isInteger(ring)||ring<1||ring>14)throw Object.assign(new Error('Invalid stream ring'),{status:400,code:'invalid_ring'});
        let claims;try{claims=readTicket(url.searchParams.get('ticket'),this.config.token,ring,req.headers.origin);}catch{throw Object.assign(new Error('A valid ring-scoped browser stream ticket is required'),{status:401,code:'invalid_stream_ticket'});}
        return this.hub.open(req,res,{ring,claims,after:req.headers['last-event-id']||url.searchParams.get('after')});
      }
      if(!this.authorized(req))return json(res,401,{ok:false,error:{code:'unauthorized',message:'A valid PSSEL service token is required'}});
      if(req.method==='POST' && url.pathname===`${PREFIX}/events`) {
        if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))throw Object.assign(new Error('Expected application/json'),{status:400,code:'invalid_content_type'});
        const event=validateEvent(await this.body(req),this.config.bindings);
        const payload=canonical(event);
        const published=this.hub.published.get(event.eventId);
        if(published && published.payload!==payload)throw Object.assign(new Error('This event ID already identifies different live content'),{status:409,code:'event_id_conflict'});
        let result;
        try {
          result=await this.call('insert',{event,payload},()=>this.hub.publishEvent(event,payload));
          this.hub.persisted(event,result);
        } catch(error) {this.hub.persistenceFailed(event);throw error;}
        result.duplicate ? this.metrics.duplicates++ : this.metrics.accepted++;
        return json(res,result.duplicate?200:201,{ok:true,apiVersion:'1',data:{eventId:event.eventId,ring:event.ring,persisted:true,...result}});
      }
      if(req.method==='GET' && url.pathname===`${PREFIX}/events`) {
        const ring=Number(url.searchParams.get('ring')),after=url.searchParams.get('cursor')??'0',limit=Number(url.searchParams.get('limit')??100);
        if(!Number.isInteger(ring)||ring<1||ring>14||!/^\d+$/.test(after)||!Number.isSafeInteger(Number(after))||!Number.isInteger(limit)||limit<1||limit>1000)throw Object.assign(new Error('Invalid history ring, cursor, or limit'),{status:400,code:'invalid_query'});
        const filters=Object.fromEntries(['match','round','sourceMatchId','matchEpisodeId'].map(key=>[key,url.searchParams.get(key)]));
        if(filters.round!==null && (!/^[1-9]\d*$/.test(filters.round)||!Number.isSafeInteger(Number(filters.round))))throw Object.assign(new Error('Invalid round filter'),{status:400,code:'invalid_query'});
        const events=await this.call('history',{ring,after,limit,...filters});
        return json(res,200,{ok:true,apiVersion:'1',data:{events,serverTimeEpochUs:epochUs(),nextCursor:events.at(-1)?.cursor??after}});
      }
      if(req.method==='GET' && url.pathname===`${PREFIX}/status`)return json(res,200,{ok:true,data:{...await this.call('status'),...this.metrics,pending:this.pending.size,liveDelivery:true,streamClients:this.hub.clients.size}});
      return json(res,404,{ok:false,error:{code:'not_found',message:'Unknown PSSEL route'}});
    } catch(error) {
      this.metrics.rejected++;this.metrics.lastError=error.message;
      if(!res.headersSent && !res.destroyed) {if(error.status===429)res.setHeader('Retry-After','1');json(res,error.status??503,{ok:false,error:{code:error.code??'pssel_unavailable',message:error.message}});}
    }
  }
  publishNotification(notification) {if(this.config.enabled && Number.isInteger(notification.ring))this.hub.publish(notification.ring,notification);}
  stopStreams() {this.hub?.close();}
  async close() {this.stopStreams();this.closed=true;for(const request of this.pending.values())request.reject(new Error('PSSEL service shutting down'));this.pending.clear();await this.worker?.terminate();}
}
module.exports={PsselService,PREFIX};
