'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../../public/review/assets/js/app.js'),'utf8');
const render=app.slice(app.indexOf('function renderPendingQueue()'),app.indexOf('function updateReviewClock()'));
function queue(reviews,state={}){
  const html={},classes={};
  const $=selector=>{
    let text='';
    const element={text(value){text=value;return this;},html(value){if(arguments.length){html[selector]=value;return this;}return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');},toggleClass(name,value){classes[name]=value;return this;}};
    return element;
  };
  const context={state,matchReviews:()=>reviews,$,reviewName:review=>review.name,originLabels:{coach:'Coach'},issueTypeLabels:{standard:'Standard'}};
  vm.createContext(context);vm.runInContext(render+';renderPendingQueue();',context);
  return {html,classes};
}
test('review dropdown colors sides and outcome badges and shows selected review',()=>{
  const reviews=[
    {id:'1',name:'R001',side:'chung',result:'accepted',status:'completed'},
    {id:'2',name:'R002',side:'hong',result:'rejected',status:'completed'},
    {id:'3',name:'R003',side:'hong',result:'ivr_issue',status:'completed'},
    {id:'4',name:'R004',side:'chung',status:'pending'},
  ];
  const result=queue(reviews,{currentRequest:'2'}),list=result.html['#pendingReviewList'];
  assert.match(list,/text-primary[^>]*data-action="select-review"[^>]*data-review-id="1"/);
  assert.match(list,/text-danger[^>]*data-action="select-review"[^>]*data-review-id="2"/);
  assert.match(list,/badge text-bg-success">Accepted/);assert.match(list,/badge text-bg-danger">Rejected/);
  assert.match(list,/badge text-bg-warning">Rejected, IVR issues/);assert.match(list,/badge text-bg-secondary">pending/);
  assert.match(result.html['#reviewQueueToggle'],/Hong R002/);assert.equal(result.classes['text-danger'],true);
  assert.match(list,/data-action="unselect-review"[^>]*>No Review Selected/);
});
test('empty selection remains available during an active review; other reviews stay locked',()=>{
  const result=queue([{id:'1',name:'R001',side:'chung',status:'active'},{id:'2',name:'R002',side:'hong',status:'pending',reason:'<img src=x onerror=alert(1)>'}],{activeReviewId:'1',currentRequest:null});
  const list=result.html['#pendingReviewList'];
  assert.equal(result.html['#reviewQueueToggle'],'No Review Selected');
  assert.match(list,/data-review-id="2" disabled/);assert.doesNotMatch(list,/data-review-id="1" disabled/);
  assert.doesNotMatch(list,/data-action="unselect-review"[^>]* disabled/);
  assert.match(list,/&lt;img/);assert.doesNotMatch(list,/<img/);
  assert.equal(queue([],{}).html['#reviewQueueToggle'],'No Review Selected');
});
