/** Drag request markers without triggering the marker's click-to-start action. */
export function installMarkerDrag(timeline, {positionFromEvent, moveRequest, onError, onFinish}) {
  let drag = null;
  let suppressClickUntil = 0;
  let saving = false;
  timeline.addEventListener('click', event => {
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  timeline.addEventListener('pointerdown', event => {
    const marker = event.target.closest('.request-mark');
    if (!marker || event.button !== 0 || saving) return;
    drag = {marker, pointerId:event.pointerId, x:event.clientX, time:Number(marker.dataset.time), moved:false};
    marker.setPointerCapture(event.pointerId);
    event.stopPropagation();
  });
  timeline.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true;
    if (!drag.moved) return;
    event.preventDefault();
    const time = positionFromEvent(event);
    drag.marker.dataset.time = String(time);
    drag.marker.style.left = `${event.clientX - timeline.getBoundingClientRect().left}px`;
    drag.marker.classList.add('dragging');
  });
  async function finish(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = drag;
    drag = null;
    if (current.marker.hasPointerCapture(event.pointerId)) current.marker.releasePointerCapture(event.pointerId);
    current.marker.classList.remove('dragging');
    if (!current.moved) return;
    suppressClickUntil = Date.now() + 500;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'pointercancel') { onFinish(); return; }
    saving = true;
    try {
      await moveRequest(current.marker.dataset.reviewId, positionFromEvent(event), current.time);
    } catch (error) {
      onError(error);
    } finally {
      saving = false;
      onFinish();
    }
  }
  timeline.addEventListener('pointerup', finish);
  timeline.addEventListener('pointercancel', finish);
}
