#!/usr/bin/env node
'use strict';

const fs=require('fs'),path=require('path'),http=require('http'),os=require('os'),{EventEmitter}=require('events');

const configPath=path.join(__dirname,'config.json');
if(!fs.existsSync(configPath)) {
  try {
    fs.copyFileSync(path.join(__dirname,'config-default.json'),configPath,fs.constants.COPYFILE_EXCL);
  } catch(err) {
    if(err.code!=='EEXIST') throw err;
  }
}
const {fpConf}=require(configPath);
const {createClock}=require('./timezone');
const timezone=fpConf.timezone ?? require('./config-default.json').fpConf.timezone ?? 'UTC';
const clock=createClock(timezone);

const WebSocket=require('ws'),Database=require('better-sqlite3');
const protocol=require('./protocol');
const {parseFpv1Binary,validateHello,sequenceDelta,BUFFER_FLAG_KEY_FRAME,BUFFER_FLAG_CODEC_CONFIG,BUFFER_FLAG_END_OF_STREAM,ProtocolError}=protocol;
const {GopBuilder,GopReplayCache}=require('./gop');
const {extractConfig,CodecConfigTracker,FragmentedMp4Recorder}=require('./recorder');
const {ReplayService}=require('./replay-service');
const {SimulationService}=require('./simulation/service');
const {createTestManager}=require('./test/test-manager');

const ROOT=path.resolve(__dirname,fpConf.root||'..');
const DATA_DIR=path.resolve(fpConf.dataDir||'/data');
const VIDEO_DIR=path.resolve(fpConf.videoDir||path.join(DATA_DIR,'video'));
const DB_PATH=path.resolve(fpConf.db||path.join(DATA_DIR,'freeplay.db'));
const SCHEMA_DIR=path.resolve(fpConf.schemaDir||path.join(ROOT,'deploy','db'));
const SCHEMA_PATH=path.join(SCHEMA_DIR,'schema.sql');
const PORT=fpConf.port;
fs.mkdirSync(VIDEO_DIR,{recursive:true});

