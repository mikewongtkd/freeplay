'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/app.js'),'utf8');
const dispatch=app.slice(app.indexOf('async function dispatch('),app.indexOf('async function bootstrapApp()'));
for (const hasReviews of [false, true]) {
test(`Stop Round saves the current pair once and ${hasReviews ? 'offers the report' : 'skips the report dialog'}`,async()=>{
  const state={match:{id:7,number:'101',round:2},round:2,ring:1,roundPhase:'running'};
  const calls=[],toasts=[],dialogs=[];
  const reportLink = {};
  const context={state,URLSearchParams,roundActionPending:false,serverClock:{now:()=>140},
    mockServer:{saveMatch:async payload=>{calls.push(payload);return {data:{match:{...state.match,status:'paused',recordingEnd:140},hasReviews}};}},
    document:{getElementById:id=>id==='openRoundReport' ? reportLink : id},
    bootstrap:{Modal:{getOrCreateInstance:element=>({show:()=>dialogs.push(element)})}},
    roundController:{stop:time=>{assert.equal(time,140);state.roundPhase='stopped';}},
    renderRoundControls:()=>{},renderReview:()=>{},updateTimeSensitiveValues:()=>{},toast:(message,tone)=>toasts.push({message,tone}),
  };
  vm.createContext(context);vm.runInContext(dispatch,context);
  await context.dispatch('stop-round');
  assert.equal(calls.length,1);assert.equal(calls[0].action,'stop');assert.equal(calls[0].round,2);
  assert.equal(state.match.round,2);assert.equal(state.round,2);assert.equal(state.roundPhase,'stopped');
  assert.equal(toasts[0].tone,'info');assert.match(toasts[0].message,/Round 2 has been stopped/);
  assert.deepEqual(dialogs, hasReviews ? ['roundReportModal'] : []);
  assert.equal(reportLink.href, hasReviews ? '/review/report.php?match=101&round=2&newTab=1' : undefined);
  await context.dispatch('stop-round');assert.equal(calls.length,1);
  assert.doesNotMatch(app,/confirmMatchRoundStart|confirmRoundAdvance|roundController\.advance/);
});
}
