import {
  state,
  notify,
  replaceReviews,
  selectedReview,
  activeReview,
  queuedReview,
  matchReviews,
  orphanAur,
} from "./state.js";
import { mockServer } from "./mock-server.js";
import { playbackController } from "./playback-controller.js";
import { serverClock } from "./server-clock.js";

const requestPrerollSeconds = 10;

function useResponse(response, selectedId) {
  if (response.data.orphanAurs) state.orphanAurs = response.data.orphanAurs;
  const serverTime = response.data.serverTime;
  if (serverTime?.epochSeconds != null)
    serverClock.anchor(serverTime.epochSeconds, "review-response");
  const displayedId =
    response.data.workflow?.activeReviewId ||
    (selectedId ?? state.currentRequest ?? response.data.workflow?.selectedReviewId);
  replaceReviews(response.data.reviews, displayedId, response.data.workflow);
  return response.data.review;
}
async function execute(operation) {
  try {
    state.lastError = null;
    return await operation();
  } catch (error) {
    state.lastError = error.message;
    notify("error");
    throw error;
  }
}

export const reviewController = {
  async createCoachRequest(side, options = {}) {
    return this.createRequest(side, { origin: "coach", ...options });
  },
  async createRequest(side, options = {}) {
    return execute(async () => {
      const previousId = state.currentRequest;
      const preserveActiveContext = !!(previousId || state.activeReviewId);
      const timestamp = Number(options.timestamp ?? serverClock.now());
      if (state.reviewRequestPending) return;
      const pauseForRequest = (options.startImmediately || !preserveActiveContext) && !state.activeReviewId;
      let response;
      try {
        if (pauseForRequest) {
          state.reviewRequestPending = true;
          if (!state.timelineFixedEnd && Number.isFinite(timestamp))
            state.timelineRange.end = Math.max(state.timelineRange.end, timestamp);
          playbackController.pause();
        }
        response = await mockServer.createRequest({
          ring: state.ring,
          side,
          matchNumber: state.match?.number ?? "",
          round: state.match?.round ?? state.round ?? 1,
          origin: options.origin || "coach",
          issueType: options.issueType || "standard",
          reason: options.reason || options.issues?.[0] || "",
          issues: options.issues || [],
          linkedReviewId: options.linkedReviewId || null,
          timestamp,
          preserveSelection: preserveActiveContext,
          startImmediately: options.startImmediately === true,
        });
      } finally {
        if (pauseForRequest) state.reviewRequestPending = false;
      }
      const review = useResponse(response, previousId);
      if (review.status === "active") {
        playbackController.seekTo(review.rm - requestPrerollSeconds, false);
        playbackController.syncServerTime(review.rst);
        notify("review-started");
        return review;
      }
      if (!preserveActiveContext)
        playbackController.seekTo(review.rm - requestPrerollSeconds, false);
      notify(preserveActiveContext ? "request-queued" : "request-created");
      return review;
    });
  },
  async startReview() {
    const review = queuedReview();
    if (!review || review.status !== "selected") return;
    return execute(async () => {
      const active = useResponse(
        await mockServer.startReview({ ring: state.ring, reviewId: review.id }),
        review.id,
      );
      state.isPlaying = false;
      state.playbackState = "paused";
      notify("review-started");
      return active;
    });
  },
  async resolveWithoutReview() {
    const review = selectedReview();
    if (!review) return;
    return execute(async () => {
      const result = useResponse(
        await mockServer.resolveWithoutReview({
          ring: state.ring,
          reviewId: review.id,
        }),
        review.id,
      );
      notify("review-updated");
      return result;
    });
  },
  async deleteRequest() {
    const review = selectedReview() || activeReview();
    if (!review) return false;
    return execute(async () => {
      useResponse(
        await mockServer.deleteRequest({
          ring: state.ring,
          reviewId: review.id,
        }),
        null,
      );
      playbackController.syncServerTime(state.liveEdge);
      notify("review-updated");
      return true;
    });
  },
  async markAUR(time = state.playbackCursor) {
    const review = activeReview() || selectedReview();
    if (!review) {
      return execute(async () => {
        const existing = orphanAur();
        const response = await mockServer.review("mark-orphan-aur", {ring:state.ring,matchNumber:state.match?.number,
          round:state.match?.round ?? state.round,time:Number(time),replace:!!existing,expectedVersion:existing?.version});
        useResponse(response);
        notify("review-updated");
        return orphanAur();
      });
    }
    if (!["active", "completed"].includes(review.status)) return;
    return execute(async () => {
      const result = useResponse(
        await mockServer.markAur({
          ring: state.ring,
          reviewId: review.id,
          time: Number(time),
        }),
        review.id,
      );
      notify("review-updated");
      return result;
    });
  },
  async setResult(result, details, reviewId = state.activeReviewId) {
    const review = activeReview();
    if (!review?.rst || review.id !== reviewId) return;
    return execute(async () => {
      const updated = useResponse(
        await mockServer.setResult({
          ring: state.ring,
          reviewId: review.id,
          result,
          details,
        }),
        review.id,
      );
      playbackController.goLive();
      notify("review-updated");
      return updated;
    });
  },
  async moveRequest(reviewId, time, expectedTime) {
    return execute(async () => {
      const response = await mockServer.review('move-request', {ring: state.ring, reviewId, time, expectedTime});
      const updated = useResponse(response);
      notify('review-updated');
      return updated;
    });
  },
  async annotate(annotation) {
    const review = selectedReview();
    if (!review) return;
    return execute(async () => {
      const updated = useResponse(
        await mockServer.annotate({
          ring: state.ring,
          reviewId: review.id,
          annotation,
        }),
        review.id,
      );
      notify("review-updated");
      return updated;
    });
  },
  async deselect(allowActive = false) {
    if (state.activeReviewId) {
      if (!allowActive) return false;
      state.currentRequest = null;
      syncDisplayedReview();
      notify("review-selected");
      return true;
    }
    return execute(async () => {
      const response = await mockServer.review("deselect", { ring: state.ring });
      replaceReviews(response.data.reviews, null, response.data.workflow);
      state.currentRequest = null;
      syncDisplayedReview();
      if (!state.timelineWindow) state.timelineRange.end = state.liveEdge;
      notify("review-selected");
      return true;
    });
  },
  openRequest(id) {
    const review = state.reviewHistory.find(item => item.id === id);
    if (!review) return false;
    // A report link opens the request for inspection without starting a formal
    // review or interrupting another operator's active review.
    const time = review.aur ?? review.rm;
    state.currentRequest = id;
    syncDisplayedReview();
    state.timelinePaused = true;
    if (!state.timelineWindow) {
      state.timelineRange.start = Math.min(state.timelineRange.start, review.rm, time);
      state.timelineRange.end = Math.max(state.timelineRange.end, review.rm, time);
    }
    playbackController.seekTo(time, false);
    notify("review-selected");
    return true;
  },
  async selectReview(id, timestamp, startImmediately = false) {
    const target = state.reviewHistory.find((review) => review.id === id);
    if (!target || (state.activeReviewId && state.activeReviewId !== id))
      return false;
    if (["pending", "selected"].includes(target.status))
      await execute(async () => {
        const response = await mockServer.selectReview({ ring: state.ring, reviewId: id, startImmediately });
        const review = useResponse(response, id);
        if (review.status === "active") playbackController.syncServerTime(review.rst);
      });
    else {
      state.currentRequest = id;
      syncDisplayedReview();
    }
    const review = selectedReview();
    if (!state.activeReviewId && !state.timelineWindow) state.timelineRange.end = state.liveEdge;
    playbackController.seekTo(timestamp ?? review.rm, false);
    notify("review-selected");
    return true;
  },
  previous() {
    if (state.activeReviewId) return;
    const reviews = matchReviews();
    const i = reviews.findIndex(review => review.id === state.currentRequest);
    const target = i >= 0 ? reviews[i - 1]
      : [...reviews].reverse().find(review => review.rm < state.playbackCursor);
    if (target) return this.selectReview(target.id, undefined, true);
  },
  next() {
    if (state.activeReviewId) return;
    const reviews = matchReviews();
    const i = reviews.findIndex(review => review.id === state.currentRequest);
    const target = i >= 0 ? reviews[i + 1]
      : reviews.find(review => review.rm > state.playbackCursor);
    if (target) return this.selectReview(target.id, undefined, true);
  },
  jumpAur() {
    const review = selectedReview() || orphanAur();
    if (review?.aur != null) playbackController.seekTo(review.aur);
  },
};

function syncDisplayedReview() {
  const review = selectedReview();
  state.aur = review ? review.aur ?? null : orphanAur()?.aur ?? null;
  state.rst = review?.rst ?? null;
  state.reviewStatus = review?.status || "monitoring";
  state.reviewResult = review?.result ?? null;
}
