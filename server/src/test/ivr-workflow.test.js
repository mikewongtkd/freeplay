'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load the browser modules unchanged, using data URLs for their relative imports.
const moduleUrls = new Map();
function moduleUrl(name) {
  const file = path.resolve(__dirname, '../../public/review/assets/js', name);
  if (moduleUrls.has(file)) return moduleUrls.get(file);
  const source = fs.readFileSync(file, 'utf8').replace(/from "(\.\/[^"\n]+)"/g,
    (_, relative) => `from "${moduleUrl(relative)}"`);
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  moduleUrls.set(file, url);
  return url;
}

test('request selection, queuing, RM limits, formal timing and completion', async () => {
  const { state, replaceReviews, selectedReview } = await import(moduleUrl('state.js'));
  const { playbackController: playback } = await import(moduleUrl('playback-controller.js'));
  const { reviewController: review } = await import(moduleUrl('review-controller.js'));
  const { mockServer: api } = await import(moduleUrl('mock-server.js'));
  let records = [];
  const response = item => ({ data: { reviews: structuredClone(records), review: structuredClone(item),
    workflow: { selectedReviewId: records.find(r => r.status === 'selected')?.id ?? null,
      activeReviewId: records.find(r => r.status === 'active')?.id ?? null } } });
  api.createRequest = async body => {
    const item = { id: String(records.length + 1), rm: body.timestamp, side: body.side,
      status: body.preserveSelection ? 'pending' : 'selected', aur: null };
    records.push(item);
    return response(item);
  };
  api.startReview = async ({ reviewId }) => {
    const item = records.find(r => r.id === reviewId);
    Object.assign(item, { status: 'active', rst: 150 });
    return response(item);
  };
  api.selectReview = async ({ reviewId }) => {
    records.forEach(r => { r.status = r.id === reviewId ? 'selected' : 'pending'; });
    return response(records.find(r => r.id === reviewId));
  };
  const decisionDetails = { origin: 'referee', issueType: 'technical', reason: 'Scoreboard entry' };
  api.setResult = async ({ reviewId, result, details }) => {
    assert.deepEqual(details, decisionDetails);
    const item = records.find(r => r.id === reviewId);
    Object.assign(item, details, { status: 'completed', result });
    return response(item);
  };
  api.review = async action => {
    assert.equal(action, 'deselect');
    records.forEach(r => { if (r.status === 'selected') r.status = 'pending'; });
    return response();
  };
  Object.assign(state, { timelineRange: { start: 50, end: 140 }, liveEdge: 140,
    currentRequest: null, activeReviewId: null, selectedReviewId: null });
  replaceReviews([], null);
  await review.createRequest('chung', { timestamp: 120 });
  assert.equal(selectedReview().id, '1');
  assert.equal(state.playbackCursor, 110);
  playback.seekTo(110);
  await review.createRequest('hong', { timestamp: 130 });
  assert.equal(selectedReview().id, '1');
  assert.equal(state.playbackCursor, 110);
  assert.equal(state.reviewHistory[1].status, 'pending');
  playback.seekTo(135);
  assert.equal(state.playbackCursor, 120);
  playback.seekTo(119.9);
  playback.playPause();
  playback.advance(1);
  assert.equal(state.playbackCursor, 120);
  assert.equal(state.isPlaying, false);
  playback.syncServerTime(145);
  assert.equal(state.timelineRange.end, 140);
  playback.playPause();
  await review.selectReview('2');
  assert.equal(state.playbackCursor, 130);
  assert.equal(state.isPlaying, false);
  assert.equal(state.timelineRange.end, 145);
  playback.syncServerTime(149);
  assert.equal(state.timelineRange.end, 145);
  await review.selectReview('1');
  await review.startReview();
  assert.equal(state.playbackCursor, 120);
  playback.syncServerTime(170);
  assert.equal(state.timelineRange.end, 149);
  playback.playPause();
  playback.syncServerTime(175);
  assert.equal(state.timelineRange.end, 149);
  playback.seekTo(160);
  assert.equal(state.playbackCursor, 149);
  assert.equal(state.liveEdge, 175);
  assert.equal(await review.selectReview('2'), false);
  assert.equal(await review.deselect(), false);
  playback.goLive();
  assert.equal(state.playbackCursor, 120);
  assert.equal(state.currentRequest, '1');
  assert.equal(await review.setResult('accepted', decisionDetails, 'stale-review'), undefined);
  assert.equal(state.activeReviewId, '1');
  const completed = await review.setResult('accepted', decisionDetails, '1');
  assert.equal(completed.reason, decisionDetails.reason);
  assert.equal(state.currentRequest, null);
  assert.equal(state.activeReviewId, null);
  assert.equal(state.playbackState, 'live');
  assert.equal(state.playbackCursor, 175);
  assert.equal(state.timelineRange.end, 175);
  await review.selectReview('1');
  assert.equal(state.playbackCursor, 120);
  await review.createRequest('hong', { timestamp: 175 });
  assert.equal(selectedReview().id, '1');
  assert.equal(state.reviewHistory[2].status, 'pending');
  await review.deselect();
  assert.equal(selectedReview(), null);
  playback.seekTo(160);
  assert.equal(state.playbackCursor, 160);
});

