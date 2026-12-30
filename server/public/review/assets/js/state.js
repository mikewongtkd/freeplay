const listeners = new Set();

export const state = {
  ring: 1,
  timezone: undefined,
  match: null,
  round: null,
  roundPhase: "ready",
  currentView: "MCV",
  cameras: [],
  playbackCursor: 0,
  liveEdge: 0,
  playbackRate: 1,
  isPlaying: false,
  currentRequest: null,
  selectedReviewId: null,
  activeReviewId: null,
  pendingRequests: [],
  reviewHistory: [],
  aur: null,
  orphanAurs: [],
  rst: null,
  reviewClockSeconds: 0,
  reviewStatus: "monitoring",
  reviewResult: null,
  psselEvents: [],
  psselEnabled: false,
  timelineRange: { start: 0, end: 0 },
  timelineFixedEnd: false,
  timelineWindow: null,
  timelineEndSource: null,
  timelinePaused: false,
  reviewRequestPending: false,
  timelineStartSource: "page opened",
  selectedCamera: 1,
  playbackState: "live",
  zoom: 1,
  pan: { x: 0, y: 0 },
  scenarios: [],
  scenario: null,
  syncWarning: null,
  lastError: null,
  mediaError: null,
  mediaLoading: false,
};

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function notify(reason = "state-change") {
  listeners.forEach((listener) => listener(state, reason));
}
export function update(patch, reason) {
  const changed = Object.entries(patch).some(
    ([key, value]) => state[key] !== value,
  );
  if (!changed) return false;
  Object.assign(state, patch);
  notify(reason);
  return true;
}
export function selectedReview() {
  return (
    state.reviewHistory.find((review) => review.id === state.currentRequest) ||
    null
  );
}
export function activeReview() {
  return (
    state.reviewHistory.find((review) => review.id === state.activeReviewId) ||
    null
  );
}
export function queuedReview() {
  return (
    state.reviewHistory.find(
      (review) => review.id === state.selectedReviewId,
    ) || null
  );
}
export function replaceReviews(
  reviews,
  displayedId = state.currentRequest,
  workflow = {},
) {
  state.reviewHistory = reviews;
  state.pendingRequests = reviews.filter((review) =>
    ["pending", "selected"].includes(review.status),
  );
  state.selectedReviewId =
    workflow.selectedReviewId ??
    reviews.find((review) => review.status === "selected")?.id ??
    null;
  state.activeReviewId =
    workflow.activeReviewId ??
    reviews.find((review) => review.status === "active")?.id ??
    null;
  const preferred =
    displayedId || state.activeReviewId || state.selectedReviewId;
  state.currentRequest =
    preferred && reviews.some((review) => review.id === preferred)
      ? preferred
      : state.activeReviewId ||
        state.selectedReviewId ||
        null;
  syncSelectedReview();
}
export function syncSelectedReview() {
  const review = selectedReview();
  state.aur = review ? review.aur ?? null : orphanAur()?.aur ?? null;
  state.rst = review?.rst ?? null;
  state.reviewResult = review?.result ?? null;
  state.reviewStatus = review?.status || "monitoring";
}

export function orphanAur() {
  return state.orphanAurs.find(item => item.matchNumber === String(state.match?.number ?? "") && Number(item.round) === Number(state.match?.round ?? state.round));
}

export function matchReviews() {
  const number = String(state.match?.number ?? "");
  const round = Number(state.match?.round ?? state.round ?? 1);
  return state.reviewHistory.filter(review => {
    if (review.matchNumber == null || review.round == null)
      return review.rm >= state.timelineRange.start;
    return String(review.matchNumber) === number && Number(review.round) === round;
  }).sort((a, b) => a.rm - b.rm);
}

export function reviewName(review) {
  return String(review.id).replace(/^(R\d+)-\d{6}$/, "$1");
}
