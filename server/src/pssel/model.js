'use strict';

const crypto = require('node:crypto');
const {isIP} = require('node:net');
const TYPES = new Set(['match.loading','match.context','match.ready','round.selected','round.started','round.resumed','round.paused','round.ended','round.clock',
  'break.started','break.clock','break.stopped','break.ended','points.awarded','hit.observed','score.snapshot','score.adjusted','penalty.snapshot','superiority.snapshot',
  'round.result','round.statistics','round.resultConfirmed','round.decisionInferred','match.result','event.correlated','source.diagnostic','source.announced',
  'injury.started','injury.clock','injury.stopped','injury.ended','ivr.requested','ivr.accepted','ivr.rejected','ivr.finished']);
const normalizeAddress = address => address.startsWith('::ffff:') && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
const epochUs = () => String(BigInt(Date.now())*1000n);
const canonical = value => JSON.stringify(sort(value));
function sort(value) {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key=>[key,sort(value[key])]));
  return value;
}
function validateBindings(bindings) {
  const currentIPs=new Set(), currentRings=new Set(), versions=new Set();
  for (const b of bindings) {
    if (!b || typeof b.sourceId !== 'string' || !b.sourceId || !isIP(b.address) || !Number.isInteger(b.ring) || b.ring<1 || b.ring>14 || (typeof b.mappingVersion!=='string' || !/^[1-9]\d*$/.test(b.mappingVersion))) throw new Error('Invalid PSSEL source binding');
    const key=`${b.sourceId}:${b.mappingVersion}`;
    if (versions.has(key)) throw new Error('Duplicate PSSEL binding version'); versions.add(key);
    if (b.current !== false) {
      const ip=normalizeAddress(b.address);
      if (currentIPs.has(ip) || currentRings.has(b.ring)) throw new Error('Conflicting current PSSEL source bindings');
      currentIPs.add(ip); currentRings.add(b.ring);
    }
  }
}
function bindingFor(bindings, address) { return bindings.find(b=>b.current !== false && normalizeAddress(b.address)===normalizeAddress(address)) ?? null; }
function validateEvent(e, bindings) {
  const invalid = message => { throw Object.assign(new Error(message),{status:400,code:'invalid_pssel_event'}); };
  if (!e || e.schemaVersion!==1 || !TYPES.has(e.type)) invalid('Unsupported envelope version or event type');
  for (const key of ['eventId','captureId']) if (typeof e[key]!=='string' || !e[key] || e[key].length>256) invalid(`Invalid ${key}`);
  if (typeof e.recordSequence!=='string' || typeof e.receivedAtEpochUs!=='string' || !/^[1-9]\d*$/.test(e.recordSequence) || !/^[1-9]\d*$/.test(e.receivedAtEpochUs) || !Number.isSafeInteger(e.eventIndex) || e.eventIndex<0) invalid('Invalid receipt identity/time');
  if (!['complete','partial','ring_mismatch','unregistered'].includes(e.contextStatus) || !['live','snapshot','unknown'].includes(e.observationMode)) invalid('Invalid context state');
  if (e.matchNumber !== null && (typeof e.matchNumber!=='string' || !e.matchNumber.trim() || e.matchNumber.length>256)) invalid('Invalid matchNumber');
  if (e.sourceMatchId !== null && typeof e.sourceMatchId!=='string') invalid('Invalid sourceMatchId');
  if (e.matchEpisodeId !== null && typeof e.matchEpisodeId!=='string') invalid('Invalid matchEpisodeId');
  if (e.connectionId !== null && typeof e.connectionId!=='string') invalid('Invalid connectionId');
  if (e.clock !== null && (!e.clock || typeof e.clock!=='object' || Array.isArray(e.clock))) invalid('Invalid clock');
  if (e.sourceTimestampEpochUs !== null && !/^[1-9]\d*$/.test(e.sourceTimestampEpochUs)) invalid('Invalid source timestamp');
  if (typeof e.sourceAddress!=='string' || !isIP(e.sourceAddress)) invalid('Invalid source address');
  if (e.round !== null && (!Number.isInteger(e.round) || e.round<1)) invalid('Invalid round');
  if (e.contextStatus==='complete' && (!e.matchNumber || e.round===null)) invalid('Incomplete complete context');
  if (!e.data || typeof e.data!=='object' || Array.isArray(e.data) || !e.raw || typeof e.raw!=='object') invalid('Missing event data/raw provenance');
  if (e.ring===null) {
    if (e.type!=='source.diagnostic' || e.sourceId!==null || e.mappingVersion!==null || e.contextStatus!=='unregistered') invalid('Unregistered source may only submit network diagnostics');
  } else {
    const binding=bindings.find(b=>b.sourceId===e.sourceId && b.mappingVersion===e.mappingVersion && b.ring===e.ring && normalizeAddress(b.address)===normalizeAddress(e.sourceAddress));
    if (!binding) throw Object.assign(new Error('Unknown source binding/version'),{status:409,code:'invalid_source_binding'});
  }
  const d=e.data;
  const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
  const validSide=side=>['chung','hong'].includes(side);
  if(e.type==='match.context') {
    if(d.reportedCourt!==undefined && (!Number.isSafeInteger(d.reportedCourt)||d.reportedCourt<1))invalid('Invalid reported court');
    if(d.athletes!==undefined && (!d.athletes || Object.entries(d.athletes).some(([side,a])=>!validSide(side)||!a||['shortName','displayName','team'].some(k=>typeof a[k]!=='string'))))invalid('Invalid athlete metadata');
  }
  if(e.type==='score.snapshot') {
    if(!['current_round','pending_round','round_matrix'].includes(d.scope))invalid('Invalid score scope');
    if(d.scope==='round_matrix') {
      if(!Array.isArray(d.rounds)||d.rounds.length!==3||d.rounds.some((r,i)=>r.round!==i+1||!nonnegative(r.chung)||!nonnegative(r.hong)))invalid('Invalid score matrix');
    } else if(!d.scores||!nonnegative(d.scores.chung)||!nonnegative(d.scores.hong))invalid('Invalid scores');
  }
  if(e.type==='score.adjusted' && (!validSide(d.side)||!nonnegative(d.previous)||!nonnegative(d.current)||!Number.isSafeInteger(d.delta)||d.current-d.previous!==d.delta))invalid('Invalid score adjustment');
  if(e.type==='penalty.snapshot' && (!d.counts||!nonnegative(d.counts.chung)||!nonnegative(d.counts.hong)||!Array.isArray(d.changes)||typeof d.baselineKnown!=='boolean'))invalid('Invalid penalty counts');
  if(e.type==='superiority.snapshot' && (![0,1,2].includes(d.rawValue)||![true,false,null].includes(d.applicable)))invalid('Invalid superiority');
  if(e.type==='round.selected' && (!Number.isSafeInteger(d.round)||d.round<1||d.round>4||typeof d.changed!=='boolean'))invalid('Invalid selected round');
  if(e.type==='round.result' && (!Array.isArray(d.winnersByRound)||d.winnersByRound.length!==3||d.winnersByRound.some((r,i)=>r.round!==i+1||(r.winnerSide!==null&&!validSide(r.winnerSide)))))invalid('Invalid round winners');
  if(e.type==='round.resultConfirmed' && d.confirmed!==true)invalid('Invalid round confirmation');
  if(e.type==='round.statistics')for(const side of ['chung','hong'])if(!Array.isArray(d[side]?.rawCounts)||d[side].rawCounts.length!==6||!d[side].rawCounts.every(nonnegative))invalid('Invalid round statistics');
  if(['round.clock','round.started','round.resumed','round.paused','round.ended','break.clock','break.started','break.stopped','injury.clock','injury.started','injury.stopped','injury.ended'].includes(e.type)) {
    if(typeof d.display!=='string'||!/^\d+:[0-5]\d$/.test(d.display)||!nonnegative(d.clockSeconds)||![true,false,null].includes(d.running))invalid('Invalid timer');
  }
  if(e.type.startsWith('ivr.') && (!['coach','referee'].includes(d.origin)||![null,-1,0,1].includes(d.wireStatus)||(d.side!==null&&!validSide(d.side))))invalid('Invalid external IVR status');

  if (['points.awarded','hit.observed'].includes(e.type) && !['chung','hong'].includes(d.side)) invalid('Invalid athlete side');
  if (e.type==='points.awarded' && (![1,2,3].includes(d.points) || d.technique!==['punch','body','head'][d.points-1])) invalid('Invalid base award');
  if (e.type==='hit.observed' && (!Number.isInteger(d.hitLevel) || d.hitLevel<1 || d.hitLevel>100)) invalid('Invalid hit level');
  if (e.type==='source.diagnostic' && (typeof d.code!=='string' || typeof d.message!=='string')) invalid('Invalid diagnostic');
  return e;
}
function envelope(session, record, observation, eventIndex) {
  const c=observation.context ?? {}, binding=session.binding;
  const matchNumber=c.matchNumber ?? null, reportedCourt=c.reportedCourt ?? null;
  const numericRing=matchNumber && /^\d{3,}$/.test(matchNumber) ? Number(matchNumber.slice(0,-2)) : null;
  const mismatch=Boolean(binding && ((reportedCourt!==null && reportedCourt!==binding.ring) || (numericRing!==null && numericRing!==binding.ring)));
  const pending=observation.data?.scope==='pending_round'||observation.data?.pendingRound===true;
  const contextStatus=!binding ? 'unregistered' : mismatch ? 'ring_mismatch' : matchNumber && c.round && !pending ? 'complete' : 'partial';
  return {schemaVersion:1,eventId:`${session.captureId}:${record.sequence}:${eventIndex}`,sourceId:binding?.sourceId ?? null,
    sourceAddress:session.address,mappingVersion:binding?.mappingVersion ?? null,captureId:session.captureId,connectionId:session.connectionId,
    recordSequence:String(record.sequence),eventIndex,ring:binding?.ring ?? null,matchNumber,round:pending ? null : c.round ?? null,
    matchEpisodeId:c.matchEpisodeId ? `${session.captureId}:${c.matchEpisodeId}` : null,sourceMatchId:c.sourceMatchId ?? null,
    observationMode:c.observationMode ?? 'unknown',contextStatus,type:observation.type,receivedAtEpochUs:record.receivedAtEpochUs,sourceTimestampEpochUs:null,
    clock:c.clock ?? null,data:observation.data,raw:{recordId:`${session.captureId}:${record.sequence}`,envelope:record.envelope ?? null,
      transport:session.transport,inputProfile:session.profile,sourcePort:session.port}};
}
module.exports = {TYPES, normalizeAddress, epochUs, canonical, bindingFor, validateBindings, validateEvent, envelope, randomId:()=>crypto.randomUUID()};