test('creating a request pauses ten seconds before RM or at round start', async () => {
  const { state } = await import(moduleUrl('state.js'));
  const { reviewController } = await import(moduleUrl('review-controller.js'));
  const { playbackController } = await import(moduleUrl('playback-controller.js'));
  const { mockServer } = await import(moduleUrl('mock-server.js'));
  const createRequest = mockServer.createRequest;
  const previousState = { ...state };
  const review = { id: 'new', side: 'hong', status: 'active', rm: 130, rst: 145 };
  mockServer.createRequest = async body => {
    assert.equal(body.startImmediately, true);
    assert.equal(body.side, 'hong');
    assert.equal(body.timestamp, 130);
    assert.equal(state.playbackState, 'paused');
    assert.equal(state.isPlaying, false);
    playbackController.syncServerTime(142);
    assert.equal(state.timelineRange.end, 130);
    return { data: { review, reviews: [review], workflow: { activeReviewId: review.id } } };
  };
  try {
    for (const [roundStart, expectedCursor] of [[50, 120], [125, 125]]) {
      Object.assign(state, {
        currentRequest: null, activeReviewId: null, selectedReviewId: null,
        timelineRange: { start: roundStart, end: 129 }, timelineFixedEnd: false,
        liveEdge: 129, playbackCursor: 129, playbackState: 'live', isPlaying: true,
      });
      await reviewController.createRequest('hong', { timestamp: 130, startImmediately: true });
      assert.equal(state.activeReviewId, review.id);
      assert.equal(state.currentRequest, review.id);
      assert.equal(state.rst, 145);
      assert.equal(state.playbackCursor, expectedCursor);
      assert.equal(state.timelineRange.end, 130);
      assert.equal(state.playbackState, 'paused');
      assert.equal(state.isPlaying, false);
      playbackController.syncServerTime(150);
      assert.equal(state.liveEdge, 150);
      assert.equal(state.timelineRange.end, 130);
      playbackController.playPause();
      playbackController.syncServerTime(155);
      assert.equal(state.timelineRange.end, 130);
      playbackController.setRate(2);
      playbackController.syncServerTime(160);
      assert.equal(state.timelineRange.end, 130);
    }
  } finally {
    mockServer.createRequest = createRequest;
    Object.assign(state, previousState);
  }
});

