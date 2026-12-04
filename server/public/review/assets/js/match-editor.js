import {mockServer} from "./mock-server.js";
import {matchChoice} from "./match-inputs.js";

const modal = document.getElementById("matchModal");
const form = document.getElementById("matchForm");
let match = null, generation = 0, busy = false, saving = false, scope = "round";
const field = name => form.elements.namedItem(name);

function toast(message, tone) {
  const element = document.createElement("div");
  element.className = `toast border-${tone}`;
  element.setAttribute("role", "status");
  const body = document.createElement("div");
  body.className = "toast-body d-flex justify-content-between gap-3";
  const text = document.createElement("span"); text.textContent = message;
  const close = document.createElement("button");
  close.type = "button"; close.className = "btn-close";
  close.setAttribute("data-bs-dismiss", "toast"); close.setAttribute("aria-label", "Close");
  body.append(text, close); element.append(body);
  document.getElementById("matchEditorToasts").append(element);
  element.addEventListener("hidden.bs.toast", () => element.remove(), {once:true});
  bootstrap.Toast.getOrCreateInstance(element, {delay:4500}).show();
}
function setBusy(value) {
  busy = value; form.setAttribute("aria-busy", String(value));
  form.querySelectorAll("input").forEach(input => { input.disabled = value; });
  form.querySelector("button[type='submit']").disabled = value || !match;
  document.getElementById("matchReset").disabled = value || !match;
}
function fill(value) {
  match = value;
  const values = {matchId:value.id, start:value.recordingStart ?? "", ring:value.ring, matchNumber:value.number,
    round:value.round, stage:value.stage, division:value.division, referee:value.referee, reviewJury:value.reviewJury,
    chungName:value.chung?.name, chungTeam:value.chung?.team, chungQuota:value.chung?.quota,
    hongName:value.hong?.name, hongTeam:value.hong?.team, hongQuota:value.hong?.quota};
  for (const [name, item] of Object.entries(values)) field(name).value = item ?? "";
  document.getElementById("matchModalTitle").textContent = `Match information — ${value.number}${scope === "match" ? "" : `, round ${value.round}`}`;
}
modal.addEventListener("show.bs.modal", async event => {
  const button = event.relatedTarget;
  if (!button?.dataset.matchNumber) return;
  scope = button.dataset.matchScope || "round";
  const current = ++generation;
  match = null; form.reset(); setBusy(true);
  document.getElementById("matchModalTitle").textContent = "Loading match information…";
  try {
    const result = await mockServer.loadMatch(Number(button.dataset.matchRing), button.dataset.matchNumber, Number(button.dataset.matchRound));
    if (current === generation) fill(result.data.match);
  } catch (error) { if (current === generation) toast(error.message, "danger"); }
  finally { if (current === generation) setBusy(false); }
});
modal.addEventListener("hide.bs.modal", event => { if (saving) event.preventDefault(); });
modal.addEventListener("hidden.bs.modal", () => { generation++; match = null; });
document.getElementById("matchReset").addEventListener("click", () => { if (!busy && match) fill(match); });
field("matchNumber").addEventListener("input", () => {
  if (field("matchNumber").value.trim() !== match?.number) field("round").value = 1;
});
async function selectPair() {
  if (busy || !match) return;
  const current = generation;
  try {
    const choice = matchChoice(field("matchNumber").value, field("round").value, field("ring").value, match.number);
    if (!choice.changed && choice.round === match.round) return;
    choice.warnings.forEach(message => toast(message, "warning"));
    const payload = {action:"select",ring:field("ring").value,matchNumber:choice.number,round:choice.round,division:field("division").value};
    setBusy(true);
    const response = await mockServer.saveMatch(payload);
    if (current !== generation) return;
    fill(response.data.match);
    if (response.data.created) toast(`Match ${match.number}, round ${match.round} created.`, "info");
  } catch (error) { if (current === generation) { fill(match); toast(error.message, "warning"); } }
  finally { if (current === generation) setBusy(false); }
}
field("matchNumber").addEventListener("change", selectPair);
field("round").addEventListener("change", selectPair);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || !match || !form.reportValidity()) return;
  const payload = Object.fromEntries(new FormData(form));
  payload.scope = scope;
  if (scope === "match") delete payload.start;
  saving = true; setBusy(true);
  try {
    const response = await mockServer.saveMatch(payload);
    const url = new URL(window.location.href);
    url.searchParams.set("matchSaved", response.data.match.number);
    window.location.assign(url.href);
  } catch (error) { toast(error.message, "danger"); }
  finally { saving = false; setBusy(false); }
});
const url = new URL(window.location.href);
if (url.searchParams.has("matchSaved")) {
  toast(`Match ${url.searchParams.get("matchSaved")} information has been saved.`, "success");
  url.searchParams.delete("matchSaved");
  window.history.replaceState(null, "", url.href);
}

// Delete only the scheduled round represented by the button. The API rechecks
// its status and dependencies inside the same transaction as the deletion.
document.querySelectorAll('[data-delete-round]').forEach(button => {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await mockServer.saveMatch({action:'delete-round',matchId:Number(button.dataset.matchId),matchNumber:button.dataset.matchNumber,ring:Number(button.dataset.matchRing),round:Number(button.dataset.deleteRound)});
      window.location.reload();
    } catch (error) {
      toast(error.message, 'danger');
      button.disabled = false;
    }
  });
});
