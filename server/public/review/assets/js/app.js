import { applyTimelineWindow } from "./timeline-window.js";
import { registerReviewLaptop } from "./laptop-presence.js";
import {fillAnnotationTimes} from "./annotation-times.js";
import { installMarkerDrag } from "./marker-drag.js";
import { matchChoice, matchRoundPhase } from "./match-inputs.js";
import { roundController } from "./round-controller.js";
import { parseReason, requestReason, updateRequestReasons, updateRequestReasonDetails, fillAnnotationReasons, updateAnnotationReasonDetails, annotationReason, updateAnnotationIssueDetails, annotationIssues } from "./request-reasons.js";
import {
  state,
  subscribe,
  replaceReviews,
  selectedReview,
  matchReviews,
  reviewName,
  activeReview,
  notify,
  syncSelectedReview,
  orphanAur,
} from "./state.js";
import { mockServer } from "./mock-server.js";
import { reviewController } from "./review-controller.js";
import { playbackController, requestPlaybackLimit, timelineGrowthPaused } from "./playback-controller.js";
import { cameraController } from "./camera-controller.js";
import { timelineController } from "./timeline-controller.js";
import { psselController } from "./pssel-controller.js";
import { installKeyboard } from "./keyboard-controller.js";
import { serverClock } from "./server-clock.js";
import { notificationController } from "./notification-controller.js";
import { MediaController } from "./media-controller.js";
import { McvLiveController } from "./mcv-live-controller.js";

const $ = window.jQuery;
const resultLabels = {
  accepted: "Accepted",
  rejected: "Rejected",
  ivr_issue: "Rejected: IVR Issue",
  resolved_without_review: "Resolved without Review",
};
const originLabels = { coach: "Coach", referee: "Referee" };
const issueTypeLabels = { standard: "Team (Red or Blue)", technical: "Technical (Green)" };
let animationFrame = null;
let roundActionPending = false;
let lastFrameMs = 0;
let renderedPlaybackRate = null;
let renderedPlaying = null;
let renderedClockClass = null;
let mcvDriftMs = 0;
const mcvMediaStates = new Map(
  [1, 2, 3].map((camera) => [camera, { status: "idle", error: null }]),
);
function recordMcvCameraStatus(cameraId, mediaState) {
  const camera = state.cameras.find((item) => item.id === cameraId);
  if (!camera) return;
  const modality = ["ready", "playing", "paused"].includes(mediaState)
    ? "displayed"
    : "unavailable";
  camera.realtimeStatus = mediaState;
  camera.realtimeSegments ??= [];
  if (camera.realtimeSegments.at(-1)?.status !== modality) {
    camera.realtimeSegments.push({
      start: serverClock.now(),
      status: modality,
    });
  }
  timelineController.renderTracks();
}
const mediaController = new MediaController({
  video: document.getElementById("scvMedia"),
  scene: document.getElementById("scvScene"),
  onTime: (epochSeconds) => {
    if (state.currentView === "MCV") return;
    if (state.playbackState === "live") return;
    const limit = requestPlaybackLimit();
    if (limit != null && epochSeconds >= limit && state.isPlaying) {
      playbackController.seekTo(limit);
      return;
    }
    state.playbackCursor = Math.max(
      state.timelineRange.start,
      Math.min(state.timelineRange.end, limit ?? Infinity, epochSeconds),
    );
    updateTimeSensitiveValues();
  },
  onState: (mediaState, detail) => {
    if (mediaState === "loading") {
      state.mediaLoading = true;
      state.mediaError = null;
      updateCameraValues();
    }
    if (mediaState === "error") {
      state.mediaLoading = false;
      state.mediaError = detail?.message || "Replay media error.";
      state.lastError = state.mediaError;
      state.isPlaying = false;
      if (state.playbackState === "live") state.playbackState = "paused";
      notify("error");
      updateCameraValues();
    }
    if (mediaState === "ready") {
      state.mediaLoading = false;
      state.mediaError = null;
      state.lastError = null;
      renderStatus();
      updateCameraValues();
      syncAnimationLoop();
    }
  },
});
const mcvEntries = [1, 2, 3].map((camera) => ({
  camera,
  controller: new MediaController({
    video: document.getElementById(`mcvMedia${camera}`),
    scene: document.getElementById(`mcvScene${camera}`),
    onState: (mediaState, detail) => {
      const current = mcvMediaStates.get(camera);
      current.status = mediaState;
      current.error =
        mediaState === "error"
          ? detail?.message || "Replay media error."
          : null;
      recordMcvCameraStatus(camera, mediaState);
      updateCameraValues();
      renderStatus();
    },
  }),
}));
const mcvLiveController = new McvLiveController(mcvEntries, {
  onState: (camera, mediaState, detail) => {
    const current = mcvMediaStates.get(camera);
    current.status = mediaState;
    current.error = detail?.message || null;
    recordMcvCameraStatus(camera, mediaState);
    updateCameraValues();
    renderStatus();
  },
  onSync: ({ driftMs }) => {
    const warningChanged = mcvDriftMs > 100 !== driftMs > 100;
    mcvDriftMs = driftMs;
    if (warningChanged) renderStatus();
  },
});

function setText(selector, value) {
  const node = document.querySelector(selector);
  if (node && node.textContent !== String(value))
    node.textContent = String(value);
}
function setClass(selector, value) {
  const node = document.querySelector(selector);
  if (node && node.className !== value) node.className = value;
}
function formatTime(time, ms = true) {
  return time == null ? "—" : timelineController.format(time, ms);
}
function cameraAtCursor(camera) {
  return (
    camera.available &&
    !(camera.gaps || []).some(
      (gap) =>
        state.playbackCursor >= gap.start && state.playbackCursor <= gap.end,
    )
  );
}
function statusClass(camera) {
  return cameraAtCursor(camera)
    ? "text-bg-success"
    : camera.available
      ? "text-bg-warning"
      : "text-bg-secondary";
}
function statusLabel(camera) {
  return cameraAtCursor(camera)
    ? "AVAILABLE"
    : camera.available
      ? "GAP"
      : "UNAVAILABLE";
}
let toastSequence = 0;
function toast(message, tone = "primary") {
  const id = `toast-${Date.now()}-${++toastSequence}`;
  $("#toastRegion").append(
    `<div id="${id}" class="toast border-${tone}" role="status" aria-live="polite" aria-atomic="true"><div class="toast-body d-flex justify-content-between gap-3"><span>${$("<div>").text(message).html()}</span><button class="btn-close" data-bs-dismiss="toast" aria-label="Close"></button></div></div>`,
  );
  const element = document.getElementById(id);
  element.addEventListener("hidden.bs.toast", () => element.remove(), {once:true});
  bootstrap.Toast.getOrCreateInstance(element, {delay:4500}).show();
}

