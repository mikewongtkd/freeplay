import { state, notify, update, activeReview, selectedReview, syncSelectedReview } from "./state.js";

const frame = 1 / 30;
export function requestPlaybackLimit() {
  const review = selectedReview();
  return state.timelineWindow || state.activeReviewId || !review ? undefined : Math.max(review.rm, review.aur ?? review.rm);
}

export function timelineGrowthPaused() {
  return state.timelinePaused || state.reviewRequestPending || !!state.activeReviewId || !!selectedReview();
}

function playbackEnd() {
  return Math.min(state.timelineRange.end, requestPlaybackLimit() ?? Infinity);
}

function clamp(time) {
  return Math.max(
    state.timelineRange.start,
    Math.min(playbackEnd(), time),
  );
}

export const playbackController = {
  pauseTimeline() {
    state.timelinePaused = true;
    this.pause();
  },
  seekTo(time, emit = true) {
    state.playbackCursor = clamp(Number(time));
    state.isPlaying = false;
    state.playbackState =
      !state.timelinePaused && !state.timelineFixedEnd && !state.activeReviewId && !selectedReview() && Math.abs(state.liveEdge - state.playbackCursor) < 0.05
        ? "live"
        : "paused";
    if (emit) notify("seek");
  },
  seekRelative(seconds) {
    this.seekTo(state.playbackCursor + Number(seconds));
  },
  stepFrame(direction) {
    state.playbackCursor = clamp(
      state.playbackCursor + frame * Number(direction),
    );
    state.isPlaying = false;
    state.playbackState = "frame stepping";
    notify("frame-step");
  },
  pause() {
    state.isPlaying = false;
    state.playbackState = "paused";
    notify("play-pause");
  },
  playPause() {
    if (state.isPlaying) return this.pause();
    state.isPlaying = true;
    state.playbackState = "playing";
    notify("play-pause");
  },
  setRate(rate) {
    state.playbackRate = Number(rate);
    state.isPlaying = true;
    state.playbackState = state.playbackRate < 0 ? "reverse review" : "playing";
    notify("rate");
  },
  goLive(liveEdge = state.liveEdge) {
    if (activeReview()) { this.seekTo(activeReview().rm); return; }
    state.timelineWindow = null;
    state.timelineEndSource = null;
    state.timelinePaused = false;
    state.timelineFixedEnd = false;
    if (Number.isFinite(liveEdge)) state.liveEdge = Math.max(state.timelineRange.start, liveEdge);
    state.currentRequest = null;
    syncSelectedReview();
    state.timelineRange.end = state.liveEdge;
    state.playbackCursor = state.liveEdge;
    state.isPlaying = true;
    state.playbackRate = 1;
    state.playbackState = "live";
    notify("go-live");
  },
  syncServerTime(serverSeconds) {
    if (state.timelineFixedEnd) return;
    state.liveEdge = Number(serverSeconds);
    if (!timelineGrowthPaused())
      state.timelineRange.end = state.liveEdge;
    if (state.playbackState === "live" && !timelineGrowthPaused()) state.playbackCursor = state.liveEdge;
  },
  advance(deltaSeconds) {
    if (!state.isPlaying || state.playbackState === "live") return false;
    const next = clamp(
      state.playbackCursor + deltaSeconds * state.playbackRate,
    );
    state.playbackCursor = next;
    if (next >= playbackEnd() || next <= state.timelineRange.start) {
      state.isPlaying = false;
      state.playbackState = "paused";
    }
    return true;
  },
  fit() {
    update({ zoom: 1, pan: { x: 0, y: 0 } }, "fit");
  },
  zoom(delta) {
    update(
      { zoom: Math.max(1, Math.min(3, state.zoom + Number(delta))) },
      "zoom",
    );
  },
  pan(x, y) {
    update(
      {
        pan: {
          x: Math.max(-50, Math.min(50, state.pan.x + x)),
          y: Math.max(-50, Math.min(50, state.pan.y + y)),
        },
      },
      "pan",
    );
  },
};
