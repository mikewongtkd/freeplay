'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'),js=path.join(root,'public/review/assets/js');
const projection=()=>import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(js,'score-projection.js'),'utf8')).toString('base64'));
function event(time,type,data={},patch={}) {return {eventId:`event-${time}-${type}`,receivedAtEpochUs:String(time*1e6),captureId:'capture',recordSequence:String(time),eventIndex:0,contextStatus:'complete',observationMode:'live',matchEpisodeId:'episode',sourceMatchId:'guid',matchNumber:'101',round:1,type,data,...patch};}
const base=[event(10,'match.context',{}, {round:null}),event(11,'round.selected',{round:1}),event(12,'score.snapshot',{scope:'current_round',scores:{chung:0,hong:0}}),event(13,'penalty.snapshot',{counts:{chung:0,hong:0}}),event(14,'round.started',{clockSeconds:90,direction:'countdown',running:true})];
test('overlay replays scores and penalties at the cursor, never future totals',async()=>{
  const {orderedEvents,scoreAt}=await projection();const events=orderedEvents([...base,event(20,'score.snapshot',{scope:'current_round',scores:{chung:2,hong:0}}),event(25,'penalty.snapshot',{counts:{chung:0,hong:1}}),event(26,'score.snapshot',{scope:'current_round',scores:{chung:3,hong:0}})]);
  assert.equal(scoreAt(events,19).scores.chung,0);assert.equal(scoreAt(events,21).scores.chung,2);assert.equal(scoreAt(events,24).penalties.hong,0);assert.equal(scoreAt(events,27).penalties.hong,1);
  assert.equal(scoreAt(events,21).scores.chung,2,'reverse seeking reconstructs old score');
  assert.equal(scoreAt(events,9).scores,null);
});
test('clock interpolates only playback time and holds while paused, including count-up',async()=>{
  const {orderedEvents,scoreAt}=await projection();const events=orderedEvents([...base,event(20,'round.paused',{clockSeconds:84,running:false}),event(25,'round.resumed',{clockSeconds:84,running:true})]);
  assert.equal(scoreAt(events,14.1).display,'1:30');assert.equal(scoreAt(events,19).display,'1:25');assert.equal(scoreAt(events,24).display,'1:24');assert.equal(scoreAt(events,26).display,'1:23');
  assert.equal(scoreAt([event(10,'round.clock',{clockSeconds:3,running:true,direction:'countup'})],12.5).display,'0:05');
});
test('match episodes and rounds reset state without leaking future or mismatched data',async()=>{
  const {orderedEvents,scoreAt}=await projection();const events=orderedEvents([...base,event(30,'score.snapshot',{scope:'pending_round',scores:{chung:0,hong:0}},{round:null}),event(31,'round.selected',{round:2},{round:2}),event(40,'match.loading',{}, {matchEpisodeId:'next',round:null,matchNumber:null}),event(45,'score.snapshot',{scope:'current_round',scores:{chung:99,hong:99}},{contextStatus:'ring_mismatch'})]);
  assert.equal(scoreAt(events,29).round,1);assert.equal(scoreAt(events,32).round,2);assert.equal(scoreAt(events,41).scores,null);assert.equal(scoreAt(events,46).scores,null);
});
test('fullscreen cycles bottom/top/off; regular views toggle only on/off',async()=>{
  const {nextOverlayMode}=await projection();assert.equal(nextOverlayMode('bottom',true),'top');assert.equal(nextOverlayMode('top',true),'off');assert.equal(nextOverlayMode('off',true),'bottom');assert.equal(nextOverlayMode('bottom',false),'off');assert.equal(nextOverlayMode('off',false),'bottom');
});
async function controller() {
  const math=await projection();const fields=[{readOnly:false}],buttons=[{disabled:false,setAttribute(){}}];const hooks={matches:[],events:[],warnings:[]};const state={ring:1,currentView:'MCV',playbackCursor:20,psselEnabled:false};
  let fetches=0,scheduled=0;const replies=[];const label={textContent:''},toggle={checked:false};
  const document={fullscreenElement:null,getElementById:id=>id==='pssEventsLabel'?label:id==='pssEventsToggle'?toggle:null,querySelector:()=>null,querySelectorAll:selector=>selector.includes('input')||selector.includes('requestMatchNumber')?fields:buttons};
  const source=fs.readFileSync(path.join(js,'pssel-controller.js'),'utf8').replace(/^import .*;\n/gm,'').replace('export const psselController =','globalThis.controller =');
  const context={...math,ReviewStream:class {async connect(){return false;}close(){}},state,document,playbackController:{seekTo(){}},notify(){},setTimeout:()=>{scheduled++;return 1;},clearTimeout(){},Date,Set,fetch:async()=>{fetches++;return {ok:true,json:async()=>({ok:true,data:replies.shift()??{events:[],nextCursor:'1',match:null,registered:true,serverEnabled:true}})};}};
  vm.runInNewContext(source,context);const c=context.controller;c.hooks={now:()=>100,toast:message=>hooks.warnings.push(message),onMatch:async m=>hooks.matches.push(m),onEvent:async e=>hooks.events.push(e)};
  return {c,fields,buttons,state,label,toggle,hooks,replies,document,context,get fetches(){return fetches;},get scheduled(){return scheduled;}};
}
test('mode defaults off, enables read-only fields and warns about unregistered laptop',async()=>{
  const h=await controller();h.c.renderMode();assert.equal(h.fetches,0);assert.equal(h.label.textContent,'PSS Events off');assert.equal(h.fields[0].readOnly,false);
  h.replies.push({events:[],nextCursor:'1',registered:false,serverEnabled:true});await h.c.setEnabled(true);
  assert.equal(h.label.textContent,'PSS Events on');assert.equal(h.fields[0].readOnly,true);assert.equal(h.buttons[0].disabled,true);assert.match(h.hooks.warnings[0],/register the PSS laptop/);
  await h.c.setEnabled(false);assert.equal(h.fields[0].readOnly,false);assert.equal(h.state.psselEnabled,false);
});
test('hydration never fires old controls; new live events fire once, and replayed deliveries do not fire',async()=>{
  const h=await controller(),old=event(90,'round.started'),fresh=event(101,'round.paused'),late=event(80,'round.ended');
  h.replies.push({events:[old],nextCursor:'1',registered:true,serverEnabled:true});await h.c.setEnabled(true);assert.equal(h.hooks.events.length,0);
  h.replies.push({events:[fresh,late],nextCursor:'3',registered:true,serverEnabled:true});await h.c.refresh();assert.equal(h.hooks.events.length,1);assert.equal(h.hooks.events[0].type,'round.paused');
  h.replies.push({events:[fresh],nextCursor:'3',registered:true,serverEnabled:true});await h.c.refresh();assert.equal(h.hooks.events.length,1);
});
test('fullscreen placement is separate from regular overlay preference',async()=>{
  const h=await controller();h.c.mode='off';h.c.fullscreenMode='bottom';h.c.toggleOverlay();assert.equal(h.c.mode,'bottom');assert.equal(h.c.fullscreenMode,'bottom');
});
test('database feed projects current metadata, tolerates absent schema, and keeps service secrets private',()=>{
  const {DatabaseSync}=require('node:sqlite'),os=require('node:os'),{execFileSync}=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pss-feed-'));
  try {
    const dbPath=path.join(dir,'test.sqlite'),db=new DatabaseSync(dbPath);db.exec(fs.readFileSync(path.join(root,'deploy/db/pssel.sql'),'utf8'));
    const insert=db.prepare('INSERT INTO pssel_events(event_id,ring,capture_id,record_sequence,event_index,received_at_epoch_us,accepted_at_epoch_us,event_type,payload_json,match_number,round_number,source_match_id,match_episode_id) VALUES(?,1,?,?,?,?,?,?,?,?,?,?,?)');
    const rows=[event(10,'match.context',{athletes:{chung:{displayName:'Chung Name',team:'KOR'}}},{round:null}),event(11,'match.context',{stage:'Final',division:'Junior',weightClass:'W -52 kg'}),event(12,'round.started'),event(13,'round.ended')];
    for(const e of rows)insert.run(e.eventId,e.captureId,e.recordSequence,e.eventIndex,e.receivedAtEpochUs,e.receivedAtEpochUs,e.type,JSON.stringify(e),e.matchNumber,e.round,'guid',e.matchEpisodeId);
    db.close();
    const code='require $argv[1]; $db=new PDO("sqlite:".$argv[2]); echo json_encode(ivr_pssel_feed($db,1));';
    const feed=JSON.parse(execFileSync(process.env.PHP_BINARY||(fs.existsSync('/opt/homebrew/bin/php')?'/opt/homebrew/bin/php':'php'),['-r',code,path.join(root,'public/review/includes/pssel-feed.php'),dbPath],{encoding:'utf8'}));
    assert.equal(feed.events.length,4);assert.equal(feed.match.stage,'Final');assert.equal(feed.match.division,'Junior · W -52 kg');assert.equal(feed.match.chung.name,'Chung Name');assert.equal(feed.match.recordingStart,12);assert.equal(feed.match.recordingEnd,13);
    const api=fs.readFileSync(path.join(root,'public/review/api/pssel.php'),'utf8');assert.doesNotMatch(api,/\['token'\]/);assert.match(api,/query_only=ON/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the same overlay moves between MCV, SCV and fullscreen, including off and top modes',async()=>{
  const h=await controller(),classes=new Set();
  const overlay={parentElement:null,classList:{toggle:(key,on)=>on?classes.add(key):classes.delete(key)},querySelector:()=>null};
  const host=()=>({append(node){node.parentElement=this;}}),mcv=host(),scv=host(),video=host();
  h.document.getElementById=id=>id==='scoreOverlay'?overlay:null;
  h.document.querySelector=selector=>({'#reviewPanel':mcv,'.scv-side-panel':scv,'.scv-video':video}[selector]);
  h.c.enabled=true;h.c.renderOverlay();assert.equal(overlay.parentElement,mcv);assert.equal(overlay.hidden,false);
  h.state.currentView='SCV';h.c.renderOverlay();assert.equal(overlay.parentElement,scv);
  h.document.fullscreenElement={matches:()=>true};h.c.renderOverlay();assert.equal(overlay.parentElement,video);assert.ok(classes.has('score-overlay-fullscreen'));
  h.c.toggleOverlay();assert.ok(classes.has('score-overlay-top'));h.c.toggleOverlay();assert.equal(overlay.hidden,true);
  h.document.fullscreenElement=null;h.c.renderOverlay();assert.equal(overlay.parentElement,scv);assert.equal(overlay.hidden,false);
});
test('disabling PSS rejects an in-flight response rather than overwriting manual match information',async()=>{
  const h=await controller();let resolve;
  h.context.fetch=()=>new Promise(done=>{resolve=done;});
  const enabling=h.c.setEnabled(true);await new Promise(setImmediate);await h.c.setEnabled(false);
  resolve({ok:true,json:async()=>({ok:true,data:{events:[event(101,'round.started')],nextCursor:'1',registered:true,serverEnabled:true,match:{number:'102'}}})});
  await enabling;assert.equal(h.hooks.matches.length,0);assert.equal(h.hooks.events.length,0);assert.equal(h.c.history.length,0);
});
test('match-dialog refresh issues a new database poll even if a prior poll was in progress',async()=>{
  const h=await controller();await h.c.setEnabled(true);const before=h.fetches;
  await h.c.refreshMatch();assert.equal(h.fetches,before+1);
});
test('PSS controls use the same action dispatcher and event time, with active-review protection',()=>{
  const source=fs.readFileSync(path.join(js,'app.js'),'utf8');
  const logic=source.slice(source.indexOf('async function applyPssEvent('),source.indexOf('let matchSelectionPromise'));
  const calls=[],state={match:{number:'101',round:1}},context={state,psselController:{enabled:true},dispatch:async(action,element)=>calls.push([action,element.dataset.psselTime])};
  vm.runInNewContext(logic+';globalThis.apply=applyPssEvent;',context);
  return (async()=>{
    for(const [type,action] of [['round.started','start-match-round'],['round.ended','stop-round'],['round.paused','pause-timeline'],['round.resumed','go-live']]){
      await context.apply(event(101,type));assert.equal(calls.at(-1)[0],action);assert.equal(calls.at(-1)[1],'101');
    }
    context.psselController.enabled=false;await context.apply(event(102,'round.started'));assert.equal(calls.length,4);
    context.psselController.enabled=true;state.activeReviewId='R001';await context.apply(event(103,'round.ended'));assert.equal(calls.length,4);assert.equal(state.pssDeferredLifecycle,true);
  })();
});

test('joining an already running PSS round seeds its verified start before later stop actions',async()=>{
  const source=fs.readFileSync(path.join(js,'app.js'),'utf8');
  const logic=source.slice(source.indexOf('async function applyPssMatch('),source.indexOf('async function applyPssEvent('));
  const saved=[],state={ring:1,match:{number:'100',round:1}},live=[];
  const context={state,psselController:{enabled:true,renderMode(){}},mockServer:{saveMatch:async data=>{saved.push(data);return {data:{match:{id:42}}};}},
    matchRoundPhase:()=> 'running',roundController:{started:time=>live.push(time),stop(){}},playbackController:{goLive(){},pauseTimeline(){}},serverClock:{now:()=>200},
    renderHeaderStructure(){},renderReview(){},renderRoundControls(){},$:()=>({hasClass:()=>false}),toast(){}};
  vm.runInNewContext(logic+';globalThis.apply=applyPssMatch;',context);
  return (async()=>{
    const match={number:'101',round:1,matchEpisodeId:'episode',recordingStart:100,recordingEnd:null,ivrStarted:false,stage:'Final',division:'Junior',chung:{name:'A',quota:2},hong:{name:'B',quota:1}};
    await context.apply(match,{initial:true});assert.equal(saved.length,1);assert.equal(saved[0].action,'start');assert.equal(saved[0].start,100);assert.equal(state.match.id,42);assert.equal(state.match.chung.quota,2);assert.deepEqual(live,[100]);
    await context.apply({...match,id:42,ivrStarted:true},{initial:false});assert.equal(saved.length,1,'polling does not repeat the start');
  })();
});


test('enabling PSS and explicit refresh never schedule automatic polling',async()=>{
  const h=await controller();
  await h.c.setEnabled(true);assert.equal(h.fetches,1);assert.equal(h.scheduled,0);
  await h.c.refreshMatch();assert.equal(h.fetches,2);assert.equal(h.scheduled,0);
  await h.c.setEnabled(false);assert.equal(h.fetches,2);assert.equal(h.scheduled,0);
});

test('SSE updates overlay history and current match without fetching the database per event',async()=>{
  const h=await controller();await h.c.setEnabled(true);const fetched=h.fetches;
  const pushed=event(101,'round.started',{clockSeconds:90,running:true});pushed.ring=1;
  h.c.receiveStream({type:'pssel-event',ring:1,event:pushed,persisted:false});await h.c.streamChain;
  assert.equal(h.hooks.events.length,1);assert.equal(h.hooks.matches.at(-1).number,'101');assert.equal(h.fetches,fetched);assert.ok(h.c.pendingEvents.has(pushed.eventId));
  h.c.receiveStream({type:'pssel-persisted',ring:1,eventId:pushed.eventId,event:pushed,cursor:'7'});assert.equal(h.c.pendingEvents.has(pushed.eventId),false);
  h.c.receiveStream({type:'pssel-event',ring:1,event:pushed,persisted:false});await h.c.streamChain;assert.equal(h.hooks.events.length,1);
});
test('a persistence confirmation restores a missed event without replaying its control action',async()=>{
  const h=await controller();await h.c.setEnabled(true);const pushed=event(101,'round.started');pushed.ring=1;
  h.c.receiveStream({type:'pssel-persisted',ring:1,eventId:pushed.eventId,event:pushed,cursor:'9'});await h.c.streamChain;
  assert.equal(h.c.history.length,1);assert.equal(h.hooks.events.length,0);assert.equal(h.c.pendingEvents.size,0);
});
test('missed SSE events restore through history on reconnect without old button presses',async()=>{
  const h=await controller();await h.c.setEnabled(true);h.c.initializingStream=false;h.c.hadStreamReady=true;
  const pushed=event(101,'round.ended');pushed.ring=1;
  h.c.receiveStream({type:'pssel-event',ring:1,event:pushed,recovered:true});assert.equal(h.c.loadingSnapshot,true);
  h.replies.push({events:[pushed],nextCursor:'1',registered:true,serverEnabled:true});
  await h.c.recoverStream();await h.c.streamChain;assert.equal(h.c.history.length,1);assert.equal(h.hooks.events.length,0);
});

test('camera-stop notification preserves the ability to replay retained footage',()=>{
  const source=fs.readFileSync(path.join(js,'notification-controller.js'),'utf8').replace(/^import .*;\n/gm,'').replace('export const notificationController =','globalThis.controller =');
  const state={ring:1,cameras:[{id:1,available:true}]},context={state,serverClock:{anchorNotification:()=>true},notify(){}};
  vm.runInNewContext(source,context);
  context.controller.receive({type:'camera-stop-recording',ring:1,camera:1});assert.equal(state.cameras[0].available,true);assert.equal(state.cameras[0].recording,false);
  assert.equal(context.controller.receive({type:'camera-start-recording',ring:2,camera:1}),false);
});

test('deferred lifecycle reconciles after a formal review even when the SSE source is quiet',async()=>{
  const h=await controller();await h.c.setEnabled(true);const pushed=event(101,'round.ended');pushed.ring=1;
  h.c.history=[pushed];h.state.pssDeferredLifecycle=true;h.state.activeReviewId='R001';
  await h.c.reconcileDeferred();assert.equal(h.hooks.matches.length,0);
  h.state.activeReviewId=null;await h.c.reconcileDeferred();assert.equal(h.hooks.matches.length,1);
});