let aurConfirmationPending = false;
let aurPlacementPending = false;
function confirmAurReplacement(review, replacementTime) {
  if (aurConfirmationPending) return Promise.resolve(false);
  const element = document.getElementById("replaceAurModal"),
    form = document.getElementById("replaceAurForm"),
    confirm = document.getElementById("replaceAurConfirm");
  if (!element || !form || !confirm) return Promise.resolve(false);
  aurConfirmationPending = true;
  setText("#replaceAurExisting", formatTime(review.aur));
  setText("#replaceAurNew", formatTime(replacementTime));
  const modal = bootstrap.Modal.getOrCreateInstance(element);
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      form.removeEventListener("submit", submit);
      element.removeEventListener("hidden.bs.modal", hidden);
      element.removeEventListener("shown.bs.modal", shown);
      element.removeEventListener("keydown", keydown);
    };
    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      aurConfirmationPending = false;
      cleanup();
      resolve(accepted);
    };
    const submit = (event) => {
      event.preventDefault();
      finish(true);
      modal.hide();
    };
    const hidden = () => finish(false);
    const shown = () => confirm.focus();
    const keydown = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      form.requestSubmit(confirm);
    };
    form.addEventListener("submit", submit);
    element.addEventListener("hidden.bs.modal", hidden);
    element.addEventListener("shown.bs.modal", shown);
    element.addEventListener("keydown", keydown);
    modal.show();
  });
}

let pendingDecision = null;
function openRequestModal(result) {
  const review = activeReview();
  if (pendingDecision || !review?.rst) return;
  pendingDecision = { result, reviewId: review.id };
  const form = document.getElementById("requestForm");
  form.reset();
  document.getElementById("requestOrigin").value = review.origin || "coach";
  document.getElementById("requestIssueType").value = review.issueType || "standard";
  updateRequestReasons();
  const saved = parseReason(review.reason || "Reason pending");
  const reason = document.getElementById("requestReason");
  if ([...reason.options].some(option => option.value === saved.reason)) {
    reason.value = saved.reason;
    if (saved.reason === "Other")
      document.getElementById("requestReasonOther").value = saved.detail;
    if (saved.reason === "Gam-jeom for the opponent")
      document.getElementById("requestGamJeomReason").value = saved.detail;
  }
  updateRequestReasonDetails();
  const side = review.side === "chung" ? "Chung" : "Hong";
  setText("#requestModalContext", `${side} · ${reviewName(review)} · ${resultLabels[result]}`);
  bootstrap.Modal.getOrCreateInstance(document.getElementById("requestModal")).show();
}

async function submitDecision(event) {
  event.preventDefault();
  if (!pendingDecision || pendingDecision.saving) return;
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const decision = pendingDecision;
  const button = form.querySelector('[type="submit"]');
  decision.saving = true;
  button.disabled = true;
  try {
    const fields = Object.fromEntries(new FormData(form));
    const saved = await reviewController.setResult(decision.result, {
      origin: fields.origin, issueType: fields.issueType, reason: requestReason(fields),
    }, decision.reviewId);
    if (!saved) throw new Error("This review is no longer active.");
    decision.saving = false;
    bootstrap.Modal.getInstance(document.getElementById("requestModal")).hide();
    const tone = decision.result === "accepted" ? "success" : decision.result === "ivr_issue" ? "warning" : "danger";
    toast(`${resultLabels[decision.result]} recorded. Review clock stopped.`, tone);
  } catch (error) {
    toast(error.message, "warning");
  } finally {
    decision.saving = false;
    button.disabled = false;
  }
}

let deleteRequestConfirmationPending = false;
function confirmRequestDeletion(review) {
  if (deleteRequestConfirmationPending) return Promise.resolve(false);
  const element = document.getElementById("deleteRequestModal"),
    form = document.getElementById("deleteRequestForm"),
    confirm = document.getElementById("deleteRequestConfirm");
  if (!element || !form || !confirm) return Promise.resolve(false);
  deleteRequestConfirmationPending = true;
  setText("#deleteRequestId", `${reviewName(review)} · ${review.side === "chung" ? "Chung" : "Hong"}`);
  setText("#deleteRequestRm", formatTime(review.rm));
  const modal = bootstrap.Modal.getOrCreateInstance(element);
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      form.removeEventListener("submit", submit);
      element.removeEventListener("hidden.bs.modal", hidden);
      element.removeEventListener("shown.bs.modal", shown);
    };
    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      deleteRequestConfirmationPending = false;
      cleanup();
      resolve(accepted);
    };
    const submit = (event) => {
      event.preventDefault();
      finish(true);
      modal.hide();
    };
    const hidden = () => finish(false);
    const shown = () => confirm.focus();
    form.addEventListener("submit", submit);
    element.addEventListener("hidden.bs.modal", hidden);
    element.addEventListener("shown.bs.modal", shown);
    modal.show();
  });
}

function renderHeaderStructure() {
  const waiting=state.psselEnabled && !state.pssMatchIdentity;
  setText("#headerRing", `Ring ${state.ring}`);
  setText("#headerDivision", waiting ? "Waiting for PSS match information" : state.match?.division || (state.match?.number ? `Match ${state.match.number}` : "Match information"));
  setText("#headerStage", waiting ? "" : state.match?.stage || "");
  setText("#headerMatchNumber", psselController.enabled && !waiting ? `Match ${state.match?.number || "—"} ·` : "");
  $("#headerMatchNumber").toggleClass("d-none", !psselController.enabled);
}

function updateHeaderClock() {
  setText(
    "#headerClock",
    new Date(serverClock.now() * 1000).toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  );
}

function updateLiveStatus() {
  const usable = state.cameras.some(cameraAtCursor);
  $("#liveStatus").toggleClass("offline", !usable);
  setText("#liveStatusText", usable ? "Live" : "Video unavailable");
}

function renderCameraOptions() {
  const selected =
    state.cameras.find((camera) => camera.id === state.selectedCamera) ||
    state.cameras[0];
  if (!selected) return;
  $("#cameraSelect").html(
    state.cameras
      .map(
        (camera) =>
          `<option value="${camera.id}" ${camera.id === selected.id ? "selected" : ""} ${camera.available ? "" : "disabled"}>CAM ${camera.id} · ${camera.name}${camera.available ? "" : " · unavailable"}</option>`,
      )
      .join(""),
  );
  state.cameras.forEach((camera) =>
    setText(`[data-camera-name="${camera.id}"]`, camera.name),
  );
}

