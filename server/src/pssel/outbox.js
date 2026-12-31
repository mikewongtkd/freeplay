'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {EventEmitter} = require('node:events');

/** One durable file per input record, retaining raw bytes and stable event IDs across retries. */
class Outbox extends EventEmitter {
  constructor({directory, endpoint, token, maxPending=10000, concurrency=8, timeoutMs=3000, retryMs=250, fetchImpl=fetch}) {
    super();
    for(const [key,value] of Object.entries({maxPending,concurrency,timeoutMs,retryMs}))if(!Number.isSafeInteger(value)||value<1)throw new Error(`Invalid ${key}`);
    Object.assign(this,{directory,endpoint,token,maxPending,concurrency,timeoutMs,retryMs,fetchImpl});
    this.pending=new Map(); this.active=new Set(); this.waiters=[]; this.closed=false; this.serial=Promise.resolve();
    this.failedRecords=new Set();this.lastSuccessfulDeliveryAt=null;
    this.metrics={accepted:0,delivered:0,retries:0,quarantined:0,lastError:null};
  }
  async start() {
    await fs.mkdir(this.directory,{recursive:true});
    await fs.mkdir(path.join(this.directory,'quarantine'),{recursive:true});
    this.metrics.quarantined=(await fs.readdir(path.join(this.directory,'quarantine'))).filter(name=>name.endsWith('.json')).length;
    for (const name of (await fs.readdir(this.directory)).filter(x=>x.endsWith('.json')).sort()) {
      if (this.pending.size>=this.maxPending) throw new Error('Recovered outbox exceeds maxPending; increase limit before startup');
      const record=JSON.parse(await fs.readFile(path.join(this.directory,name),'utf8'));
      this.pending.set(name,record);
    }
    this.timer=setInterval(()=>this.pump(),this.retryMs); this.timer.unref(); this.pump();
  }
  enqueue(record) {
    const operation=this.serial.then(async()=>{
      if (this.closed) throw new Error('Outbox closed');
      if (this.pending.size>=this.maxPending) throw Object.assign(new Error('PSSEL outbox full'),{code:'outbox_full'});
      const name=`${record.captureId}-${String(record.sequence).padStart(12,'0')}.json`, file=path.join(this.directory,name);
      const handle=await fs.open(`${file}.tmp`,'w',0o600);
      try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(`${file}.tmp`,file);
      const dirHandle=await fs.open(this.directory,'r');
      try {await dirHandle.sync();} finally {await dirHandle.close();}
      this.pending.set(name,record); this.metrics.accepted++; this.pump();
    });
    this.serial=operation.catch(()=>{}); return operation;
  }
  pump() {
    if (this.closed) return;
    for (const [name,record] of this.pending) {
      if (this.active.size>=this.concurrency) break;
      if (this.active.has(name) || record.nextAttempt>Date.now()) continue;
      this.active.add(name); void this.deliver(name,record).finally(()=>{this.active.delete(name);this.notifyIdle();this.pump();});
    }
  }
  async deliver(name, record) {
    try {
      // Requests inside a record remain ordered; multiple records can be in flight.
      for (const event of record.events) {
        const response=await this.fetchImpl(this.endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.token}`},body:JSON.stringify(event),signal:AbortSignal.timeout(this.timeoutMs)});
        const body=await response.json().catch(()=>null);
        if (![200,201].includes(response.status) || body?.data?.persisted!==true || body?.data?.eventId!==event.eventId) {
          if ([400,401,403,409,413].includes(response.status)) {
            await fs.rename(path.join(this.directory,name),path.join(this.directory,'quarantine',name));
            this.pending.delete(name);this.failedRecords.delete(name); this.metrics.quarantined++; this.metrics.lastError=`HTTP ${response.status}: ${body?.error?.message ?? 'invalid acknowledgement'}`;
            this.emit('fault',new Error(this.metrics.lastError)); return;
          }
          throw new Error(`Intake HTTP ${response.status}; no durable acknowledgement`);
        }
      }
      // Archive completed records: delivery never erases original raw evidence.
      await fs.mkdir(path.join(this.directory,'delivered'),{recursive:true});
      await fs.rename(path.join(this.directory,name),path.join(this.directory,'delivered',name));
      this.pending.delete(name);this.failedRecords.delete(name);this.lastSuccessfulDeliveryAt=new Date().toISOString(); this.metrics.delivered+=record.events.length;
    } catch (error) {
      this.failedRecords.add(name);this.metrics.retries++; this.metrics.lastError=error.message; record.nextAttempt=Date.now()+this.retryMs;
    }
  }
  notifyIdle() { if (!this.pending.size && !this.active.size) for (const resolve of this.waiters.splice(0)) resolve(); }
  async idle(timeoutMs=5000) {
    await this.serial;
    if (!this.pending.size && !this.active.size) return;
    let timer;
    try { await Promise.race([new Promise(resolve=>this.waiters.push(resolve)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Outbox drain timed out')),timeoutMs);})]); }
    finally { clearTimeout(timer); }
  }
  async close() { this.closed=true; clearInterval(this.timer); await this.serial; while(this.active.size) await new Promise(resolve=>setTimeout(resolve,10)); }
}
module.exports={Outbox};
