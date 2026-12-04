import { state, notify } from "./state.js";

export const roundController = {
  started(start) {
    state.timelineWindow = null;
    state.timelineEndSource = null;
    state.roundPhase = "running";
    state.match.status = "active";
    state.match.recordingStart = start;
    state.match.recordingEnd = null;
    state.round = Number(state.match.round);
    state.timelineFixedEnd = false;
    state.timelinePaused = false;
    state.liveEdge = start;
    state.timelineRange.start = start;
    state.timelineRange.end = start;
    state.timelineStartSource = "round start";
    state.playbackCursor = start;
    state.isPlaying = false;
    state.playbackState = "paused";
    notify("seek");
  },
  stop(now) {
    if (state.roundPhase !== "running") return;
    state.timelineWindow = null;
    state.timelineEndSource = null;
    state.timelineRange.end = Math.max(state.timelineRange.start, now);
    state.liveEdge = state.timelineRange.end;
    state.timelineFixedEnd = true;
    state.isPlaying = false;
    state.playbackState = "paused";
    state.roundPhase = "stopped";
    state.match.status = "paused";
    state.match.recordingEnd = state.timelineRange.end;
    notify("play-pause");
  },
};
