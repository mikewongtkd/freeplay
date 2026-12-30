// Pure event-time projection. No latest-score cache or wall clock is used during replay.
export function eventTime(event) { return Number(event.receivedAtEpochUs) / 1e6; }
export function orderedEvents(events) {
  return [...events].sort((a,b) => eventTime(a)-eventTime(b) || String(a.captureId).localeCompare(String(b.captureId)) || Number(a.recordSequence)-Number(b.recordSequence) || a.eventIndex-b.eventIndex);
}
const episodeCache=new WeakMap();
export function scoreAt(events, cursor) {
  let low=0,high=events.length;
  while(low<high) {const mid=(low+high)>>>1;if(eventTime(events[mid])<=cursor)low=mid+1;else high=mid;}
  let episodeAtCursor=null;
  for(let i=low-1;i>=0;i--)if(events[i].matchEpisodeId && ['complete','partial'].includes(events[i].contextStatus)){episodeAtCursor=events[i].matchEpisodeId;break;}
  let groups=episodeCache.get(events);
  if(!groups) {groups=new Map();for(const event of events){const key=event.matchEpisodeId;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(event);}episodeCache.set(events,groups);}
  events=groups.get(episodeAtCursor)??[];
  let episode=null, round=null, number=null, scores=null, penalties=null, clock=null, pending=null, pendingPenalties=null;
  let matrix=new Map();
  for (const e of events) {
    const time=eventTime(e);
    if (time>cursor) break;
    if (!['complete','partial'].includes(e.contextStatus)) continue;
    if (e.matchEpisodeId && e.matchEpisodeId!==episode) {
      episode=e.matchEpisodeId; round=null; number=null; scores=null; penalties=null; clock=null; pending=null; pendingPenalties=null; matrix=new Map();
    }
    if (e.matchNumber) number=e.matchNumber;
    const d=e.data;
    const nextRound=e.type==='round.selected' ? d.round : e.round;
    if (!d.pendingRound && d.scope!=='pending_round' && nextRound!=null && Number(nextRound)!==round && !['round.statistics','round.result','score.adjusted'].includes(e.type)) {
      round=Number(nextRound); scores=matrix.get(round)??pending; penalties=pendingPenalties; clock=null; pending=null;pendingPenalties=null;
    }
    if (e.type==='score.snapshot') {
      if (d.scope==='round_matrix') {
        for (const r of d.rounds) matrix.set(r.round,{chung:r.chung,hong:r.hong});
        if (matrix.has(round)) scores=matrix.get(round);
      } else if (d.scope==='pending_round' || round===null) pending=d.scores;
      else scores=d.scores;
    }
    if (e.type==='penalty.snapshot') {if(d.pendingRound || round===null)pendingPenalties=d.counts;else penalties=d.counts;}
    if (['round.clock','round.started','round.resumed','round.paused','round.ended'].includes(e.type)) {
      const direction=d.direction??e.clock?.direction??'countdown';
      clock={seconds:d.clockSeconds??d.reportedRemainingSeconds??d.remainingSeconds, running:d.running??clock?.running??false, direction, time};
      if (e.type==='round.ended') clock.running=false;
    }
  }
  let seconds=clock?.seconds;
  if (seconds!=null && clock.running) seconds=Math.max(0,seconds+(cursor-clock.time)*(clock.direction==='countup'?1:-1));
  const display=seconds==null ? '—' : `${Math.floor((clock?.direction==='countup'?Math.floor(seconds):Math.ceil(seconds-1e-6))/60)}:${String((clock?.direction==='countup'?Math.floor(seconds):Math.ceil(seconds-1e-6))%60).padStart(2,'0')}`;
  return {episode,number,round,scores,penalties,display};
}
export function nextOverlayMode(mode, fullscreen) {
  return fullscreen ? ({bottom:'top',top:'off',off:'bottom'}[mode]??'bottom') : mode==='off'?'bottom':'off';
}

// Build current match context from pushed events without querying PHP for every update.
export function latestMatch(events, previous=null) {
  let last=null;
  for(let i=events.length-1;i>=0;i--)if(events[i].matchEpisodeId&&['complete','partial'].includes(events[i].contextStatus)){last=events[i];break;}
  if(!last)return null;
  const context=events.filter(e=>e.matchEpisodeId===last.matchEpisodeId&&['complete','partial'].includes(e.contextStatus));
  let number=null,round=null,age='',weight='',stage='',chung={name:'',team:'',quota:1},hong={name:'',team:'',quota:1};
  for(const e of context) {
    if(e.matchNumber)number=e.matchNumber;
    if(e.round!=null)round=e.round;
    if(e.type==='match.context') {
      const d=e.data;age=d.division??age;weight=d.weightClass??weight;stage=d.stage??stage;
      if(d.athletes?.chung)chung={...chung,name:d.athletes.chung.displayName,team:d.athletes.chung.team};
      if(d.athletes?.hong)hong={...hong,name:d.athletes.hong.displayName,team:d.athletes.hong.team};
    }
  }
  if(!number)return null;
  round=round??1;
  const same=previous?.number===number && Number(previous.round)===Number(round) && (!previous.matchEpisodeId||previous.matchEpisodeId===last.matchEpisodeId);
  const match={id:same?previous.id:null,number,round,ring:last.ring,matchEpisodeId:last.matchEpisodeId,sourceMatchId:last.sourceMatchId,
    stage,division:[age,weight].filter(Boolean).join(' · '),chung,hong,status:'scheduled',recordingStart:null,recordingEnd:null,timelinePaused:false,ivrStarted:same?previous.ivrStarted??!!previous.id:false};
  if(same){match.referee=previous.referee;match.reviewJury=previous.reviewJury;chung.quota=previous.chung?.quota??1;hong.quota=previous.hong?.quota??1;}
  for(const e of context)if(Number(e.round)===Number(round)) {
    if(e.type==='round.started'){match.recordingStart=eventTime(e);match.status='active';match.timelinePaused=false;}
    if(e.type==='round.ended'){match.recordingEnd=eventTime(e);match.status='paused';}
    if(e.type==='round.paused')match.timelinePaused=true;
    if(e.type==='round.resumed')match.timelinePaused=false;
  }
  return match;
}
