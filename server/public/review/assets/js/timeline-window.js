import { state, notify } from "./state.js";

/** Apply after request-link selection so explicit bounds remain authoritative. */
export function applyTimelineWindow(window, keepCursor = false) {
  if (!window) return false;
  let start = window.start ?? state.timelineRange.start;
  let end = window.end ?? state.timelineRange.end;
  let startSource = window.start == null ? state.timelineStartSource : window.startSource;
  let endSource = window.end == null ? (state.timelineFixedEnd ? 'recording end' : 'current time') : window.endSource;
  if (start > end) {
    [start,end] = [end,start];
    [startSource,endSource] = [endSource,startSource];
  }
  state.timelineWindow = {start,end};
  state.timelineRange = {start,end};
  state.timelineStartSource = startSource;
  state.timelineEndSource = endSource;
  state.timelineFixedEnd = true;
  state.timelinePaused = true;
  state.isPlaying = false;
  state.playbackState = 'paused';
  state.playbackCursor = keepCursor ? Math.max(start,Math.min(end,state.playbackCursor)) : start;
  notify('timeline-window');
  return true;
}