function updateCameraValues() {
  state.cameras.forEach((camera) => {
    const media =
      state.currentView === "MCV" ? mcvMediaStates.get(camera.id) : null;
    const loading = media?.status === "loading",
      failed = media?.status === "error",
      unavailable = media?.status === "unavailable";
    const mediaLive = ["ready", "playing"].includes(media?.status);
    const badgeClass = failed
      ? "text-bg-danger"
      : loading
        ? "text-bg-warning"
        : mediaLive
          ? "text-bg-success"
          : unavailable
            ? "text-bg-secondary"
            : statusClass(camera);
    const badgeLabel = failed
      ? "ERROR"
      : loading
        ? "LOADING"
        : mediaLive
          ? "LIVE"
          : unavailable
            ? "UNAVAILABLE"
            : statusLabel(camera);
    setClass(
      `[data-camera-state="${camera.id}"]`,
      `camera-state badge ${badgeClass}`,
    );
    setText(`[data-camera-state="${camera.id}"]`, badgeLabel);
    $(`[data-camera-unavailable="${camera.id}"]`).toggleClass(
      "visible",
      !cameraAtCursor(camera) || loading || failed || unavailable,
    );
    setClass(
      `[data-camera-unavailable-icon="${camera.id}"]`,
      `fa-solid fa-${loading ? "spinner fa-spin" : "video-slash"}`,
    );
    setText(
      `[data-camera-unavailable-title="${camera.id}"]`,
      loading
        ? "Loading live video"
        : failed
          ? "Live video unavailable"
          : "No video available",
    );
    setText(
      `[data-camera-unavailable-detail="${camera.id}"]`,
      loading
        ? "Retrieving completed camera GOPs…"
        : media?.error || "Camera unavailable at this time",
    );
    setText(
      `[data-video-time="${camera.id}"]`,
      formatTime(state.playbackCursor),
    );
    $(`[data-camera-tile="${camera.id}"]`)
      .attr("aria-disabled", camera.available ? "false" : "true")
      .toggleClass("unavailable", !cameraAtCursor(camera));
  });
  const selected =
    state.cameras.find((camera) => camera.id === state.selectedCamera) ||
    state.cameras[0];
  if (!selected) return;
  setText("#scvCameraLabel", `CAM ${selected.id}`);
  setText("#scvCameraName", selected.name);
  setClass("#scvCameraState", `camera-state badge ${statusClass(selected)}`);
  setText("#scvCameraState", statusLabel(selected));
  const mediaUnavailable =
    !cameraAtCursor(selected) || !!state.mediaError || state.mediaLoading;
  $("#scvUnavailable").toggleClass("visible", mediaUnavailable);
  setText("#scvTimecode", formatTime(state.playbackCursor));
  setClass(
    "#scvUnavailableIcon",
    `fa-solid fa-${state.mediaLoading ? "spinner fa-spin" : "video-slash"}`,
  );
  setText(
    "#scvUnavailableTitle",
    state.mediaLoading
      ? "Loading replay"
      : state.mediaError
        ? "Replay unavailable"
        : "No video available",
  );
  setText(
    "#scvUnavailableDetail",
    state.mediaLoading
      ? "Retrieving retained camera media…"
      : state.mediaError || "Choose another camera",
  );
}

function updateScvTransform() {
  const selected =
    state.cameras.find((camera) => camera.id === state.selectedCamera) ||
    state.cameras[0];
  if (!selected) return;
  $("#scvScene")
    .removeClass("camera-scene-1 camera-scene-2 camera-scene-3")
    .addClass(`camera-scene-${selected.id}`)
    .css("--zoom", state.zoom)
    .css("--pan-x", `${state.pan.x}%`)
    .css("--pan-y", `${state.pan.y}%`);
}

function renderReview() {
  const review = selectedReview() || activeReview(),
    has = !!review,
    active = review?.status === "active",
    final = ["completed", "resolved_without_review"].includes(review?.status);
  const waiting=state.psselEnabled && !state.pssMatchIdentity;
  $("#requestMatchNumber").val(waiting ? "" : state.match?.number || "");
  $("#requestMatchRound").val(waiting ? "" : state.match?.round || 1);
  $("#requestDivInfo").text(waiting ? "Waiting for PSS match information" : [state.match?.division, state.match?.stage].filter(Boolean).join(" · "));
  $("#deleteButton")
    .toggleClass("d-none", !has || review?.status === "completed")
    .prop("disabled", !has || review?.status === "completed");
  $("#formalResults").toggleClass("d-none", !active);
  $("#annotationSection").toggleClass("d-none", !final);
  $("#reviewClock").toggleClass("d-none", !active);
  updateReviewClock();
  renderPendingQueue();
}

function renderPendingQueue() {
  const locked = !!state.activeReviewId;
  const reviews = matchReviews();
  const escape = value => $("<div>").text(String(value ?? "")).html().replaceAll('"', "&quot;");
  const label = review => {
    const outcomes = {
      accepted: ["success", "Accepted"],
      rejected: ["danger", "Rejected"],
      ivr_issue: ["warning", "Rejected, IVR issues"],
    };
    const status = review.id === state.currentRequest && review.status === "pending" ? "selected" : review.status;
    const [color, text] = outcomes[review.result] || ["secondary", String(status || "pending").replaceAll("_", " ")];
    return `<strong>${review.side === "chung" ? "Chung" : "Hong"} ${escape(reviewName(review))}</strong> <span class="badge text-bg-${color}">${escape(text)}</span>`;
  };
  const selected = reviews.find(review => review.id === state.currentRequest);
  $("#reviewQueueToggle")
    .html(selected ? label(selected) : "No Review Selected")
    .toggleClass("text-primary", selected?.side === "chung")
    .toggleClass("text-danger", selected?.side === "hong");
  const noneSelected = !selected;
  const none = `<li><button type="button" class="dropdown-item${noneSelected ? " active" : ""}" data-action="unselect-review"${noneSelected ? ' aria-current="true"' : ""}>No Review Selected</button></li>`;
  $("#pendingReviewList").html(none + reviews.map(review => {
    const chosen = review.id === state.currentRequest;
    const sideColor = review.side === "chung" ? "primary" : "danger";
    return `<li><button type="button" class="dropdown-item text-wrap text-${sideColor}${chosen ? ` bg-${sideColor}-subtle` : ""}" data-action="select-review" data-review-id="${escape(review.id)}"${chosen ? ' aria-current="true"' : ""} ${locked && review.id !== state.activeReviewId ? "disabled" : ""}>${label(review)}<span class="d-block small">${escape(originLabels[review.origin])} · ${escape(issueTypeLabels[review.issueType])} · ${escape(review.reason || "Reason pending")}</span></button></li>`;
  }).join("") + (reviews.length ? "" : '<li><span class="dropdown-item-text small text-body-secondary">No requests for this match and round</span></li>'));
}

function updateReviewClock() {
  const review = activeReview() || selectedReview();
  if (!review?.rst) return;
  const elapsed =
    review.status === "active"
      ? serverClock.now() - review.rst
      : review.reviewDurationSeconds || 0;
  state.reviewClockSeconds = elapsed;
  const tone =
    elapsed < 10
      ? "clock-blue"
      : elapsed < 20
        ? "clock-green"
        : elapsed < 30
          ? "clock-yellow"
          : "clock-red";
  const clockClass = `review-clock ${review.status === "active" ? "" : "stopped"} ${tone}`;
  if (clockClass !== renderedClockClass) {
    $("#reviewClock")
      .removeClass("stopped clock-blue clock-green clock-yellow clock-red")
      .toggleClass("stopped", review.status !== "active")
      .addClass(tone);
    renderedClockClass = clockClass;
  }
  setText("#reviewClockValue", `00:${elapsed.toFixed(1).padStart(4, "0")}`);
}

function renderViews() {
  const mcv = state.currentView === "MCV";
  $("#mcvView").toggleClass("d-none", !mcv);
  $("#scvView").toggleClass("d-none", mcv);
  $("#scvTools").toggleClass("d-none", mcv);
  $("#ivrMain").toggleClass("scv-active", !mcv);
  const panel = document.getElementById("reviewPanel");
  const destination = mcv
      ? document.querySelector("#mcvView .mcv-review-column")
      : null;
  if (destination && panel.parentElement !== destination) destination.append(panel);
}

function renderRoundControls() {
  $("#startRoundButton").toggleClass("d-none", !["ready", "stopped"].includes(state.roundPhase)).prop("disabled", roundActionPending || (state.psselEnabled && !state.pssMatchIdentity));
  $("#stopRoundButton").toggleClass("d-none", state.roundPhase !== "running").prop("disabled", roundActionPending || (state.psselEnabled && !state.pssMatchIdentity));
}