test('timeline uses RM markers and a side-specific connector without windows', async () => {
  const { state } = await import(moduleUrl('state.js'));
  const elements = new Map();
  global.window = { jQuery: selector => ({
    html: value => elements.set(selector, value),
    append: value => elements.set(selector, (elements.get(selector) || '') + value),
  }) };
  global.document = { querySelectorAll: () => [] };
  const { timelineController } = await import(moduleUrl('timeline-controller.js'));
  Object.assign(state, { timelineRange: { start: 50, end: 150 }, currentRequest: 'R001-123456',
    activeReviewId: null,
    reviewHistory: [{ id: 'R001-123456', side: 'hong', rm: 120, rst: 125, aur: 110, status: 'completed' }] });
  timelineController.renderAnnotations();
  const html = elements.get('#timelineAnnotations');
  assert.match(html, /request-mark hong/);
  assert.match(html, /<span>R001<\/span>/);
  assert.doesNotMatch(html, /<span>RM<\/span>/);
  assert.match(html, /aur-connector hong" data-start="110" data-end="120"/);
  assert.doesNotMatch(html, /review-window|rst-mark|<span>RST<\/span>/);
  state.currentRequest = null;
  timelineController.renderAnnotations();
  assert.doesNotMatch(elements.get('#timelineAnnotations'), /aur-connector|provisional/);
});

test('timeline centers a selected request, allows review scrolling, and returns to the right edge', async () => {
  const { state } = await import(moduleUrl('state.js'));
  global.window = { jQuery: () => ({
    html() {},
    css() {},
    attr() {},
    text() {},
    toggleClass() { return this; },
  }) };
  const { timelineController } = await import(`${moduleUrl('timeline-controller.js')}#scroll-test`);
  let onScroll;
  const scroll = {
    scrollLeft: 0,
    scrollWidth: 800,
    clientWidth: 100,
    getBoundingClientRect: () => ({ left: 0 }),
    addEventListener(event, listener) {
      assert.equal(event, 'scroll');
      onScroll = listener;
    },
  };
  const nodes = {
    timelineScroll: scroll,
    timeline: { style: {}, getBoundingClientRect: () => ({ left: 0, width: 50 }) },
    timelineTicks: { children: [{ style: {} }], replaceChildren(fragment) { this.children=fragment.children; } },
  };
  global.document = {
    getElementById: id => nodes[id],
    querySelectorAll: () => [],
    createElement: () => ({style:{}}),
    createDocumentFragment: () => ({children:[],append(node){this.children.push(node);}}),
  };
  Object.assign(state, {
    cameras: [], reviewHistory: [], psselEvents: [], currentRequest: null,
    activeReviewId: null,
    timelineRange: { start: 50, end: 55 },
  });
  timelineController.initialize();
  assert.equal(scroll.scrollLeft, 800);

  scroll.scrollLeft = 120;
  onScroll();
  assert.equal(scroll.scrollLeft, 800);

  state.currentRequest = 'active-review';
  state.playbackCursor = 51;
  timelineController.scrollToCursor();
  timelineController.updateDynamic();
  assert.equal(scroll.scrollLeft, 760);

  state.activeReviewId = 'active-review';
  state.currentView = 'MCV';
  state.reviewHistory = [{ id: 'active-review', rm: 51, rst: 52, status: 'active' }];
  scroll.scrollLeft = 120;
  onScroll();
  timelineController.updateDynamic();
  assert.equal(scroll.scrollLeft, 120);
  assert.equal(timelineController.seekFromEvent({ clientX: 40 }), true);
  assert.equal(state.playbackCursor, 54);

  state.activeReviewId = null;
  state.currentRequest = null;
  scroll.scrollWidth = 900;
  timelineController.updateDynamic();
  assert.equal(scroll.scrollLeft, 900);

  const { playbackController: playback } = await import(moduleUrl('playback-controller.js'));
  const end = state.timelineRange.end;
  playback.pauseTimeline();
  playback.syncServerTime(80);
  assert.equal(state.timelineRange.end,end);
  scroll.scrollLeft=120;onScroll();timelineController.updateDynamic();
  assert.equal(scroll.scrollLeft,120);
  playback.goLive(80);timelineController.updateDynamic();
  assert.equal(state.timelinePaused,false);assert.equal(state.timelineRange.end,80);
  assert.equal(scroll.scrollLeft,900);

  const {roundController:round}=await import(moduleUrl('round-controller.js'));
  state.match={number:'101',round:1};state.roundPhase='running';
  round.stop(85);
  scroll.scrollLeft=100;onScroll();timelineController.updateDynamic();
  assert.equal(scroll.scrollLeft,100);assert.equal(state.timelineRange.end,85);
  playback.goLive(90);timelineController.updateDynamic();
  assert.equal(state.timelineFixedEnd,false);assert.equal(scroll.scrollLeft,900);
  assert.equal(state.timelineRange.end,90);assert.equal(state.match.round,1);
});

test('queue filters match and round and includes finalized requests', async () => {
  const { state, matchReviews } = await import(moduleUrl('state.js'));
  Object.assign(state, { match: { number: '101', round: 2 }, liveEdge:200, timelinePaused:false, timelineFixedEnd:false, timelineRange: { start: 100, end: 200 },
    reviewHistory: [
      { id: 'completed', matchNumber: '101', round: 2, status: 'completed', rm: 130 },
      { id: 'pending', matchNumber: '101', round: 2, status: 'pending', rm: 120 },
      { id: 'other-round', matchNumber: '101', round: 1, status: 'completed', rm: 150 },
      { id: 'other-match', matchNumber: '102', round: 2, status: 'pending', rm: 160 },
    ] });
  assert.deepEqual(matchReviews().map(r => r.id), ['pending', 'completed']);
  const { reviewController: review } = await import(moduleUrl('review-controller.js'));
  await review.selectReview('completed');
  assert.equal(state.currentRequest, 'completed');
  assert.equal(state.playbackCursor, 130);
});

test('Unselect clears active display selection while retaining formal review and access to later footage', async () => {
  const { state, selectedReview } = await import(moduleUrl('state.js'));
  const { reviewController: review } = await import(moduleUrl('review-controller.js'));
  const { playbackController: playback } = await import(moduleUrl('playback-controller.js'));
  Object.assign(state, { currentRequest: 'active', activeReviewId: 'active',
    timelineRange: { start: 50, end: 170 }, playbackCursor: 110,
    reviewHistory: [{ id: 'active', rm: 120, rst: 150, status: 'active' }] });
  assert.equal(await review.deselect(true), true);
  assert.equal(selectedReview(), null);
  assert.equal(state.activeReviewId, 'active');
  assert.equal(state.timelineRange.end, 170);
  playback.seekTo(160);
  assert.equal(state.playbackCursor, 160);
  assert.equal(await review.selectReview('other'), false);
});


test('review names omit the internal suffix and preserve the sequence', async () => {
  const { reviewName } = await import(moduleUrl('state.js'));
  assert.equal(reviewName({ id: 'R001-123456' }), 'R001');
  assert.equal(reviewName({ id: 'R012-654321' }), 'R012');
  assert.equal(reviewName({ id: 'R1000-654321' }), 'R1000');
});

test('request reasons depend on origin and type and retain conditional details', async () => {
  const { reasonOptions, requestReason, opponentGamJeomReasons } = await import(moduleUrl('request-reasons.js'));
  assert.deepEqual(reasonOptions('coach', 'standard'), [
    'Reason pending', 'Technical points', 'Punch misidentification', 'Head Kick (no head PSS)',
    'Invalidation of gam-jeom and points reinstated',
    'Restoring points scored before a gam-jeom', 'Gam-jeom given to the wrong player',
    'Gam-jeom for the opponent', "Invalidation of opponent's technical points",
    "Invalidation of opponent's points following a gam-jeom", 'Other',
  ]);
  assert.deepEqual(reasonOptions('referee', 'standard'), [
    'Head kick after count', 'Pretending injury', 'Judge request technical',
    'Last action in the last 5 seconds',
  ]);
  for (const origin of ['coach', 'referee']) {
    assert.deepEqual(reasonOptions(origin, 'technical'), [
      'Reason pending', 'PSS test', 'Phantom points', 'Time', 'Scoreboard entry',
    ]);
    assert.throws(() => requestReason({ origin, issueType: 'technical', reason: 'Other', reasonOther: 'Details' }));
  }
  const base = { origin: 'coach', issueType: 'standard' };
  assert.equal(requestReason({ ...base, reason: 'Other', reasonOther: '  Video unavailable  ' }), 'Other: Video unavailable');
  assert.throws(() => requestReason({ ...base, reason: 'Other', reasonOther: '   ' }));
  for (const gamJeomReason of opponentGamJeomReasons) {
    assert.equal(requestReason({ ...base, reason: 'Gam-jeom for the opponent', gamJeomReason }), `Gam-jeom for the opponent: ${gamJeomReason}`);
  }
  assert.throws(() => requestReason({ ...base, reason: 'Gam-jeom for the opponent' }));
  assert.equal(requestReason({ ...base, reason: 'Reason pending', reasonOther: 'Ignored', gamJeomReason: 'Ignored' }), 'Reason pending');
});

test('annotation reasons share request options and preserve saved details and legacy reasons', async () => {
  const { annotationReason, parseReason, reasonOptions } = await import(moduleUrl('request-reasons.js'));
  const coach = { origin: 'coach', issueType: 'standard', reason: 'Reason pending' };
  assert.ok(reasonOptions('coach', 'standard').includes('Head Kick (no head PSS)'));
  assert.equal(annotationReason(coach, { reason: 'Head Kick (no head PSS)' }), 'Head Kick (no head PSS)');
  for (const saved of ['Other: Camera obstruction', 'Gam-jeom for the opponent: Falling down']) {
    const parsed = parseReason(saved);
    assert.equal(annotationReason(coach, {
      reason: parsed.reason, reasonOther: parsed.detail, gamJeomReason: parsed.detail,
    }), saved);
  }
  assert.throws(() => annotationReason(coach, { reason: 'Other', reasonOther: ' ' }));
  assert.throws(() => annotationReason({ origin: 'referee', issueType: 'technical' }, { reason: 'Other', reasonOther: 'Details' }));
  const legacy = { origin: 'coach', issueType: 'standard', annotation: { reason: 'Other / official correction' } };
  assert.equal(annotationReason(legacy, { reason: 'Other / official correction' }), 'Other / official correction');
  assert.equal(annotationReason(legacy, { reason: 'Technical points' }), 'Technical points');
});

test('round controls start and stop without advancing the selected round', async () => {
  const { state } = await import(moduleUrl('state.js'));
  const { roundController: round } = await import(moduleUrl('round-controller.js'));
  for (const number of [1,2,3,4]) {
    Object.assign(state, {match:{number:'101',round:number},round:number,roundPhase:'ready',timelineRange:{start:50,end:100},timelineFixedEnd:false});
    round.started(100);
    assert.equal(state.roundPhase,'running');assert.equal(state.timelineFixedEnd,false);
    round.stop(140);
    assert.equal(state.roundPhase,'stopped');assert.equal(state.timelineFixedEnd,true);
    assert.equal(state.timelineRange.end,140);assert.equal(state.isPlaying,false);
    assert.equal(state.match.round,number);assert.equal(state.round,number);
    assert.equal(state.match.recordingEnd,140);
    round.stop(160);assert.equal(state.timelineRange.end,140);
    round.started(180);assert.equal(state.roundPhase,'running');assert.equal(state.match.recordingEnd,null);
    assert.equal(state.match.round,number);
  }
  assert.equal(round.advance,undefined);
});

test('P pauses the timeline via its button while text-input shortcuts remain suppressed',async()=>{
  const {installKeyboard}=await import(moduleUrl('keyboard-controller.js'));
  const previous=global.document;let keydown,clicks=0;
  global.document={querySelector:selector=>selector==='[data-action="pause-timeline"]'?{click(){clicks++;}}:null,
    addEventListener:(type,handler)=>{assert.equal(type,'keydown');keydown=handler;}};
  try {
    installKeyboard();
    for(const key of ['p','P'])keydown({key,target:{tagName:'DIV'},preventDefault(){}});
    assert.equal(clicks,2);
    keydown({key:'p',target:{tagName:'INPUT'},preventDefault(){throw new Error('Typing must not be intercepted');}});
    assert.equal(clicks,2);
  }finally{global.document=previous;}
});
