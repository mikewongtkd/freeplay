'use strict';
// Dedicated SQLite connection: lock waits and commits never block camera ingestion's JS loop.
const {parentPort,workerData} = require('node:worker_threads');
const fs = require('node:fs');
const {DatabaseSync} = require('node:sqlite');
let db;
try {
  db=new DatabaseSync(workerData.dbPath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=100;');
  db.exec(fs.readFileSync(workerData.schemaPath,'utf8'));
  parentPort.postMessage({ready:true});
} catch(error) { parentPort.postMessage({fatal:error.message}); }
parentPort.on('message',({id,operation,data})=>{
  try {
    let result;
    if(operation==='insert') {
      const existing=db.prepare('SELECT cursor,payload_json,accepted_at_epoch_us FROM pssel_events WHERE event_id=?').get(data.event.eventId);
      if(existing) {
        if(existing.payload_json!==data.payload) throw Object.assign(new Error('This event ID already identifies different content'),{status:409,code:'event_id_conflict'});
        result={cursor:String(existing.cursor),duplicate:true,acceptedAtEpochUs:existing.accepted_at_epoch_us};
      } else {
        const identity=db.prepare('SELECT event_id FROM pssel_events WHERE capture_id=? AND record_sequence=? AND event_index=?').get(data.event.captureId,data.event.recordSequence,data.event.eventIndex);
        if(identity)throw Object.assign(new Error('Receipt identity already belongs to another event ID'),{status:409,code:'event_id_conflict'});
        parentPort.postMessage({id,prepared:true});
        const e=data.event, acceptedAtEpochUs=String(BigInt(Date.now())*1000n);
        const inserted=db.prepare(`INSERT INTO pssel_events(event_id,ring,source_id,mapping_version,capture_id,record_sequence,event_index,match_number,round_number,source_match_id,match_episode_id,received_at_epoch_us,accepted_at_epoch_us,event_type,payload_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(e.eventId,e.ring,e.sourceId,e.mappingVersion,e.captureId,e.recordSequence,e.eventIndex,e.matchNumber,e.round,e.sourceMatchId,e.matchEpisodeId,e.receivedAtEpochUs,acceptedAtEpochUs,e.type,data.payload);
        result={cursor:String(inserted.lastInsertRowid),duplicate:false,acceptedAtEpochUs};
      }
    } else if(operation==='history') {
      const clauses=['ring = ?','cursor > ?'],params=[data.ring,data.after];
      for(const [key,column] of [['match','match_number'],['round','round_number'],['sourceMatchId','source_match_id'],['matchEpisodeId','match_episode_id']]) if(data[key]!==null) {clauses.push(`${column} = ?`);params.push(data[key]);}
      params.push(data.limit);
      result=db.prepare(`SELECT cursor,payload_json,accepted_at_epoch_us FROM pssel_events WHERE ${clauses.join(' AND ')} ORDER BY cursor LIMIT ?`).all(...params).map(row=>({event:JSON.parse(row.payload_json),cursor:String(row.cursor),acceptedAtEpochUs:row.accepted_at_epoch_us}));
    } else if(operation==='status') result=db.prepare('SELECT COUNT(*) AS events,MAX(cursor) AS latestCursor FROM pssel_events').get();
    else throw new Error('Unknown persistence operation');
    parentPort.postMessage({id,result});
  } catch(error) {parentPort.postMessage({id,error:{message:error.message,status:error.status??503,code:error.code==='event_id_conflict'?error.code:'pssel_storage_error'}});}
});