function updatePlaybackValues() {
  renderRoundControls();
  const timelinePaused = timelineGrowthPaused() || state.timelineFixedEnd;
  $("#pauseTimelineButton").toggleClass("d-none", timelinePaused).attr("aria-pressed", String(timelinePaused));
  if (renderedPlaying !== state.isPlaying) {
    setClass(
      "#playPauseIcon",
      `fa-solid fa-${state.isPlaying ? "pause" : "play"}`,
    );
    setText("#playPauseLabel", state.isPlaying ? "Pause" : "Play");
    renderedPlaying = state.isPlaying;
  }
  if (renderedPlaybackRate !== state.playbackRate) {
    $('[data-action="set-rate"]').removeClass("active");
    $(`[data-action="set-rate"][data-rate="${state.playbackRate}"]`).addClass(
      "active",
    );
    renderedPlaybackRate = state.playbackRate;
  }
  setText("#playbackState", state.playbackState.toUpperCase());
  setText("#cursorReadout", formatTime(state.playbackCursor));
}

function renderStatus() {
  const pieces = [];
  if (state.scenario)
    pieces.push(
      `<span class="status-pill"><i class="fa-solid fa-diagram-project"></i> Scenario ${state.scenario}</span>`,
    );
  if (state.syncWarning)
    pieces.push(
      `<span class="status-pill warning"><i class="fa-solid fa-triangle-exclamation"></i> ${state.syncWarning}</span>`,
    );
  if (state.currentView === "MCV" && mcvDriftMs > 100)
    pieces.push(
      `<span class="status-pill warning"><i class="fa-solid fa-stopwatch"></i> Live camera drift ${mcvDriftMs} ms</span>`,
    );
  if (state.lastError)
    pieces.push(
      `<span class="status-pill error"><i class="fa-solid fa-circle-xmark"></i> ${state.lastError}</span>`,
    );
  $("#statusStrip").html(pieces.join("")).toggleClass("empty", !pieces.length);
}

function updateTimeSensitiveValues() {
  psselController.renderOverlay();
  updateHeaderClock();
  updateLiveStatus();
  updateCameraValues();
  updatePlaybackValues();
  updateReviewClock();
  timelineController.updateDynamic();
}

function renderInitial() {
  renderHeaderStructure();
  renderViews();
  renderCameraOptions();
  updateScvTransform();
  renderReview();
  renderStatus();
  timelineController.initialize();
  updateTimeSensitiveValues();
}

function renderForChange(_currentState, reason) {
  void psselController.reconcileDeferred();
  if (reason === "pss-updated") { psselController.renderMode(); updateTimeSensitiveValues(); return; }
  psselController.renderOverlay();
  if (reason.startsWith("server-"))
    playbackController.syncServerTime(serverClock.now());
  if (["seek", "frame-step", "play-pause", "rate", "go-live"].includes(reason))
    updateTimeSensitiveValues();
  else if (["show-mcv", "show-camera"].includes(reason)) {
    renderViews();
    renderCameraOptions();
    updateScvTransform();
    updateCameraValues();
    timelineController.updateTrackState();
    timelineController.updateDynamic();
  } else if (["camera-availability", "server-camera-event"].includes(reason)) {
    renderCameraOptions();
    updateCameraValues();
    updateLiveStatus();
    timelineController.renderTracks();
    renderStatus();
  } else if (reason === "server-pssel-event") {
    timelineController.renderPsselEvents();
    updateTimeSensitiveValues();
  } else if (reason === "server-time-anchor") updateTimeSensitiveValues();
  else if (
    [
      "review-updated",
      "request-created",
      "request-queued",
      "review-started",
      "review-selected",
      "timeline-window",
    ].includes(reason)
  ) {
    renderReview();
    renderStatus();
    timelineController.renderAnnotations();
    updateTimeSensitiveValues();
    if (reason === "timeline-window" || (["review-selected", "request-created", "review-started"].includes(reason) && selectedReview()))
      timelineController.scrollToCursor();
  } else if (["fit", "zoom", "pan", "focal-point"].includes(reason))
    updateScvTransform();
  else if (reason === "scenario-loaded") {
    renderViews();
    renderCameraOptions();
    updateScvTransform();
    renderReview();
    renderStatus();
    timelineController.renderTracks();
    timelineController.renderAnnotations();
    updateTimeSensitiveValues();
  } else if (reason === "error") renderStatus();
  syncRealMedia(reason);
  syncAnimationLoop();
}

function syncRealMedia(reason) {
  if (state.currentView === "MCV") {
    if (reason === "show-mcv") mediaController.reset();
    if (
      reason === "go-live" ||
      (["show-mcv", "camera-availability", "server-camera-event"].includes(
        reason,
      ) &&
        state.playbackState === "live")
    ) {
      mediaController.reset();
      state.isPlaying = true;
      updatePlaybackValues();
      void mcvLiveController.start(state.liveEdge, {
        ring: state.ring,
        cameras: state.cameras,
      });
    } else if (reason === "play-pause") {
      if (state.playbackState !== "live")
        mcvLiveController.stop({ reset: false });
      void mcvLiveController.setPlaying(state.isPlaying);
    } else if (["seek", "frame-step", "review-started", "review-selected", "request-created"].includes(reason)) {
      void mcvLiveController.seek(state.playbackCursor, {
        ring: state.ring,
        cameras: state.cameras,
        play: state.isPlaying && state.playbackRate > 0,
      });
    } else if (reason === "rate") {
      mcvLiveController.playableControllers.forEach((controller) =>
        controller.setRate(state.playbackRate),
      );
      if (state.playbackRate > 0)
        void mcvLiveController.setPlaying(true);
    }
    return;
  }
  if (reason === "show-camera") mcvLiveController.stop();
  if (reason === "play-pause") {
    if (mediaController.liveActive && state.playbackState !== "live")
      mediaController.stopLivePolling();
    if (mediaController.active) mediaController.setPlaying(state.isPlaying);
    else
      void mediaController
        .seek(state.playbackCursor, {
          ring: state.ring,
          camera: state.selectedCamera,
          play: state.isPlaying,
        })
        .catch(() => {});
    return;
  }
  if (reason === "rate") {
    mediaController.stopLivePolling();
    mediaController.setRate(state.playbackRate);
    if (state.playbackRate > 0) mediaController.setPlaying(true);
    return;
  }
  if (
    reason === "go-live" ||
    (reason === "show-camera" && state.playbackState === "live")
  ) {
    state.isPlaying = true;
    updatePlaybackValues();
    void mediaController
      .goLive(state.liveEdge, {
        ring: state.ring,
        camera: state.selectedCamera,
      })
      .catch(() => {});
    return;
  }
  if (
    ["show-camera", "seek", "frame-step", "review-started", "review-selected", "request-created"].includes(reason)
  ) {
    void mediaController
      .seek(state.playbackCursor, {
        ring: state.ring,
        camera: state.selectedCamera,
        play: state.isPlaying && state.playbackRate > 0,
      })
      .catch(() => {});
  }
}

function animationStep(nowMs) {
  const delta = Math.min(0.25, (nowMs - lastFrameMs) / 1000);
  lastFrameMs = nowMs;
  if (!mediaController.active) {
    const wasPlaying = state.isPlaying;
    playbackController.advance(delta);
    if (wasPlaying && !state.isPlaying) notify("play-pause");
  }
  updateTimeSensitiveValues();
  if (state.isPlaying && state.playbackState !== "live")
    animationFrame = requestAnimationFrame(animationStep);
  else animationFrame = null;
}

