import { state, activeReview, reviewName, orphanAur } from "./state.js";
import { playbackController, timelineGrowthPaused } from "./playback-controller.js";

const $ = window.jQuery;
const tickIntervalSeconds = 10;
const pixelsPerSecond = 10;
function pct(time) {
  const span = Math.max(
    0.001,
    state.timelineRange.end - state.timelineRange.start,
  );
  return Math.max(
    0,
    Math.min(100, ((time - state.timelineRange.start) / span) * 100),
  );
}
function px(time) {
  return Math.max(
    0,
    Math.min(
      state.timelineRange.end - state.timelineRange.start,
      time - state.timelineRange.start,
    ),
  ) * pixelsPerSecond;
}
function timelineWidth() {
  return Math.max(
    1,
    (state.timelineRange.end - state.timelineRange.start) * pixelsPerSecond,
  );
}
function followsLiveEdge() {
  return !state.timelinePaused && !state.timelineFixedEnd && !state.currentRequest && !state.activeReviewId;
}
function timeLabel(time, milliseconds = false) {
  const date = new Date(time * 1000);
  return date.toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    ...(milliseconds ? { fractionalSecondDigits: 3 } : {}),
  });
}
function elapsedLabel(time) {
  const seconds = Math.max(0, Math.floor(time - state.timelineRange.start));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String( seconds % 60 ).padStart( 2, "0" )}`;
}
function gapAt(camera, time) {
  return (
    !camera.available ||
    camera.gaps?.some((gap) => time >= gap.start && time <= gap.end)
  );
}
function marker(review, type, time, label, className) {
  if (time < state.timelineRange.start || (state.timelineWindow && time > state.timelineRange.end)) return "";
  return `<button class="annotation-marker ${className}" style="left:${px(time)}px" data-review-id="${review.id}" data-time="${time}" title="${reviewName(review)} · ${label}: ${timeLabel(time, true)}"><span>${type === "rm" ? reviewName(review) : label}</span></button>`;
}

function cameraStatusSegments(camera) {
  const segments = [],
    end = state.timelineRange.end;
  let cursor = state.timelineRange.start,
    status = "unavailable";
  (camera.realtimeSegments || []).forEach((transition) => {
    if (transition.start <= cursor) {
      status = transition.status;
      return;
    }
    if (transition.start >= end) return;
    segments.push({ start: cursor, end: transition.start, status });
    cursor = transition.start;
    status = transition.status;
  });
  segments.push({ start: cursor, end, status });
  return segments;
}

function ensureTicks() {
  const container = document.getElementById("timelineTicks");
  const duration = Math.max(0, state.timelineRange.end - state.timelineRange.start);
  const tickCount = Math.floor(duration / tickIntervalSeconds) + 1;
  if (container.children.length === tickCount) return;
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < tickCount; i++) {
    const span = document.createElement("span");
    span.style.left = `${i * tickIntervalSeconds * pixelsPerSecond}px`;
    fragment.append(span);
  }
  container.replaceChildren(fragment);
}

export const timelineController = {
  initialize() {
    const scroll = document.getElementById("timelineScroll");
    scroll.addEventListener("scroll", () => {
      if (followsLiveEdge()) scroll.scrollLeft = scroll.scrollWidth;
    });
    ensureTicks();
    this.renderTracks();
    this.renderAnnotations();
    this.renderPsselEvents();
    this.updateDynamic();
  },
  renderTracks() {
    $("#timelineTracks").html(
      state.cameras
        .map((camera) => {
          const statusSegments = cameraStatusSegments(camera)
            .map(
              (segment) =>
                `<span class="track-segment ${segment.status}" data-start="${segment.start}" data-end="${segment.end}"></span>`,
            )
            .join("");
          const gaps = (camera.gaps || [])
            .filter((gap) => gap.end >= state.timelineRange.start)
            .map(
              (gap) =>
                `<span class="track-gap" data-start="${gap.start}" data-end="${gap.end}"></span>`,
            )
            .join("");
          return `<div class="timeline-track" data-camera-track="${camera.id}"><span class="track-label">CAM ${camera.id}</span><div class="track-line">${statusSegments}${gaps}</div></div>`;
        })
        .join(""),
    );
    this.updateTrackState();
    this.updatePositions();
  },
  updateTrackState() {
    state.cameras.forEach((camera) => {
      const displayed =
        state.currentView === "MCV" || state.selectedCamera === camera.id;
      const realtimeAvailable = ["ready", "playing", "paused"].includes(
        camera.realtimeStatus,
      );
      const unavailable =
        state.currentView === "MCV" ? !realtimeAvailable : !camera.available;
      $(`[data-camera-track="${camera.id}"] .track-line`)
        .toggleClass("segmented", state.currentView === "MCV")
        .toggleClass("displayed", state.currentView !== "MCV" && displayed)
        .toggleClass("available", state.currentView !== "MCV" && !displayed)
        .toggleClass("unavailable", state.currentView !== "MCV" && unavailable);
    });
  },
  renderAnnotations() {
    const orphan = orphanAur();
    const orphanMarker = orphan && orphan.aur >= state.timelineRange.start && (!state.timelineWindow || orphan.aur <= state.timelineRange.end)
      ? `<button class="annotation-marker aur-mark orphan-aur-mark" data-orphan-aur="true" data-time="${orphan.aur}" style="left:${px(orphan.aur)}px" title="Orphaned Action — Review Marker required"><span>Action · RM required</span></button>` : "";
    $("#timelineAnnotations").html(
      state.reviewHistory
        .filter((review) => state.timelineWindow
          ? [review.rm,review.aur].some(time => time != null && time >= state.timelineRange.start && time <= state.timelineRange.end)
          : review.rm >= state.timelineRange.start)
        .map((review) => {
          const className = `${review.side || "chung"} ${review.issueType === "technical" ? "technical" : ""} ${review.origin === "referee" ? "referee" : ""}`;
          const locked =
            state.activeReviewId && state.activeReviewId !== review.id;
          let html = "";
          html += marker(
            review,
            "rm",
            review.rm,
            "RM",
            `request-mark ${className} ${review.id === state.currentRequest ? "selected" : ""} ${locked ? "locked" : ""}`,
          );
          if (review.aur != null)
            html += marker(
              review,
              "aur",
              review.aur,
              "ACT",
              "aur-mark",
            );
          if (review.id === state.currentRequest && review.aur != null) {
            html += `<div class="aur-connector ${review.side}" data-start="${Math.min(review.rm, review.aur)}" data-end="${Math.max(review.rm, review.aur)}"></div>`;
          }
          return html;
        })
        .join("") + orphanMarker,
    );
    this.updatePositions();
  },
  renderPsselEvents() {
    $("#psselEvents").html(
      state.psselEvents
        .filter((event) => event.time >= state.timelineRange.start)
        .map(
          (event) =>
            `<button class="pssel-marker pssel-${event.type} ${event.side || ""}" style="left:${px(event.time)}px" data-pssel-id="${event.id}" data-time="${event.time}" title="${event.label} · ${timeLabel(event.time, true)}${event.score ? ` · ${event.score}` : ""}"><i class="fa-solid ${event.type === "score" ? "fa-bolt" : event.type === "penalty" ? "fa-square" : event.type === "pause" ? "fa-pause" : event.type === "resume" ? "fa-play" : "fa-flag"}"></i></button>`,
        )
        .join(""),
    );
    this.updatePositions();
  },
  updatePositions() {
    document.querySelectorAll("#timeline [data-time]").forEach((node) => {
      node.style.left = `${px(Number(node.dataset.time))}px`;
    });
    document.querySelectorAll("#timeline .aur-connector").forEach((node) => {
      node.style.left = `${px(Number(node.dataset.start))}px`;
      node.style.width = `${Math.max(1, px(Number(node.dataset.end)) - px(Number(node.dataset.start)))}px`;
    });
    document.querySelectorAll("#timeline .track-gap").forEach((node) => {
      node.style.left = `${px(Number(node.dataset.start))}px`;
      node.style.width = `${Math.max(1, px(Number(node.dataset.end)) - px(Number(node.dataset.start)))}px`;
    });
    document.querySelectorAll("#timeline .track-segment").forEach((node) => {
      node.style.left = `${px(Number(node.dataset.start))}px`;
      node.style.width = `${Math.max(1, px(Number(node.dataset.end)) - px(Number(node.dataset.start)))}px`;
    });
  },
  updateDynamic() {
    const scroll = document.getElementById("timelineScroll");
    document.getElementById("timeline").style.width = `${timelineWidth()}px`;
    document
      .querySelectorAll("#timeline .track-line.segmented")
      .forEach((line) => {
        const segments = line.querySelectorAll(".track-segment");
        if (segments.length)
          segments[segments.length - 1].dataset.end = state.timelineRange.end;
      });
    this.updatePositions();
    $(".timeline-panel").toggleClass("review-chung", activeReview()?.side === "chung").toggleClass("review-hong", activeReview()?.side === "hong");
    $("#playbackCursor").css("left", `${px(state.playbackCursor)}px`);
    $("#liveEdge").css("left", `${px(state.liveEdge)}px`);
    $("#timeline").attr("aria-valuenow", pct(state.playbackCursor).toFixed(1));
    ensureTicks();
    [...document.getElementById("timelineTicks").children].forEach(
      (tick, i) => {
        const relativeTime = i * tickIntervalSeconds;
        const time = state.timelineRange.start + relativeTime;
        tick.style.left = `${px(time)}px`;
        tick.textContent = elapsedLabel(time);
      },
    );
    const endSource = state.timelineWindow ? state.timelineEndSource : state.timelineFixedEnd
      ? "recording end"
      : timelineGrowthPaused()
        ? "paused"
        : "current time";
    $("#timelineRangeLabel").text(
      `${timeLabel(state.timelineRange.start)} (${state.timelineStartSource}) – ${timeLabel(state.timelineRange.end)} (${endSource})`,
    );
    if (followsLiveEdge()) scroll.scrollLeft = scroll.scrollWidth;
  },
  scrollToCursor() {
    const scroll = document.getElementById("timelineScroll");
    const timeline = document.getElementById("timeline");
    const cursorLeft = timeline.getBoundingClientRect().left + px(state.playbackCursor);
    const viewportCenter = scroll.getBoundingClientRect().left + scroll.clientWidth / 2;
    scroll.scrollLeft += cursorLeft - viewportCenter;
  },
  positionFromEvent(event) {
    const rect = document.getElementById("timeline").getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width),
    );
    return (
      state.timelineRange.start +
      ratio * (state.timelineRange.end - state.timelineRange.start)
    );
  },
  seekFromEvent(event) {
    const time = this.positionFromEvent(event);
    const camera = state.cameras.find(
      (item) => item.id === state.selectedCamera,
    );
    if (state.currentView !== "MCV" && gapAt(camera, time)) return false;
    playbackController.seekTo(time);
    return true;
  },
  format: timeLabel,
};
