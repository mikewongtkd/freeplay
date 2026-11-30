'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/match-inputs.js'),'utf8');
const load=()=>import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
test('inline match choice resets new numbers to round one and supports ring prefixes',async()=>{
  const {matchChoice}=await load();
  assert.deepEqual(matchChoice(' 1201 ',3,12,'1199'),{number:'1201',round:1,changed:true,warnings:[]});
  assert.equal(matchChoice('101',2,1,'101').warnings.length,0);
  assert.equal(matchChoice('1201',2,12,'1201').warnings.length,0);
  assert.match(matchChoice('201',1,1,'201').warnings[0],/does not start with Ring 1/);
  assert.match(matchChoice('Final A',1,1,'Final A').warnings[0],/does not start/);
});
test('rounds above three warn but are retained; fractional, empty and invalid rounds are rejected',async()=>{
  const {matchChoice}=await load();
  const high=matchChoice('1201',4,12,'1201');assert.equal(high.round,4);assert.match(high.warnings[0],/above/);
  for(const round of [0,-1,1.5,'',NaN])assert.throws(()=>matchChoice('1201',round,12,'1201'),/positive integer/);
  assert.throws(()=>matchChoice('',1,1,'101'),/match number/);
});

test('inline selection applies the persisted row, notifies creation, and blocks changing an active review',async()=>{
  const {matchChoice,matchRoundPhase}=await load();
  const vm=require('node:vm');
  const app=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/app.js'),'utf8');
  const logic=app.slice(app.indexOf('let matchSelectionPromise ='),app.indexOf('function fillMatchForm()'));
  const state={ring:12,match:{id:1,number:'1201',round:2,division:'Senior'},round:2,timelineRange:{start:10,end:20}};
  const calls=[],toasts=[],values=new Map(),media={live:0,paused:0};
  const context={state,matchChoice,matchRoundPhase,roundActionPending:false,Promise,Number,Error,
    $:selector=>({val(value){if(arguments.length){values.set(selector,value);return this;}return values.get(selector);},attr(){return this;},removeAttr(){return this;},prop(){return this;},hasClass(){return false;}}),
    mockServer:{saveMatch:async payload=>{calls.push(payload);return {data:{created:true,start:null,match:{id:2,number:payload.matchNumber,round:payload.round,division:payload.division,ring:12}}};}},
    toast:(message,tone)=>toasts.push({message,tone}),selectedReview:()=>null,orphanAur:()=>null,
    reviewController:{deselect:async()=>{}},syncSelectedReview:()=>{},serverClock:{now:()=>100},
    renderReview:()=>{},renderHeaderStructure:()=>{},renderRoundControls:()=>{},
    timelineController:{renderTracks:()=>{},renderAnnotations:()=>{}},playbackController:{goLive:()=>{media.live++;},pause:()=>{media.paused++;}},fillMatchForm:()=>{},
  };
  vm.createContext(context);vm.runInContext(logic,context);
  await context.selectMatchChoice('1302',3);
  assert.equal(calls[0].round,1);assert.equal(calls[0].division,'Senior');assert.equal(calls[0].action,'select');
  assert.equal(state.match.id,2);assert.equal(state.round,1);
  assert.equal(state.roundPhase,"ready");assert.equal(state.timelineFixedEnd,true);
  assert.ok(toasts.some(toast=>toast.tone==='warning'));assert.ok(toasts.some(toast=>toast.tone==='info'));
  state.activeReviewId='active';
  await assert.rejects(context.selectMatchChoice('1203',1),/Finish the active review/);
  assert.equal(calls.length,1);
  assert.equal(media.live,0);assert.equal(media.paused,1);
  state.activeReviewId=null;
  context.mockServer.saveMatch=async()=>({data:{created:false,start:50,match:{id:3,number:'1204',round:1,ring:12,status:'active',recordingStart:50}}});
  await context.selectMatchChoice('1204',1);
  assert.equal(state.roundPhase,'running');assert.equal(state.timelineFixedEnd,false);
  assert.equal(state.timelineRange.start,50);assert.equal(media.live,1);
});

test('round controls follow persisted start and end state rather than selection alone',async()=>{
  const {matchRoundPhase}=await load();
  assert.equal(matchRoundPhase({status:'scheduled',recordingStart:null}),'ready');
  assert.equal(matchRoundPhase({status:'active',recordingStart:100}),'running');
  assert.equal(matchRoundPhase({status:'active',recordingStart:null}),'ready');
  assert.equal(matchRoundPhase({status:'paused',recordingStart:100,recordingEnd:200}),'stopped');
  assert.equal(matchRoundPhase({status:'completed',recordingStart:100}),'finished');
  assert.equal(matchRoundPhase({status:'active',recordingStart:100,recordingEnd:200}),'finished');
});