function syncAnimationLoop() {
  const needsSyntheticClock =
    state.isPlaying &&
    state.playbackState !== "live" &&
    !mediaController.active;
  if (needsSyntheticClock && animationFrame == null) {
    lastFrameMs = performance.now();
    animationFrame = requestAnimationFrame(animationStep);
  }
  if (!needsSyntheticClock && animationFrame != null) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
}

function installScvWheelControls() {
  const scene = document.getElementById("scvScene");
  if (!scene) return;
  scene.addEventListener(
    "wheel",
    (event) => {
      if (state.currentView === "MCV") return;
      event.preventDefault();

      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? scene.clientHeight
            : 1;
      const deltaX = event.deltaX * unit;
      const deltaY = event.deltaY * unit;
      const panStep = (value) => Math.max(-10, Math.min(10, value / 8));

      if (event.shiftKey || Math.abs(deltaX) > Math.abs(deltaY)) {
        playbackController.pan(
          panStep(event.shiftKey && !deltaX ? deltaY : deltaX),
          0,
        );
        return;
      }
      if (event.altKey) {
        playbackController.pan(0, panStep(deltaY));
        return;
      }

      const zoomDelta = Math.max(-0.25, Math.min(0.25, -deltaY / 400));
      if (zoomDelta) playbackController.zoom(zoomDelta);
    },
    { passive: false },
  );
}

let scvDragMoved = false;
function installScvDragControls() {
  const scene = document.getElementById("scvScene");
  if (!scene) return;
  let drag = null;

  scene.addEventListener("pointerdown", (event) => {
    if (
      state.currentView === "MCV" ||
      event.button !== 0 ||
      event.target.closest("button")
    )
      return;
    scvDragMoved = false;
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      originX: event.clientX,
      originY: event.clientY,
    };
    scene.setPointerCapture(event.pointerId);
    scene.classList.add("is-panning");
  });
  scene.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const rect = scene.getBoundingClientRect();
    if (
      Math.hypot(event.clientX - drag.originX, event.clientY - drag.originY) >=
      3
    )
      scvDragMoved = true;
    if (!scvDragMoved || !rect.width || !rect.height) return;
    event.preventDefault();
    playbackController.pan(
      ((event.clientX - drag.x) / rect.width) * 100,
      ((event.clientY - drag.y) / rect.height) * 100,
    );
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  const finishDrag = (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (scene.hasPointerCapture(event.pointerId))
      scene.releasePointerCapture(event.pointerId);
    scene.classList.remove("is-panning");
    drag = null;
  };
  scene.addEventListener("pointerup", finishDrag);
  scene.addEventListener("pointercancel", (event) => {
    finishDrag(event);
    scvDragMoved = false;
  });
}

function clockPulse() {
  playbackController.syncServerTime(serverClock.now());
  if (animationFrame == null) updateTimeSensitiveValues();
  else {
    updateHeaderClock();
    updateReviewClock();
  }
}

async function dispatch(action, element) {
  if (["create-request", "start-match-round"].includes(action)) {
    await matchSelectionPromise;
    await selectMatchChoice($("#requestMatchNumber").val(),$("#requestMatchRound").val(),{force:!state.match?.id});
  }
  switch (action) {
    case "show-mcv":
      cameraController.showMCV();
      break;
    case "show-camera":
      if (!cameraController.showCamera(Number(element.dataset.camera)))
        toast("That camera is unavailable at the current time.", "warning");
      break;
    case "previous-camera":
      cameraController.previous();
      break;
    case "next-camera":
      cameraController.next();
      break;
    case "create-request": {
      if (state.activeReviewId) {
        toast("Finish or delete the active review before starting another.", "warning");
        break;
      }
      await reviewController.createRequest(element.dataset.side, {
        timestamp: serverClock.now(), startImmediately: true,
      });
      break;
    }
    case "select-review":
      await reviewController.selectReview(element.dataset.reviewId, undefined, true);
      break;
    case "delete-request": {
      const review = activeReview() || selectedReview();
      if (!review || !(await confirmRequestDeletion(review))) break;
      if (await reviewController.deleteRequest())
        toast(`Request ${reviewName(review)} deleted.`, "success");
      break;
    }
    case "set-result":
      openRequestModal(element.dataset.result);
      break;
    case "unselect-review":
      await reviewController.deselect(true);
      break;
    case "seek":
      playbackController.seekRelative(Number(element.dataset.seconds));
      break;
    case "step-frame":
      playbackController.stepFrame(Number(element.dataset.direction));
      break;
    case "play-pause":
      playbackController.playPause();
      break;
    case "set-rate":
      playbackController.setRate(Number(element.dataset.rate));
      break;
    case "mark-aur": {
      if (aurPlacementPending) break;
      aurPlacementPending = true;
      try {
        const review = activeReview() || selectedReview(),
          existing = review || orphanAur(), replacementTime = state.playbackCursor;
        if (existing?.aur != null && !(await confirmAurReplacement(existing, replacementTime))) break;
        await reviewController.markAUR(replacementTime);
        if (!review) toast("AUR marked in preparation for a review. A Review Marker must be placed for this AUR.", "warning");
        else if (!["active", "completed"].includes(review.status)) toast("Start a formal review before marking AUR.", "warning");
      } finally { aurPlacementPending = false; }
      break;
    }
    case "jump-aur":
      reviewController.jumpAur();
      break;
    case "score-overlay":
      psselController.toggleOverlay();
      break;
    case "pause-timeline":
      playbackController.pauseTimeline();
      break;
    case "go-live":
      if (!state.activeReviewId) await reviewController.deselect();
      playbackController.goLive(serverClock.now());
      break;
    case "start-match-round": {
      if (roundActionPending || state.roundPhase === "running") break;
      roundActionPending = true; renderRoundControls();
      try {
        const start = Number(element?.dataset?.psselTime) || serverClock.now();
        const match = state.match;
        const response = await mockServer.saveMatch({
          action: "start",
          matchId: match.id || "",
          ring: state.ring,
          start,
          matchNumber: match.number,
          round: match.round,
          stage: match.stage || "",
          division: match.division || "",
          referee: match.referee || "",
          reviewJury: match.reviewJury || "",
          chungName: match.chung?.name || "",
          chungTeam: match.chung?.team || "",
          chungQuota: match.chung?.quota ?? 1,
          hongName: match.hong?.name || "",
          hongTeam: match.hong?.team || "",
          hongQuota: match.hong?.quota ?? 1,
        });
        state.match = response.data.match;
        roundController.started(start);
        renderRoundControls();
        renderHeaderStructure();
        renderReview();
        timelineController.renderTracks();
        timelineController.renderAnnotations();
        timelineController.renderPsselEvents();
        updateTimeSensitiveValues();
        toast(`Round ${state.match.round} has been started.`, "info");
      } finally { roundActionPending = false; renderRoundControls(); }
      break;
    }
    case "stop-round": {
      if (roundActionPending || state.roundPhase !== "running") break;
      roundActionPending = true; renderRoundControls();
      try {
        const end = Number(element?.dataset?.psselTime) || serverClock.now();
        const response = await mockServer.saveMatch({action:"stop",ring:state.ring,matchNumber:state.match.number,round:state.match.round,end});
        roundController.stop(response.data.match.recordingEnd ?? end);
        state.match = response.data.match;
        renderReview(); updateTimeSensitiveValues();
        toast(`Round ${state.match.round} has been stopped.`, "info");
        if (response.data.hasReviews) {
          const filters = new URLSearchParams({match: state.match.number, round: state.match.round, newTab: 1});
          document.getElementById("openRoundReport").href = `/review/report.php?${filters}`;
          bootstrap.Modal.getOrCreateInstance(document.getElementById("roundReportModal")).show();
        }
      } finally { roundActionPending = false; renderRoundControls(); }
      break;
    }
    case "fit":
      playbackController.fit();
      break;
    case "zoom":
      playbackController.zoom(Number(element.dataset.delta));
      break;
    case "pan":
      playbackController.pan(
        Number(element.dataset.x),
        Number(element.dataset.y),
      );
      break;
    case "fullscreen":
      document.querySelector(".scv-video")?.requestFullscreen?.();
      break;
    case "second-review": {
      const prior = selectedReview();
      if (prior)
        await reviewController.createCoachRequest(
          prior.side === "chung" ? "hong" : "chung",
          {
            startImmediately: true,
            linkedReviewId: prior.id,
            issues: ["Gam-jeom given to the wrong player"],
          },
        );
      break;
    }

  }
}

