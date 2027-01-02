'use strict';
const {simulationConfig,sourceForRing}=require('./config');
const {SimulationCatalog}=require('./catalog');
class SimulationService {
  constructor({config={},configDir,catalog=null,now=Date.now}={}) {
    this.settings=simulationConfig(config,configDir);this.now=now;this.clients=new Set();this.rejections=new Map();this.sequence=0;
    this.catalog=catalog??new SimulationCatalog({root:this.settings.root,probe:config.simulatedFfprobe||'ffprobe'});
    this.preparing=this.settings.active;this.ready=this.preflight().finally(()=>{this.preparing=false;for(const client of this.clients)this.write(client,{type:'simulation-status'});});
  }
  async preflight() {
    this.reports=[];
    if(!this.settings.active)return;
    for(const [index,source] of this.settings.sources.entries()){
      if(this.settings.errors.some(error=>error.index===index)||this.reports.some(report=>report.source===source))continue;
      this.reports.push(await this.catalog.inspect(source));
    }
  }
  async status(ring) {
    const source=sourceForRing(this.settings,ring);
    return {mode:this.settings.mode,active:this.settings.active,playbackReady:false,preparing:this.preparing,ring,source,
      writesBlocked:this.settings.active,configurationErrors:this.settings.errors,catalog:this.reports,
      blockers:this.settings.active?['Simulated playback and training writes remain disabled until the curated media layout and database provenance are implemented and verified.']:[]};
  }
  reject(ring=null,camera=null) {
    const key=ring??'unknown',now=this.now();
    if(this.rejections.has(key)&&now-this.rejections.get(key).at<10000)return;
    const notification={type:'simulation-camera-rejected',id:++this.sequence,ring,camera,serverTimestamp:now/1000,
      message:`Real camera connection rejected${ring?` for Ring ${ring}`:''}: simulated-camera mode is enabled.`};
    this.rejections.set(key,{at:now,notification});
    while(this.rejections.size>64)this.rejections.delete(this.rejections.keys().next().value);
    for(const client of this.clients)if(ring===null||client.ring===ring)this.write(client,notification);
  }
  write(client,message) {
    if(client.res.writableLength>65536){client.res.destroy();return;}
    client.res.write(`data: ${JSON.stringify(message)}\n\n`);
  }
  events(req,res,ring) {
    if(this.clients.size>=64){res.writeHead(503);res.end();return;}
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','X-Accel-Buffering':'no'});
    res.write(': simulation diagnostics\n\n');const client={res,ring};this.clients.add(client);this.write(client,{type:'simulation-status'});
    for(const {at,notification} of this.rejections.values())if(this.now()-at<10000&&(notification.ring===null||notification.ring===ring))this.write(client,notification);
    const timer=setInterval(()=>{if(res.writableLength>65536)res.destroy();else res.write(': heartbeat\n\n');},15000);timer.unref();
    res.on('close',()=>{clearInterval(timer);this.clients.delete(client);});
  }
  close(){for(const client of this.clients)client.res.end();this.clients.clear();}
}
module.exports={SimulationService};
