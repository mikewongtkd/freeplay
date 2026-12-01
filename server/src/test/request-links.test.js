'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '../..');
const modules = new Map();
function moduleUrl(name) {
  const file = path.join(root, 'public/review/assets/js', name);
  if (modules.has(file)) return modules.get(file);
  const source = fs.readFileSync(file, 'utf8').replace(/from "(\.\/[^"\n]+)"/g, (_, relative) => `from "${moduleUrl(relative)}"`);
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  modules.set(file, url);
  return url;
}

test('opening a request seeks to its AUR or RM without starting or changing formal reviews', async()=>{
  const {state,replaceReviews,selectedReview} = await import(moduleUrl('state.js'));
  const {reviewController} = await import(moduleUrl('review-controller.js'));
  const {mockServer} = await import(moduleUrl('mock-server.js'));
  mockServer.selectReview = async()=>{throw new Error('Opening a link must not start or select a formal review');};
  for (const review of [
    {id:'R001-123456',status:'completed',rm:100,aur:90},
    {id:'R002-123456',status:'pending',rm:100,aur:null},
    {id:'R003-123456',status:'resolved_without_review',rm:100,aur:120},
    {id:'R004-123456',status:'cancelled',rm:100,aur:null},
  ]) {
    Object.assign(state,{timelineRange:{start:150,end:160},liveEdge:160,timelinePaused:false,isPlaying:true,playbackCursor:155});
    replaceReviews([review],null,{});
    assert.equal(reviewController.openRequest(review.id),true);
    assert.equal(selectedReview().id,review.id);
    assert.equal(state.playbackCursor,review.aur ?? review.rm);
    assert.equal(state.isPlaying,false);
    assert.equal(state.timelinePaused,true);
    assert.equal(state.activeReviewId,null);
    assert.equal(review.status,selectedReview().status);
  }
  const active = {id:'active',status:'active',rm:130,rst:140};
  const old = {id:'old',status:'completed',rm:50,aur:60};
  Object.assign(state,{timelineRange:{start:100,end:160},liveEdge:160});
  replaceReviews([active,old],active.id,{activeReviewId:active.id});
  assert.equal(reviewController.openRequest(old.id),true);
  assert.equal(state.currentRequest,old.id);assert.equal(state.activeReviewId,active.id);assert.equal(active.rst,140);assert.equal(state.playbackCursor,60);
  assert.equal(reviewController.openRequest('missing'),false);assert.equal(state.currentRequest,old.id);
});