async function bootstrapApp() {
  try {
    const data = await mockServer.bootstrap(
        window.FREEPLAY_IVR?.ring || 1,
        window.FREEPLAY_IVR?.match || null,
        window.FREEPLAY_IVR?.round || 1,
        window.FREEPLAY_IVR?.request || null,
      ),
      model = data.match;
    serverClock.anchor(model.timeline.liveEdge, "bootstrap");
    state.ring = model.ring;
    void registerReviewLaptop(state.ring);
    state.timezone = data.timezone;
    state.match = model.match;
    state.orphanAurs = data.orphanAurs || [];
    state.round = model.match.round;
    state.roundPhase = matchRoundPhase(model.match);
    state.playbackState = state.roundPhase === "running" ? "live" : "paused";
    state.isPlaying = false;
    state.cameras = model.cameras;
    state.timelineRange = {
      start: model.timeline.start,
      end: model.timeline.end,
    };
    if (orphanAur()) state.timelineRange.start = Math.min(state.timelineRange.start, orphanAur().aur);
    state.timelineFixedEnd = state.roundPhase !== "running" || Number.isFinite(model.timeline.recordingEnd);
    state.timelineStartSource = model.timeline.startSource;
    state.liveEdge = model.timeline.liveEdge;
    state.playbackCursor = model.timeline.liveEdge;
    state.psselEvents = data.psselEvents;
    replaceReviews(
      data.reviews,
      data.workflow?.activeReviewId || data.workflow?.selectedReviewId,
      data.workflow,
    );
    state.syncWarning =
      Math.max(...model.cameras.map((camera) => camera.syncOffsetMs)) -
        Math.min(...model.cameras.map((camera) => camera.syncOffsetMs)) >
      33
        ? "Camera synchronization exceeds one frame."
        : null;
    subscribe(renderForChange);
    psselController.install({toast, onNotification:notification=>notificationController.receive(notification), onMode:()=>{renderHeaderStructure();renderReview();renderRoundControls();}, now:()=>serverClock.now(), onMatch:applyPssMatch, onEvent:applyPssEvent,
      onDisabled:()=>{ state.pssMatchIdentity=null; state.pssDeferredLifecycle=false; timelineController.renderPsselEvents(); renderHeaderStructure(); psselController.renderMode(); }});
    notificationController.install();
    renderInitial();
    if (window.FREEPLAY_IVR?.request) {
      if (!reviewController.openRequest(window.FREEPLAY_IVR.request))
        toast("The requested review is no longer available.", "warning");
    } else if (window.FREEPLAY_IVR?.requestError) {
      toast(window.FREEPLAY_IVR.requestError, "warning");
    }
    applyTimelineWindow(window.FREEPLAY_IVR?.timelineWindow, !!window.FREEPLAY_IVR?.request);
    if (window.FREEPLAY_IVR?.timelineWindowError) toast(window.FREEPLAY_IVR.timelineWindowError, "warning");
    syncRealMedia("show-mcv");
    installKeyboard();
    installScvWheelControls();
    installScvDragControls();
    $(document).on("click", "[data-action]", async function (event) {
      if (this.dataset.action === "cursor") return;
      event.preventDefault();
      try {
        await dispatch(this.dataset.action, this);
      } catch (error) {
        toast(error.message, "danger");
      }
    });
    $("[data-camera-tile]").on("click keydown", function (event) {
      if (event.type === "keydown" && !["Enter", " "].includes(event.key))
        return;
      event.preventDefault();
      if (!cameraController.showCamera(Number(this.dataset.cameraTile)))
        toast("That camera is unavailable.", "warning");
    });
    $("#cameraSelect").on("change", function () {
      cameraController.showCamera(Number(this.value));
    });
    installMarkerDrag(document.getElementById("timeline"), {
      positionFromEvent: event => timelineController.positionFromEvent(event),
      moveRequest: (id, time, previous) => reviewController.moveRequest(id, time, previous),
      onError: error => toast(error.message, "warning"),
      onFinish: () => timelineController.renderAnnotations(),
    });
    $("#timeline").on("click", async function (event) {
      if ($(event.target).closest("button").length) return;
      const time = timelineController.positionFromEvent(event);
      if (!state.activeReviewId && selectedReview() && time > selectedReview().rm) {
        try { await reviewController.deselect(); } catch (error) { toast(error.message, "warning"); return; }
      }
      if (!timelineController.seekFromEvent(event)) {
        toast(
          "Selected camera has no video at that time. Choose another angle.",
          "warning",
        );
        return;
      }
      if (!state.currentRequest) renderPendingQueue();
    });
    $("#timeline").on(
      "click",
      ".annotation-marker",
      async function (event) {
        event.stopPropagation();
        try {
          if (this.dataset.orphanAur) {
            const orphan = orphanAur();
            if (orphan && !state.activeReviewId) {
              await reviewController.deselect();
              playbackController.seekTo(orphan.aur);
            }
            return;
          }
          await reviewController.selectReview(
            this.dataset.reviewId,
            this.classList.contains("aur-mark") ? Number(this.dataset.time) : undefined,
            true,
          );
        } catch (error) {
          toast(error.message, "warning");
        }
      },
    );
    $("#timeline").on("click", ".pssel-marker", function (event) {
      event.stopPropagation();
      psselController.goTo(this.dataset.psselId);
    });
    $("#requestOrigin, #requestIssueType").on("change", updateRequestReasons);
    const roundReportModal = document.getElementById("roundReportModal");
    const openRoundReport = document.getElementById("openRoundReport");
    roundReportModal.addEventListener("shown.bs.modal", () => openRoundReport.focus());
    roundReportModal.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) openRoundReport.click();
      }
    });
    openRoundReport.addEventListener("click", (event) => {
      const reportTab = window.open("about:blank", "_blank");
      if (reportTab) {
        event.preventDefault();
        reportTab.opener = null;
        reportTab.location.replace(openRoundReport.href);
      }
      bootstrap.Modal.getInstance(roundReportModal).hide();
    });
    $("#requestReason").on("change", updateRequestReasonDetails);
    $("#requestForm").on("submit", submitDecision);
    $("#requestModal").on("hide.bs.modal", (event) => {
      if (pendingDecision?.saving) event.preventDefault();
    });
    $("#requestModal").on("hidden.bs.modal", () => {
      pendingDecision = null;
    });
    $("#requestModal").on("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        document.getElementById("requestForm").requestSubmit();
      }
    });
    $("#annotationModal").on("show.bs.modal", fillAnnotation);
    $("#annotationForm").on("submit", saveAnnotation);
    $("#annotationReason").on("change", updateAnnotationReasonDetails);
    for (const number of [1,2]) $("#annotationIssue" + number + "Reason").on("change", () => updateAnnotationIssueDetails(number));
    $("#matchModal").on("show.bs.modal", async (event) => {
      if (matchSelectionBusy) {
        event.preventDefault(); await matchSelectionPromise;
        bootstrap.Modal.getOrCreateInstance(document.getElementById("matchModal")).show();
        return;
      }
      if (psselController.enabled) await psselController.refreshMatch();
      fillMatchForm(); psselController.renderMode();
    });
    $("#requestMatchNumber, #matchNumber").on("input", function () {
      if (this.value.trim() !== state.match?.number) {
        $("#requestMatchRound, #matchRound").val(1);
      }
    });
    $("#requestMatchNumber, #requestMatchRound, #matchNumber, #matchRound").on("change", function () {
      const modal = this.id === "matchNumber" || this.id === "matchRound";
      const number = $(modal ? "#matchNumber" : "#requestMatchNumber").val();
      const round = $(modal ? "#matchRound" : "#requestMatchRound").val();
      selectMatchChoice(number,round,{division:modal ? $("#matchDivision").val() : state.match?.division})
        .catch(error => toast(error.message,"warning"));
    });
    $("#matchReset").on("click", resetMatchForm);
    $("#matchForm").on("submit", saveMatch);
    $("#cameraConfigModal").on("show.bs.modal", fillCameraConfigForm);
    $("#cameraConfigForm").on("submit", saveCameraConfig);
    $("#scvScene").on("click", function (event) {
      if (scvDragMoved) {
        scvDragMoved = false;
        return;
      }
      if (
        state.currentView === "MCV" ||
        $(event.target).closest("button").length
      )
        return;
      const rect = this.getBoundingClientRect();
      state.pan = {
        x: ((event.clientX - rect.left) / rect.width - 0.5) * -40,
        y: ((event.clientY - rect.top) / rect.height - 0.5) * -40,
      };
      notify("focal-point");
    });
    setInterval(clockPulse, 100);
    syncAnimationLoop();
  } catch (error) {
    $("#statusStrip")
      .removeClass("empty")
      .html(
        `<div class="alert alert-danger m-2"><strong>Prototype failed to initialize:</strong> ${$("<div>").text(error.message).html()}</div>`,
      );
  }
}