const db=new Database(DB_PATH); db.pragma('busy_timeout=5000'); db.pragma('journal_mode=WAL');
// Non-destructive migration for databases created by the original prototype.
const migrations={cameras:{ring:'INTEGER',camera:'INTEGER',device:'TEXT',manufacturer:'TEXT',android_version:'TEXT',app_version:'TEXT',encoder:'TEXT',width:'INTEGER',height:'INTEGER',fps:'REAL',bitrate:'INTEGER',keyframe_interval:'REAL',last_seen_at:'TEXT'},sessions:{stream_id:'TEXT',started_at:'TEXT',ended_at:'TEXT',remote_address:'TEXT',codec:'TEXT',width:'INTEGER',height:'INTEGER',fps:'REAL',bitrate:'INTEGER',keyframe_interval:'REAL',encoder:'TEXT',codec_config_version:'INTEGER NOT NULL DEFAULT 0',disconnect_reason:'TEXT'},statistics:{session_id:'INTEGER',sample_time:'TEXT',bitrate_bps:'INTEGER NOT NULL DEFAULT 0',bytes_received:'INTEGER NOT NULL DEFAULT 0',buffers_received:'INTEGER NOT NULL DEFAULT 0',codec_config_buffers:'INTEGER NOT NULL DEFAULT 0',sequence_gaps:'INTEGER NOT NULL DEFAULT 0',estimated_missing_buffers:'INTEGER NOT NULL DEFAULT 0',ram_cache_seconds:'REAL NOT NULL DEFAULT 0',ram_cache_bytes:'INTEGER NOT NULL DEFAULT 0'},events:{ring:'INTEGER',event_time_epoch_us:'INTEGER',pre_roll_ms:'INTEGER NOT NULL DEFAULT 8000',post_roll_ms:'INTEGER NOT NULL DEFAULT 4000',label:'TEXT',notes:'TEXT',created_at:'TEXT'},ivr_matches:{referee:'TEXT',review_jury:'TEXT'}};
for(const [table,columns] of Object.entries(migrations)) { const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table); if(!exists)continue; const have=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(x=>x.name)); for(const [name,type] of Object.entries(columns)) if(!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`); }
db.exec(fs.readFileSync(SCHEMA_PATH,'utf8')); db.pragma('foreign_keys=ON');
require('./match-schema').requireMatchPairSchema(db);

const cfgStmt=db.prepare('SELECT value FROM configuration WHERE key=?');
function cfg(key,fallback){const r=cfgStmt.get(key);return r==null?fallback:r.value;}
const config={maxRings:Number(cfg('max_rings',14)),camerasPerRing:Number(cfg('cameras_per_ring',3)),ramSeconds:Number(process.env.FREEPLAY_RAM_REPLAY_SECONDS||cfg('ram_replay_seconds',60)),ramBytes:Number(cfg('ram_replay_max_bytes',67108864)),fileSeconds:Number(process.env.FREEPLAY_FILE_SECONDS||cfg('record_file_seconds',60)),statsSeconds:Number(cfg('stats_flush_seconds',1)),staleSeconds:Number(cfg('stale_socket_seconds',15)),requestKeyframe:String(cfg('request_keyframe_on_connect','1'))!=='0'};
const sql={
 upsertCamera:db.prepare(`INSERT INTO cameras(stream_id,ring_no,camera_no,device_model,resolution,fps_target,bitrate_target,ring,camera,device,manufacturer,android_version,app_version,encoder,codec,width,height,fps,bitrate,keyframe_interval,last_seen_at,created_at,updated_at) VALUES (@streamId,@ring,@camera,@device,@resolution,@fps,@bitrate,@ring,@camera,@device,@manufacturer,@androidVersion,@appVersion,@encoder,@codec,@width,@height,@fps,@bitrate,@keyframeInterval,@now,@now,@now) ON CONFLICT(stream_id) DO UPDATE SET ring_no=excluded.ring_no,camera_no=excluded.camera_no,device_model=excluded.device_model,resolution=excluded.resolution,fps_target=excluded.fps_target,bitrate_target=excluded.bitrate_target,ring=excluded.ring,camera=excluded.camera,device=excluded.device,manufacturer=excluded.manufacturer,android_version=excluded.android_version,app_version=excluded.app_version,encoder=excluded.encoder,codec=excluded.codec,width=excluded.width,height=excluded.height,fps=excluded.fps,bitrate=excluded.bitrate,keyframe_interval=excluded.keyframe_interval,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at`),
 camera:db.prepare('SELECT * FROM cameras WHERE stream_id=?'),
 session:db.prepare(`INSERT INTO sessions(camera_id,stream_id,start_time,started_at,remote_address,codec,width,height,fps,bitrate,keyframe_interval,encoder) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`),
 closeSession:db.prepare(`UPDATE sessions SET end_time=?,ended_at=?,bytes_total=?,frames_total=?,dropped_total=?,keyframes_total=?,codec_config_version=?,disconnect_reason=? WHERE id=?`),
 stats:db.prepare(`INSERT INTO statistics(camera_id,session_id,ts,sample_time,fps,bitrate,bitrate_bps,frames,dropped,bytes,keyframes,bytes_received,buffers_received,codec_config_buffers,sequence_gaps,estimated_missing_buffers,ram_cache_seconds,ram_cache_bytes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
 openFile:db.prepare(`INSERT INTO files(camera_id,session_id,path,started_at,start_pts_us,codec_config_version,byte_size) VALUES (?,?,?,?,?,?,?)`),
 updateFile:db.prepare(`UPDATE files SET byte_size=?,gop_count=gop_count+1,end_pts_us=? WHERE id=?`),
 closeFile:db.prepare(`UPDATE files SET ended_at=?,end_pts_us=COALESCE(?,end_pts_us),byte_size=?,complete=1 WHERE id=?`),
 gop:db.prepare(`INSERT INTO gop_index(camera_id,session_id,file_id,start_time_epoch_us,end_time_epoch_us,start_pts_us,end_pts_us,keyframe_pts_us,sequence_start,sequence_end,byte_size,buffer_count,file_offset,file_length,complete,sequence_gap_count,estimated_missing_buffers) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
 ,codecConfig:db.prepare(`INSERT INTO codec_configurations(camera_id,session_id,version,received_at,pts_us,sps,pps,avcc) VALUES (?,?,?,?,?,?,?,?)`)
};

const liveStreams=new Map(); const metrics={acceptedStreams:0,rejectedStreams:0,totalBytesReceived:0,protocolErrors:0,databaseHealthy:true,writerErrors:0};
const ingestEvents=new EventEmitter();ingestEvents.setMaxListeners(25);
function iso(){return clock.format();} function epochUs(){return BigInt(Date.now())*1000n;} function send(ws,o){if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(o));}
function safeDb(fn){try{return fn();}catch(e){metrics.databaseHealthy=false;console.error(JSON.stringify({timestamp:iso(),event:'database_error',error:e.message}));return null;}}
function requestKeyframe(state,reason){const now=Date.now();if(now-(state.lastKeyframeRequest||0)<1000)return;state.lastKeyframeRequest=now;send(state.socket,{type:'request_keyframe',reason});}
function acceptCodecConfig(state,next,ptsUs,source) {
 if(!next)return false;
 if(state.codecConfig&&state.codecConfig.avcC.equals(next.avcC))return true;
 finalizeGop(state,state.gop.finalize(false));state.recorder.close();state.codecConfig=next;state.codecConfigVersion++;
 state.codecConfigs.set(state.codecConfigVersion,next);
 safeDb(()=>db.transaction(()=>{db.prepare('UPDATE sessions SET codec_config_version=? WHERE id=?').run(state.codecConfigVersion,state.sessionId);sql.codecConfig.run(state.cameraId,state.sessionId,state.codecConfigVersion,iso(),String(ptsUs),next.sps,next.pps,next.avcC);})());
 ingestEvents.emit('test:observation',{type:'codec-config',streamId:state.streamId,ring:state.hello.ring,ptsUs:String(ptsUs),version:state.codecConfigVersion,source});requestKeyframe(state,'codec_config_changed');return true;
}

function finalizeGop(state,gop) {
 if(!gop)return; state.cache.add(gop); let fileId=null,offset=null,length=null;
 if(state.codecConfig&&state.writerHealthy){try{state.recorder.codecConfig=state.codecConfig;const result=state.recorder.write(gop);fileId=result.fileId;offset=result.offset;length=result.length;state.activeFile=result.path;}catch(e){state.writerHealthy=false;state.lastError=e.message;metrics.writerErrors++;gop.complete=false;ingestEvents.emit('test:observation',{type:'writer-error',streamId:state.streamId,ring:state.hello.ring,error:e.message});console.error(JSON.stringify({timestamp:iso(),event:'writer_error',streamId:state.streamId,error:e.message}));}}
 safeDb(()=>sql.gop.run(state.cameraId,state.sessionId,fileId,Number(gop.startServerEpochUs),Number(gop.endServerEpochUs),String(gop.startPtsUs),String(gop.endPtsUs),String(gop.keyframePtsUs),gop.sequenceStart,gop.sequenceEnd,gop.byteLength,gop.encodedBufferCount,offset,length,gop.complete?1:0,gop.sequenceGapCount,gop.estimatedMissingBuffers));
 ingestEvents.emit('test:observation',{type:'gop',streamId:state.streamId,ring:state.hello.ring,durationMs:Number(gop.endPtsUs-gop.startPtsUs)/1000,complete:gop.complete,buffers:gop.encodedBufferCount,bytes:gop.byteLength});
}
function liveView(s){const c=s.cache.getStats();return {streamId:s.streamId,stream_id:s.streamId,ring:s.hello.ring,camera:s.hello.camera,connected:true,healthy:s.writerHealthy&&!s.lastError,device:s.hello.device,device_model:s.hello.device,manufacturer:s.hello.manufacturer,encoder:s.hello.encoder,resolution:`${s.hello.width}x${s.hello.height}`,fpsTarget:s.hello.fps,fps_target:s.hello.fps,fps:s.measuredFps,bitrateTarget:s.hello.bitrate,bitrate_target:s.hello.bitrate,bitrate:s.measuredBitrate,bytes:s.bytes,buffers:s.buffers,frames:s.buffers,keyframes:s.keyframes,codecConfigVersion:s.codecConfigVersion,codecConfigReady:!!s.codecConfig,sequenceGaps:s.sequenceGaps,dropped:s.missing,lastSequence:s.lastSequence,ramCacheSeconds:c.seconds,ramCacheBytes:c.bytes,currentGopBuffers:s.gop.current?.encodedBufferCount||0,recording:s.writerHealthy&&!!s.activeFile,currentFile:s.activeFile,sessionId:s.sessionId,uptimeSeconds:Math.floor((Date.now()-s.connectedAt)/1000),uptime_seconds:Math.floor((Date.now()-s.connectedAt)/1000),lastMessageAt:clock.format(s.lastMessageAt),last_frame_ms:Date.now()-s.lastMessageAt,lastError:s.lastError,peer:s.peer,status:s.status};}

const testManager=createTestManager({clock,db,liveStreams,protocol,recorder:{extractConfig,CodecConfigTracker,FragmentedMp4Recorder},replayCache:GopReplayCache,config,metrics,events:ingestEvents,root:ROOT,dbPath:DB_PATH,videoDir:VIDEO_DIR,testMode:process.env.FREEPLAY_TEST_MODE==='1'});
const replayService=new ReplayService({db,liveStreams,root:ROOT,videoDir:VIDEO_DIR,camerasPerRing:config.camerasPerRing});
const simulation=new SimulationService({config:fpConf,configDir:__dirname});
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 if(u.pathname.startsWith('/api/ivr/v1/simulation')){
  res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Cache-Control','no-store');
  const ring=Number(u.searchParams.get('ring')||1);
  if(!Number.isInteger(ring)||ring<1||ring>config.maxRings){res.writeHead(400,{'Content-Type':'application/json'});return res.end(JSON.stringify({ok:false,error:{code:'invalid_ring',message:'Invalid ring.'}}));}
  if(req.method==='GET'&&u.pathname==='/api/ivr/v1/simulation/events')return simulation.events(req,res,ring);
  if(req.method==='GET'&&u.pathname==='/api/ivr/v1/simulation'){void simulation.status(ring).then(data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,data}));});return;}
 }
 if(simulation.settings.active && (u.pathname.startsWith('/api/ivr/v1/')||u.pathname==='/api/replay'||u.pathname.startsWith('/api/tests'))){
  res.writeHead(503,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'});return res.end(JSON.stringify({ok:false,error:{code:'simulation_not_ready',message:'Simulated camera media is not ready. Live recordings are not available in simulated-camera mode.'}}));
 }
 if(u.pathname.startsWith('/api/ivr/v1/')){void replayService.handle(req,res,u);return;}
 res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
 if(req.url.startsWith('/api/tests')){void testManager.handleHttp(req,res);return;}
 if(req.method==='GET'&&req.url==='/health'){let free=null;try{free=fs.statfsSync(VIDEO_DIR).bavail*fs.statfsSync(VIDEO_DIR).bsize;}catch(_){} const cacheBytes=[...liveStreams.values()].reduce((n,s)=>n+s.cache.bytes,0);return res.end(JSON.stringify({ok:metrics.databaseHealthy&&metrics.writerErrors===0,service:'freeplay',version:1,timezone,activeStreams:liveStreams.size,uptimeSeconds:Math.floor(process.uptime()),...metrics,aggregateBitrate:[...liveStreams.values()].reduce((n,s)=>n+s.measuredBitrate,0),ramReplayCacheBytes:cacheBytes,diskFreeBytes:free,hostname:os.hostname()}));}
 if(req.method==='GET'&&req.url==='/api/live')return res.end(JSON.stringify({ok:true,timezone,updatedAt:iso(),mode:simulation.settings.mode,streams:simulation.settings.active?[]:[...liveStreams.values()].map(liveView)}));
 if(req.method==='GET'&&u.pathname==='/api/replay'){const ring=Number(u.searchParams.get('ring')),time=BigInt(u.searchParams.get('time')||Date.now()*1000),before=Number(u.searchParams.get('before')||8),after=Number(u.searchParams.get('after')||4),start=time-BigInt(Math.round(before*1e6)),end=time+BigInt(Math.round(after*1e6));const cameras=[];for(let camera=1;camera<=config.camerasPerRing;camera++){const id=`ring${ring}_cam${camera}`,s=liveStreams.get(id),gops=s?s.cache.query(start,end):[];cameras.push({streamId:id,source:gops.length?'ram':'disk',available:gops.length>0,startTimeEpochUs:gops.length?String(gops[0].startServerEpochUs):null,endTimeEpochUs:gops.length?String(gops[gops.length-1].endServerEpochUs):null,fragments:gops.map(g=>({startTimeEpochUs:String(g.startServerEpochUs),endTimeEpochUs:String(g.endServerEpochUs),complete:g.complete,sequenceGapCount:g.sequenceGapCount,estimatedMissingBuffers:g.estimatedMissingBuffers}))});}return res.end(JSON.stringify({ok:true,ring,requestedTimeEpochUs:String(time),beforeSeconds:before,afterSeconds:after,cameras}));}
 res.statusCode=404;res.end(JSON.stringify({ok:false,error:{code:'not_found',message:'Not found'}}));
});
const wss=new WebSocket.Server({server,maxPayload:32*1024*1024});
wss.on('connection',(ws,req)=>{let state=null;ws.isAlive=true;ws.on('pong',()=>{ws.isAlive=true;if(state)state.lastPongAt=Date.now();});
 // console.log( JSON.stringify({timestamp:iso(),event:'stream_connected',peer:req.socket.remoteAddress,headers:req.headers})); // MW
 ws.on('message',async (data,isBinary)=>{
  if(state?.isThrottled) await new Promise(r=>setTimeout(r,100));
  try{
  if(!state){if(isBinary)throw new ProtocolError('hello_required','Binary video is not accepted before hello');let parsed;try{parsed=JSON.parse(data.toString('utf8'));}catch(_){throw new ProtocolError('invalid_json','Control message is not valid JSON');}if(simulation.settings.active){
    const ring=Number.isInteger(parsed?.ring)&&parsed.ring>0&&parsed.ring<=config.maxRings?parsed.ring:null;
    const camera=Number.isInteger(parsed?.camera)?parsed.camera:null;simulation.reject(ring,camera);metrics.rejectedStreams++;
    send(ws,{type:'hello_ack',accepted:false,reason:'simulated_camera_mode',message:'Real camera connections are disabled in simulated-camera mode.'});
    return ws.close(1008,'simulated_camera_mode');
   }
   const hello=validateHello(parsed,config);if(liveStreams.has(hello.streamId)){metrics.rejectedStreams++;send(ws,{type:'hello_ack',accepted:false,reason:'duplicate_stream'});return setTimeout(()=>ws.close(1008,'duplicate_stream'),100);}
   const now=iso();safeDb(()=>sql.upsertCamera.run({...hello,resolution:`${hello.width}x${hello.height}`,now}));const camera=sql.camera.get(hello.streamId);if(!camera)throw new Error('Unable to register camera');const session=safeDb(()=>sql.session.run(camera.id,hello.streamId,now,now,req.socket.remoteAddress||'',hello.codec,hello.width,hello.height,hello.fps,hello.bitrate,hello.keyframeInterval,hello.encoder));if(!session)throw new Error('Unable to create session');
   state={socket:ws,streamId:hello.streamId,hello,cameraId:camera.id,sessionId:Number(session.lastInsertRowid),peer:req.socket.remoteAddress,connectedAt:Date.now(),lastMessageAt:Date.now(),lastPongAt:Date.now(),lastSequence:null,buffers:0,bytes:0,keyframes:0,codecConfigBuffers:0,codecConfig:null,codecConfigs:new Map(),codecConfigTracker:new CodecConfigTracker(),codecConfigVersion:0,sequenceGaps:0,missing:0,gop:new GopBuilder(hello.streamId),cache:new GopReplayCache(config.ramSeconds,config.ramBytes),writerHealthy:true,activeFile:null,lastError:null,status:null,measuredFps:0,measuredBitrate:0,sampleAt:Date.now(),sampleBuffers:0,sampleBytes:0};
   state.recorder=new FragmentedMp4Recorder({videoDir:VIDEO_DIR,clock,hello,fileSeconds:config.fileSeconds,onOpen:(file,gop,size)=>{const rel=path.relative(ROOT,file);const x=sql.openFile.run(state.cameraId,state.sessionId,rel,iso(),String(gop.startPtsUs),state.codecConfigVersion,size);ingestEvents.emit('test:observation',{type:'file-open',streamId:state.streamId,ring:hello.ring,file:rel});return Number(x.lastInsertRowid);},onFragment:(id,gop,o,l,size)=>sql.updateFile.run(size,String(gop.endPtsUs),id),onClose:(id,gop,size)=>{sql.closeFile.run(iso(),gop?String(gop.endPtsUs):null,size,id);ingestEvents.emit('test:observation',{type:'file-close',streamId:state.streamId,ring:hello.ring,fileId:id,size});}});
   liveStreams.set(state.streamId,state);metrics.acceptedStreams++;ingestEvents.emit('test:observation',{type:'hello',streamId:state.streamId,ring:hello.ring,sessionId:state.sessionId});send(ws,{type:'hello_ack',accepted:true,streamId:state.streamId,serverTime:Date.now()/1000});if(config.requestKeyframe)requestKeyframe(state,'connect');console.log(JSON.stringify({timestamp:iso(),event:'hello_accepted',streamId:state.streamId,peer:state.peer}));return;
  }
  state.lastMessageAt=Date.now();
  if(!isBinary){let msg;try{msg=JSON.parse(data.toString('utf8'));}catch(_){throw new ProtocolError('invalid_json','Control message is not valid JSON');}if(msg.type==='ping')return send(ws,{type:'pong',id:msg.id});if(msg.type==='pong'){state.lastPongAt=Date.now();return;}if(msg.type==='status'){state.status=msg;ingestEvents.emit('test:observation',{type:'status',streamId:state.streamId,ring:state.hello.ring,status:msg});return;}throw new ProtocolError('unknown_message','Unknown control message type');}
  const received={epochUs:epochUs(),monotonicNs:process.hrtime.bigint()},frame=parseFpv1Binary(Buffer.from(data));state.buffers++;state.bytes+=frame.payloadLength;metrics.totalBytesReceived+=frame.payloadLength;
  ingestEvents.emit('test:observation',{type:'binary',streamId:state.streamId,ring:state.hello.ring,ptsUs:String(frame.ptsUs),sequence:frame.sequence,flags:frame.flags,tabletTimestampNs:String(frame.tabletTimestampNs),serverReceiveEpochUs:String(received.epochUs),serverReceiveMonotonicNs:String(received.monotonicNs)});
  let missing=0;if(state.lastSequence!==null){const delta=sequenceDelta(state.lastSequence,frame.sequence);if(delta!==1){state.sequenceGaps++;missing=delta===0?0:delta-1;state.missing+=missing;ingestEvents.emit('test:observation',{type:'sequence-gap',streamId:state.streamId,ring:state.hello.ring,missing,previous:state.lastSequence,current:frame.sequence});requestKeyframe(state,'sequence_gap');}}state.lastSequence=frame.sequence;
  const discoveredConfig=state.codecConfigTracker.add(frame.payload);
  if(frame.flags&BUFFER_FLAG_CODEC_CONFIG){state.codecConfigBuffers++;acceptCodecConfig(state,discoveredConfig,frame.ptsUs,'codec_config_flag');if(!discoveredConfig)ingestEvents.emit('test:observation',{type:'codec-config-partial',streamId:state.streamId,ring:state.hello.ring,ptsUs:String(frame.ptsUs)});return;}
  acceptCodecConfig(state,discoveredConfig,frame.ptsUs,'in_band_parameter_sets');
  if(frame.flags&BUFFER_FLAG_KEY_FRAME){state.keyframes++;ingestEvents.emit('test:observation',{type:'keyframe',streamId:state.streamId,ring:state.hello.ring,ptsUs:String(frame.ptsUs)});}const result=state.gop.add(frame,received,state.codecConfigVersion,missing);finalizeGop(state,result.finalized);if(!result.accepted)requestKeyframe(state,'waiting_for_keyframe');if(frame.flags&BUFFER_FLAG_END_OF_STREAM){finalizeGop(state,state.gop.finalize(true));ws.close(1000,'end_of_stream');}
 }catch(e){metrics.protocolErrors++;if(state){state.lastError=e.message;}console.warn(JSON.stringify({timestamp:iso(),event:'protocol_error',streamId:state?.streamId,code:e.code||'internal_error',error:e.message}));send(ws,{type:'error',error:{code:e.code||'internal_error',message:e.message}});if(!state||['invalid_magic','frame_too_short','payload_length_mismatch','hello_required'].includes(e.code))ws.close(1008,e.code||'protocol_error');}});
 ws.on('close',(code,reason)=>{if(!state)return;finalizeGop(state,state.gop.finalize(false));try{state.recorder.close();}catch(e){state.lastError=e.message;}const why=reason.toString()||`websocket_${code}`;safeDb(()=>sql.closeSession.run(iso(),iso(),state.bytes,state.buffers,state.missing,state.keyframes,state.codecConfigVersion,why,state.sessionId));ingestEvents.emit('test:observation',{type:'disconnect',streamId:state.streamId,ring:state.hello.ring,reason:why});if(liveStreams.get(state.streamId)===state)liveStreams.delete(state.streamId);console.log(JSON.stringify({timestamp:iso(),event:'stream_disconnected',streamId:state.streamId,reason:why}));});
});

const statsTimer=setInterval(()=>{const now=Date.now(),snapshot={};for(const s of liveStreams.values()){const seconds=Math.max((now-s.sampleAt)/1000,.001),dbuf=s.buffers-s.sampleBuffers,dbytes=s.bytes-s.sampleBytes;s.measuredFps=dbuf/seconds;s.measuredBitrate=Math.round(dbytes*8/seconds);s.sampleAt=now;s.sampleBuffers=s.buffers;s.sampleBytes=s.bytes;const c=s.cache.getStats();safeDb(()=>sql.stats.run(s.cameraId,s.sessionId,iso(),iso(),s.measuredFps,s.measuredBitrate,s.measuredBitrate,s.buffers,s.missing,s.bytes,s.keyframes,s.bytes,s.buffers,s.codecConfigBuffers,s.sequenceGaps,s.missing,c.seconds,c.bytes));snapshot[s.streamId]=liveView(s);}try{fs.writeFileSync(path.join(DATA_DIR,'live-status.json'),JSON.stringify({updated_at:iso(),timezone,cameras:snapshot},null,2));}catch(e){console.error(JSON.stringify({timestamp:iso(),event:'status_write_error',error:e.message}));}},config.statsSeconds*1000);statsTimer.unref();
const heartbeat=setInterval(()=>{for(const ws of wss.clients){const s=[...liveStreams.values()].find(x=>x.socket===ws);if(ws.isAlive===false||(s&&Date.now()-s.lastMessageAt>config.staleSeconds*1000)){ws.terminate();continue;}ws.isAlive=false;ws.ping();}},Math.min(5000,config.staleSeconds*500));heartbeat.unref();
let shuttingDown=false;function shutdown(signal){if(shuttingDown)return;shuttingDown=true;console.log(JSON.stringify({timestamp:iso(),event:'shutdown',signal}));clearInterval(statsTimer);clearInterval(heartbeat);simulation.close();wss.close();for(const s of liveStreams.values())s.socket.close(1001,'server_shutdown');server.close(()=>{try{db.close();}finally{process.exit(0);}});setTimeout(()=>process.exit(1),5000).unref();}process.on('SIGINT',()=>shutdown('SIGINT'));process.on('SIGTERM',()=>shutdown('SIGTERM'));
server.listen(PORT,'0.0.0.0',()=>console.log(JSON.stringify({timestamp:iso(),event:'server_start',port:PORT,database:DB_PATH,videoDir:VIDEO_DIR})));

module.exports={server,wss,liveStreams,testManager,ingestEvents,replayService,simulation};
