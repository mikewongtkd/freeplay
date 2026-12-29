'use strict';

const {Adapter} = require('./base');
const SIDE = ['chung', 'hong'];
const SCALAR = new Set(['rnd','pt1','pt2','hl1','hl2','sup']);
const KEYS = new Set(['pre','rdy','at1','at2','mch','clk','brk','ij1','ij2','sc1','sc2','wg1','wg2','s11','s21','s12','s22','s13','s23','wrd','rst','rsr','win','wmh','ch0','ch1','ch2', ...SCALAR]);
const fail = message => { throw Object.assign(new Error(message), {code:'invalid_source_message'}); };
function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!/^-?\d+$/.test(value ?? '') || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail(`Invalid integer: ${value}`);
  return Number(value);
}
function clockValue(value) {
  if (!/^\d+:[0-5]\d$/.test(value ?? '')) fail(`Invalid clock: ${value}`);
  const [minutes, seconds] = value.split(':').map(Number);
  return integer(String(minutes * 60 + seconds));
}
function tokenize(payload) {
  const text = payload.trim();
  if (!text.endsWith(';')) fail('Message must end with a semicolon');
  const tokens = text.slice(0, -1).split(';');
  let i = 0;
  const blocks = [];
  const take = n => { if (i + n > tokens.length) fail('Incomplete field group'); const values = tokens.slice(i, i + n); i += n; return values; };
  const expect = key => { if (take(1)[0] !== key) fail(`Expected structure token ${key}`); };
  while (i < tokens.length) {
    const key = take(1)[0];
    if (!KEYS.has(key)) fail(`Unknown source token: ${key}`);
    let args;
    if (['at1','at2'].includes(key)) args = take(3);
    else if (key === 'mch') args = take(15);
    else if (key === 'wrd') { args = []; for (const k of ['rd1','rd2','rd3']) { expect(k); args.push(...take(1)); } }
    else if (key === 'rst') { args = take(1); expect('st1'); args.push(...take(6)); expect('st2'); args.push(...take(6)); }
    else if (key === 's11') { args = take(1); for (const k of ['s21','s12','s22','s13','s23']) { expect(k); args.push(...take(1)); } }
    else if (['sc1','wg1'].includes(key)) { args = take(1); expect(key === 'sc1' ? 'sc2' : 'wg2'); args.push(...take(1)); }
    else if (['sc2','wg2','s21','s12','s22','s13','s23'].includes(key)) fail(`Orphaned group field ${key}`);
    else if (['pre','rdy','ch0','ch1','ch2'].includes(key)) args = i < tokens.length && !KEYS.has(tokens[i]) ? take(1) : [];
    else if (key === 'wmh') { args = take(1); if (i < tokens.length && !KEYS.has(tokens[i])) args.push(...take(1)); }
    else if (['clk','brk','ij1','ij2'].includes(key)) { args = take(1); if (['start','stop','stopEnd'].includes(tokens[i])) args.push(...take(1)); }
    else args = key === 'rsr' ? [] : take(1);
    blocks.push({key, args});
  }
  return blocks;
}