function fillAnnotation() {
  const review = selectedReview();
  if (!review) return;
  fillAnnotationTimes(review, state.timezone);
  $("#annotationIdentity").val(
    `${review.side === "chung" ? "Chung" : "Hong"} · ${originLabels[review.origin]}`,
  );
  $("#annotationJury").val(
    review.annotation?.reviewJury || "Prototype Operator",
  );
  $("#annotationResult").val(resultLabels[review.result] || "Pending");
  fillAnnotationReasons(review);
  $("#annotationExplanation").val(review.annotation?.explanation || "");
  $("#annotationNotes").val(
    review.annotation?.notes || $("#workingNotes").val() || "",
  );
}
async function saveAnnotation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const review = selectedReview();
  if (!review) return;
  try {
    const annotation = Object.fromEntries(new FormData(form).entries());
    annotation.reason = annotationReason(review, annotation);
    annotation.issues = annotationIssues(review, annotation);
    await reviewController.annotate(annotation);
    bootstrap.Modal.getInstance(document.getElementById("annotationModal"))?.hide();
    toast("Post-review annotation saved.", "success");
  } catch (error) {
    toast(error.message, "warning");
  }
}

async function applyPssMatch(match, {initial=false}={}) {
  if (!psselController.enabled) return;
  const identity=`${match.matchEpisodeId}:${match.round}`;
  const changed=identity!==state.pssMatchIdentity;
  if (changed && state.activeReviewId) {
    if (state.pssDeferredIdentity!==identity) toast("New PSS match/round received. Finish the active review before switching.","warning");
    state.pssDeferredIdentity=identity; return;
  }
  const deferred=state.pssDeferredIdentity===identity || (!state.activeReviewId && state.pssDeferredLifecycle);
  state.pssDeferredIdentity=null;
  if (!state.activeReviewId) state.pssDeferredLifecycle=false;
  initial=initial||deferred;
  // Joining a running round may happen after its start event was already stored.
  // Seed that verified boundary once so a later Stop Round can persist successfully.
  if ((changed || deferred) && initial && match.recordingStart!=null && !match.ivrStarted) {
    const saved=await mockServer.saveMatch({action:"start",ring:state.ring,matchNumber:match.number,round:match.round,start:match.recordingStart,
      stage:match.stage,division:match.division,referee:match.referee||"",reviewJury:match.reviewJury||"",
      chungName:match.chung?.name||"",chungTeam:match.chung?.team||"",chungQuota:match.chung?.quota??1,
      hongName:match.hong?.name||"",hongTeam:match.hong?.team||"",hongQuota:match.hong?.quota??1});
    if (match.recordingEnd!=null) await mockServer.saveMatch({action:"stop",ring:state.ring,matchNumber:match.number,round:match.round,end:match.recordingEnd});
    if (!psselController.enabled) return;
    match={...match,id:saved.data.match.id,ivrStarted:true};
  }
  const same=state.match?.number===match.number && Number(state.match?.round)===Number(match.round);
  state.match={...match,id:match.id ?? (same ? state.match.id : null)}; state.round=match.round;
  if (changed || deferred) {
    state.pssMatchIdentity=identity;
    state.roundPhase=initial ? matchRoundPhase(match) : "ready";
    if (initial && match.recordingStart!=null) {
      roundController.started(match.recordingStart);
      if (match.recordingEnd!=null) roundController.stop(match.recordingEnd);
      else if (match.timelinePaused) playbackController.pauseTimeline();
      else playbackController.goLive(serverClock.now());
    }
  }
  renderHeaderStructure();renderReview();renderRoundControls();
  if ($("#matchModal").hasClass("show")) fillMatchForm();
  psselController.renderMode();
}

async function applyPssEvent(event) {
  if (!psselController.enabled || event.matchNumber!==state.match?.number || Number(event.round)!==Number(state.match?.round)) return;
  const action={"round.started":"start-match-round","round.ended":"stop-round","round.paused":"pause-timeline","round.resumed":"go-live"}[event.type];
  if (!action) return;
  if (state.activeReviewId) { state.pssDeferredLifecycle=true; return; }
  await dispatch(action,{dataset:{psselTime:String(Number(event.receivedAtEpochUs)/1e6)}});
}

let matchSelectionPromise = Promise.resolve();
let matchSelectionBusy = false;

