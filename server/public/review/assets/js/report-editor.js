import {fillAnnotationTimes} from "./annotation-times.js";
import {fillAnnotationReasons, updateAnnotationReasonDetails, annotationReason, updateAnnotationIssueDetails, annotationIssues} from './request-reasons.js';

const modal = document.getElementById('annotationModal');
const form = document.getElementById('annotationForm');
const save = form.querySelector('[type="submit"]');
let review = null;
let ring = null;
let saving = false;
let generation = 0;
const field = name => document.getElementById(`annotation${name}`);
const resultLabels = {accepted:'Accepted',rejected:'Rejected',ivr_issue:'Rejected, IVR issues',resolved_without_review:'Resolved without Review'};
async function api(body) {
  const response = await fetch('/review/api/review.php', body ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  } : undefined);
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw new Error(payload.error?.message || 'The IVR report could not be saved.');
  return payload.data;
}
function message(text, target = form) {
  let alert = target.querySelector('[role="alert"]');
  if (!alert) { alert = document.createElement('div'); alert.className = 'alert alert-danger mx-3'; alert.setAttribute('role','alert'); target.querySelector('.modal-body').prepend(alert); }
  alert.textContent = text;
}
modal.addEventListener('show.bs.modal', async event => {
  const request = ++generation;
  review = null;
  form.reset();
  form.querySelector('[role="alert"]')?.remove();
  save.disabled = true;
  ring = Number(event.relatedTarget.dataset.reviewRing);
  const id = event.relatedTarget.dataset.reviewId;
  try {
    const response = await fetch(`/review/api/review.php?ring=${ring}`);
    const payload = await response.json();
    if (request !== generation) return;
    if (!response.ok || !payload.ok) throw new Error(payload.error?.message || 'The review could not be loaded.');
    review = payload.data.reviews.find(item => item.id === id);
    if (!review) throw new Error('This review is no longer available. Refresh the report.');
    fillAnnotationTimes(review, payload.data.timezone);
    field('Identity').value = `${review.side === 'hong' ? 'Hong' : 'Chung'} · ${review.origin}`;
    field('Jury').value = review.annotation?.reviewJury || '';
    field('Result').value = resultLabels[review.result] || 'Pending';
    field('Explanation').value = review.annotation?.explanation || '';
    field('Notes').value = review.annotation?.notes || '';
    fillAnnotationReasons(review);
    save.disabled = false;
  } catch (error) { if (request === generation) message(error.message); }
});
modal.addEventListener('hide.bs.modal', event => { if (saving) event.preventDefault(); else generation++; });
field('Reason').addEventListener('change', updateAnnotationReasonDetails);
for (const number of [1,2]) field(`Issue${number}Reason`).addEventListener('change', () => updateAnnotationIssueDetails(number));
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!review || saving || !form.reportValidity()) return;
  try {
    const annotation = Object.fromEntries(new FormData(form).entries());
    annotation.reason = annotationReason(review, annotation);
    annotation.issues = annotationIssues(review, annotation);
    saving = true;
    save.disabled = true;
    await api({action:'annotate',ring,reviewId:review.id,annotation});
    window.location.reload();
  } catch (error) { message(error.message); save.disabled = false; saving = false; }
});

// Cancelled reviews are intentionally absent from the interactive queue, but
// remain available for permanent deletion from the database report.
const deleteModal = document.getElementById('deleteRequestModal');
const deleteForm = document.getElementById('deleteRequestForm');
const deleteButton = document.getElementById('deleteRequestConfirm');
let deletion = null;
let deleting = false;
deleteModal.addEventListener('show.bs.modal', event => {
  const button = event.relatedTarget;
  deletion = {ring:Number(button.dataset.reviewRing),reviewId:button.dataset.reviewId};
  document.getElementById('deleteRequestId').textContent = deletion.reviewId.replace(/-\d{6}$/, '');
  document.getElementById('deleteRequestRm').textContent = button.dataset.reviewTime;
  deleteForm.querySelector('[role="alert"]')?.remove();
  deleteButton.disabled = false;
});
deleteModal.addEventListener('hide.bs.modal', event => { if (deleting) event.preventDefault(); });
deleteForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!deletion || deleting) return;
  deleting = true;
  deleteButton.disabled = true;
  try {
    await api({action:'delete-request', ...deletion});
    window.location.reload();
  } catch (error) {
    deleting = false;
    deleteButton.disabled = false;
    message(error.message, deleteForm);
  }
});