class ForDaedoGen3Fop extends Adapter {
  static id = 'fordaedo-gen3-fop';
  // WT-family signature, NOT a unique manufacturer fingerprint. Registry rejects equal candidates.
  static identify(payload) {
    if (/^UDP Port \d+ (?:connected|disconnected);\s*$/.test(payload)) return 50;
    return KEYS.has(payload.trim().split(';', 1)[0]) ? 50 : 0;
  }
  constructor() { super(); this.episode = 0; this.reset(); }
  reset() {
    Object.assign(this, {matchNumber:null, sourceMatchId:null, matchEpisodeId:null, round:null,
      reportedCourt:null, clock:null, started:false, paused:false, inBreak:false,
      observationMode:'unknown', scores:null, penalties:null, superiority:null, pendingAwards:[0,0],
      review:null, reviews:{}, reviewSequence:0, direction:null, breakEnded:false, injuryClocks:{}, breakClock:null});
  }
  parse(payload,metadata={}) {
    const backup = structuredClone({...this});
    try { this.recordSequence=metadata.recordSequence??null; return this.parseRecord(payload); }
    catch (error) { for (const key of Object.keys(this)) delete this[key]; Object.assign(this, backup); throw error; }
  }
  context() { return {matchNumber:this.matchNumber, sourceMatchId:this.sourceMatchId, matchEpisodeId:this.matchEpisodeId,
    round:this.round, observationMode:this.observationMode, clock:structuredClone(this.clock), reportedCourt:this.reportedCourt}; }
  parseRecord(payload) {
    const announcement = /^UDP Port (\d+) (connected|disconnected);\s*$/.exec(payload.trim());
    if (announcement) return [{type:'source.announced', data:{announcedPort:integer(announcement[1],1,65535), state:announcement[2]}, context:this.context()}];
    const blocks = tokenize(payload), events = [];
    const emit = (type, data) => events.push({type, data, context:this.context()});
    const newEpisode = () => { const next = this.episode + 1; this.reset(); this.episode = next; this.matchEpisodeId = `load-${next}`; };
    for (const {key, args:a} of blocks) {
      if (key === 'pre') { newEpisode(); emit('match.loading', {state:'loaded', comment:a[0] ?? null}); }
      else if (key === 'mch') {
        if (!this.matchEpisodeId || (this.sourceMatchId && (a[8] !== this.sourceMatchId || a[0] !== this.matchNumber))) newEpisode();
        if (!a[0].trim() || !a[8]) fail('Match number and GUID are required');
        this.matchNumber = a[0]; this.sourceMatchId = a[8]; this.reportedCourt = integer(a[3],1);
        this.direction = a[12] === 'cntDown' ? 'countdown' : a[12] === 'cntUp' ? 'countup' : fail('Unknown clock direction');
        for (const color of a.slice(4,8)) if (!/^#[\da-f]{6}$/i.test(color)) fail('Invalid color');
        emit('match.context', {stage:a[1], weightClass:a[2], reportedCourt:this.reportedCourt, division:a[9],
          maximumRounds:integer(a[10],1), roundDurationSeconds:clockValue(a[11]), clockMode:this.direction,
          bodyHitThreshold:integer(a[13]), headHitThreshold:integer(a[14]),
          colors:{chung:{primary:a[4],foreground:a[5]},hong:{primary:a[6],foreground:a[7]}}});
      } else if (key === 'at1' || key === 'at2') emit('match.context', {athletes:{[SIDE[Number(key[2])-1]]:{shortName:a[0],displayName:a[1],team:a[2]}}});
      else if (key === 'rdy') emit('match.ready', {state:'ready',comment:a[0] ?? null});
      else if (key === 'rnd') {
        const round = integer(a[0],1,4), changed = round !== this.round;
        if (changed) { const initial=this.round===null; this.round=round; this.started=false; this.paused=false; if(!initial)this.scores=null; this.penalties=null; this.pendingAwards=[0,0]; this.superiority=null; }
        emit('round.selected',{round,changed});
      } else if (['clk','brk','ij1','ij2'].includes(key)) {
        const seconds = clockValue(a[0]), status = a[1] ?? null, isRound = key === 'clk', injury = key.startsWith('ij');
        const data = {display:a[0],clockSeconds:seconds,remainingSeconds:this.direction === 'countup' && isRound ? null : seconds,
          direction:isRound ? this.direction : 'countdown', wireStatus:status, running:status === 'start' ? true : status ? false : null};
        if (injury) { data.side=SIDE[Number(key[2])-1]; if(status===null)data.running=this.injuryClocks[key]?.running??null; this.injuryClocks[key]=data; emit(`injury.${status === 'start' ? 'started' : status === 'stop' ? 'stopped' : status === 'stopEnd' ? 'ended' : 'clock'}`,data); continue; }
        if (!isRound) {
          this.inBreak = true;
          if(status==='start')this.breakEnded=false;
          if(status==='stopEnd')this.breakEnded=true;
          if(status===null)data.running=this.breakClock?.running??null;
          this.breakClock=data;
          emit(`break.${status === 'start' ? 'started' : status === 'stop' ? 'stopped' : status === 'stopEnd' ? 'ended' : 'clock'}`, {...data,...(status === 'stopEnd' ? {evidence:'wire_stop_end'} : {})});
        } else {
          let type = 'round.clock';
          if (status === 'start' && this.matchNumber && this.round) {
            if (this.inBreak) { if(!this.breakEnded)emit('break.ended',{...this.breakClock,evidence:'next_round_started'}); this.inBreak=false; }
            type = this.started ? (this.paused ? 'round.resumed' : 'round.clock') : 'round.started';
            this.started=true; this.paused=false; this.observationMode='live';
          } else if (status === 'stop') { type='round.paused'; this.paused=true; }
          else if (status === 'stopEnd') {
            type='round.ended'; data.reason=null; data.reportedRemainingSeconds=data.remainingSeconds;
            data.reportedDisplay=data.display; data.lastObservedRemainingSeconds=this.clock?.remainingSeconds ?? null;
            data.lastObservedClockRecordSequence=this.clock?.fromRecordSequence ?? null; data.lastObservedDisplay=this.clock?.display ?? null;
            this.paused=true;
          }
          if (status === null) data.running=this.clock?.running ?? null;
          this.clock={kind:'round',...data,fromRecordSequence:this.recordSequence}; emit(type,data);
        }
      } else if (key.startsWith('pt')) {
        const side = Number(key[2])-1, points = integer(a[0],1,3); this.pendingAwards[side]+=points;
        emit('points.awarded',{side:SIDE[side],points,technique:['punch','body','head'][points-1],actionStatus:this.review?.outcome === 'accepted' ? 'review_associated' : 'unverified'});
      } else if (key.startsWith('hl')) emit('hit.observed',{side:SIDE[Number(key[2])-1],hitLevel:integer(a[0],1,100),units:null});
      else if (key === 'sc1' || key === 's11') {
        const values=a.map(x=>integer(x));
        if (key === 'sc1') {
          emit('score.snapshot',{scope:this.inBreak ? 'pending_round' : 'current_round',scores:{chung:values[0],hong:values[1]}});
          if (!this.inBreak) this.reconcile(values, emit);
        } else {
          const rounds=[0,1,2].map(i=>({round:i+1,chung:values[2*i],hong:values[2*i+1]}));
          emit('score.snapshot',{scope:'round_matrix',rounds});
          if (this.round && this.round<=3 && !this.inBreak) this.reconcile(values.slice((this.round-1)*2,this.round*2),emit);
        }
      } else if (key === 'wg1') {
        const counts=a.map(x=>integer(x)); const known=this.penalties !== null && !this.inBreak;
        const changes=known ? counts.flatMap((x,i)=>x === this.penalties[i] ? [] : [{side:SIDE[i],previous:this.penalties[i],current:x,delta:x-this.penalties[i],kind:x>this.penalties[i]?'increase':'decrease'}]) : [];
        emit('penalty.snapshot',{...(this.inBreak?{pendingRound:true}:{}),counts:{chung:counts[0],hong:counts[1]},changes,baselineKnown:known});
        if (!this.inBreak) this.penalties=counts;
      } else if (key === 'sup') {
        const value=integer(a[0],0,2); this.superiority=value;
        emit('superiority.snapshot',{rawValue:value,side:value ? SIDE[value-1] : null,applicable:this.scores ? this.scores[0] === this.scores[1] : null});
      } else if (key === 'wrd') {
        if (!this.started) this.observationMode='snapshot';
        emit('round.result',{winnersByRound:a.map((x,i)=>({round:i+1,winnerSide:integer(x,0,2) ? SIDE[Number(x)-1] : null,reason:null}))});
      } else if (key === 'rst') {
        const names=['bodyKicks','headKicks','punches','technicalBodyKicks','technicalHeadKicks','gamJeoms'];
        const data={round:integer(a[0],1,4)};
        SIDE.forEach((side,i)=>{const rawCounts=a.slice(1+i*6,7+i*6).map(x=>integer(x));data[side]={rawCounts,...Object.fromEntries(names.map((name,j)=>[name,rawCounts[j]]))};});
        emit('round.statistics',data);
      } else if (key === 'rsr') emit('round.resultConfirmed',{marker:'rsr',confirmed:true});
      else if (key === 'win') {
        if (!['blue','red'].includes(a[0])) fail('Unknown winner side');
        emit('match.result',{winnerSide:a[0] === 'blue' ? 'chung' : 'hong'});
      } else if (key === 'wmh') emit('match.result',{winnerDisplayName:a[0],...(a[1] !== undefined ? {resultText:a[1]} : {})});
      else if (key.startsWith('ch')) {
        const initiator=Number(key[2]), status=a.length ? integer(a[0],-1,1) : null;
        const type=status === null ? 'requested' : status === 0 ? 'accepted' : status === 1 ? 'rejected' : 'finished';
        this.review=this.reviews[key]??null;
        if (type === 'requested' && !this.review) {this.review={id:`review-${++this.reviewSequence}`,outcome:null};this.reviews[key]=this.review;}
        if (this.review && ['accepted','rejected'].includes(type)) this.review.outcome=type;
        emit(`ivr.${type}`,{origin:initiator ? 'coach' : 'referee',side:initiator ? SIDE[initiator-1] : null,wireStatus:status,
          outcome:this.review?.outcome ?? null,externalReviewId:this.review?.id ?? null,correlationStatus:this.review?'matched':'unmatched'});
        if (type === 'finished') {delete this.reviews[key];this.review=Object.values(this.reviews).at(-1)??null;}
      }
    }
    return events;
  }
  reconcile(values, emit) {
    if(!this.scores)this.pendingAwards=[0,0];
    if (this.scores) values.forEach((current,i)=>{
      const delta=current-this.scores[i];
      if (delta !== 0) {
        const accounted=delta>0 ? Math.min(delta,this.pendingAwards[i]) : 0;
        this.pendingAwards[i]-=accounted;
        if (delta-accounted) emit('score.adjusted',{round:this.round,side:SIDE[i],previous:this.scores[i]+accounted,current,delta:delta-accounted,cause:'unattributed',relatedAwardEventId:null});
      }
    });
    if (this.scores && (values[0]!==this.scores[0] || values[1]!==this.scores[1])) this.superiority=null;
    this.scores=values;
  }
}
module.exports = {ForDaedoGen3Fop, tokenize};