function selectMatchChoice(number, round, options = {}) {
  if (state.psselEnabled) return Promise.resolve();
  if (roundActionPending) return Promise.reject(new Error("Wait for the round start or stop to finish before changing match information."));
  let choice;
  try { choice = matchChoice(number,round,state.ring,state.match?.number); }
  catch (error) {
    renderReview();
    if ($("#matchModal").hasClass("show")) fillMatchForm();
    return Promise.reject(error);
  }
  const changed = choice.number !== state.match?.number || choice.round !== Number(state.match?.round);
  if (changed && state.activeReviewId) {
    renderReview();
    if ($("#matchModal").hasClass("show")) fillMatchForm();
    return Promise.reject(new Error("Finish the active review before changing the match or round."));
  }
  if (!changed && state.match?.id && !options.force) return Promise.resolve();
  choice.warnings.forEach(message => toast(message,"warning"));
  if (choice.changed) $("#requestMatchRound, #matchRound").val(1);
  const division = options.division ?? state.match?.division ?? "";
  const task = matchSelectionPromise.then(async () => {
    matchSelectionBusy = true;
    $("#reviewPanel, #matchForm").attr("aria-busy","true");
    $("#requestMatchNumber, #requestMatchRound, #matchNumber, #matchRound").prop("readOnly",true);
    $("[data-action='create-request'], #startRoundButton, #matchForm button[type='submit']").prop("disabled",true);
    try {
      const response = await mockServer.saveMatch({action:"select",ring:state.ring,matchNumber:choice.number,round:choice.round,division});
      if (state.currentRequest || state.selectedReviewId) await reviewController.deselect();
      state.timelineWindow = null;
      state.timelineEndSource = null;
      state.match = response.data.match;
      state.round = state.match.round;
      syncSelectedReview();
      state.roundPhase = matchRoundPhase(state.match);
      const running = state.roundPhase === "running";
      if (!options.keepTimeline || running) {
        const end = state.match.recordingEnd ?? serverClock.now();
        state.timelineRange.start = response.data.start ?? end;
        if (orphanAur()) state.timelineRange.start = Math.min(state.timelineRange.start, orphanAur().aur);
        state.timelineRange.end = Math.max(state.timelineRange.start,end);
        state.timelineFixedEnd = !running;
        state.liveEdge = state.timelineRange.end;
        state.playbackCursor = state.liveEdge;
        state.timelineStartSource = "selected match/round";
      }
      renderHeaderStructure(); renderReview(); renderRoundControls();
      timelineController.renderTracks(); timelineController.renderAnnotations();
      if (running) playbackController.goLive();
      else playbackController.pause();
      if ($("#matchModal").hasClass("show")) fillMatchForm();
      if (response.data.created) toast(`Match ${state.match.number}, round ${state.match.round} created.`,"info");
      if (state.match.ring !== state.ring) toast(`This match is assigned to Ring ${state.match.ring}. Check the Ring field in Match information.`,"warning");
    } catch (error) { renderReview(); throw error; }
    finally {
      matchSelectionBusy = false;
      $("#reviewPanel, #matchForm").removeAttr("aria-busy");
      $("#requestMatchNumber, #requestMatchRound, #matchNumber, #matchRound").prop("readOnly",!!state.psselEnabled);
      $("[data-action='create-request'], #startRoundButton, #matchForm button[type='submit']").prop("disabled",false);
    }
  });
  matchSelectionPromise = task.catch(() => {});
  return task;
}

function fillMatchForm() {
  const match = state.psselEnabled && !state.pssMatchIdentity ? {} : state.match || {};
  $("#matchId").val(match.id || "");
  $("#matchRing").val(match.ring || state.ring);
  $("#matchStart").val(match.recordingStart ?? "");
  $("#matchNumber").val(match.number || "");
  $("#matchRound").val(match.round || "");
  $("#matchStage").val(match.stage || "");
  $("#matchDivision").val(match.division || "");
  $("#matchReferee").val(match.referee || "");
  $("#matchReviewJury").val(match.reviewJury || "");
  $("#matchChungName").val(match.chung?.name || "");
  $("#matchChungTeam").val(match.chung?.team || "");
  $("#matchChungQuota").val(match.chung?.quota ?? 1);
  $("#matchHongName").val(match.hong?.name || "");
  $("#matchHongTeam").val(match.hong?.team || "");
  $("#matchHongQuota").val(match.hong?.quota ?? 1);
}

function resetMatchForm() {
  if (psselController.enabled) return;
  const form = document.getElementById("matchForm");
  form.querySelectorAll("input:not([type='hidden'])").forEach((input) => {
    input.value = "";
  });
  $("#matchId").val("");
  $("#matchRing").val(state.ring);
  $("#matchStart").val(state.timelineRange.start);
  document.getElementById("matchNumber").focus();
}

async function saveMatch(event) {
  event.preventDefault();
  if (psselController.enabled) return;
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  try {
    await matchSelectionPromise;
    const payload = Object.fromEntries(new FormData(form).entries());
    if (String(payload.matchNumber).trim() !== state.match?.number || Number(payload.round) !== Number(state.match?.round)) {
      await selectMatchChoice(payload.matchNumber,payload.round,{division:payload.division});
      payload.round = state.match.round;
    }
    const response = await mockServer.saveMatch(payload);
    state.match = response.data.match;
    state.round = response.data.match.round;
    renderHeaderStructure();
    renderReview();
    bootstrap.Modal.getInstance(document.getElementById("matchModal"))?.hide();
    toast(`Match ${state.match.number} information has been saved.`, "success");
  } catch (error) {
    toast(error.message, "danger");
  }
}

function fillCameraConfigForm() {
  $("#cameraConfigRing").val(state.ring);
  state.cameras.forEach((camera) => {
    $(`#cameraConfigStream${camera.id}`).val(camera.streamId || "");
    $(`#cameraConfigName${camera.id}`).val(camera.name || "");
    $(`#cameraConfigOffset${camera.id}`).val(camera.syncOffsetMs ?? 0);
    const status = String(camera.status || "").toLowerCase();
    const mediaStatus = mcvMediaStates.get(camera.id)?.status;
    const disabled = status === "disabled";
    const error = !disabled && (mediaStatus === "error" || status === "error");
    const live = !disabled && ["ready", "playing"].includes(mediaStatus);
    const label = disabled
      ? "Disabled"
      : error
        ? "Error"
        : live
          ? "Live"
          : "Live video unavailable";
    const badgeClass = disabled
      ? "text-bg-secondary"
      : error
        ? "text-bg-danger"
        : live
          ? "text-bg-success"
          : "text-bg-warning";
    const actions = disabled
      ? ["Enable"]
      : live
        ? ["Stop stream", "Disable"]
        : ["Disable", "Start Stream"];
    setClass(`#cameraConfigStatus${camera.id}`, `badge ${badgeClass}`);
    setText(`#cameraConfigStatus${camera.id}`, label);
    $(`#cameraConfigActions${camera.id}`).html(
      actions.map((action) => `<li><button type="button" class="dropdown-item">${action}</button></li>`).join(""),
    );
  });
}

async function saveCameraConfig(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  try {
    const fields = Object.fromEntries(new FormData(form).entries());
    const cameras = [1, 2, 3].map((camera) => ({
      id: camera,
      streamId: fields[`camera${camera}StreamId`],
      name: fields[`camera${camera}Name`],
      syncOffsetMs: Number(fields[`camera${camera}SyncOffsetMs`]),
    }));
    const response = await mockServer.saveCameraConfig({
      ring: Number(fields.ring),
      cameras,
    });
    state.cameras = state.cameras.map((camera) => ({
      ...camera,
      ...response.data.cameras.find((saved) => saved.id === camera.id),
    }));
    renderCameraOptions();
    timelineController.renderTracks();
    bootstrap.Modal.getInstance(document.getElementById("cameraConfigModal"))?.hide();
    toast("Camera configuration saved.", "success");
  } catch (error) {
    toast(error.message, "danger");
  }
}

bootstrapApp();
