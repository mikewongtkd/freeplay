<div class="modal fade" id="requestModal" tabindex="-1" aria-labelledby="requestModalTitle" aria-hidden="true">
  <div class="modal-dialog"><form id="requestForm" class="modal-content">
    <div class="modal-header"><h2 id="requestModalTitle" class="modal-title fs-5">Review request</h2><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel decision"></button></div>
    <div class="modal-body">
      <p id="requestModalContext" class="small text-secondary"></p>
      <label class="form-label" for="requestOrigin">Origin</label>
      <select id="requestOrigin" name="origin" class="form-select mb-3" required><option value="coach">Coach</option><option value="referee">Referee</option></select>
      <label class="form-label" for="requestIssueType">Issue type</label>
      <select id="requestIssueType" name="issueType" class="form-select mb-3" required><option value="standard">Standard</option><option value="technical">Technical</option></select>
      <label class="form-label" for="requestReason">Reason</label>
      <select id="requestReason" name="reason" class="form-select" required><option>Reason pending</option></select>
      <div id="requestReasonOtherGroup" class="mt-3 d-none">
        <label class="form-label" for="requestReasonOther">Other reason details</label>
        <input id="requestReasonOther" name="reasonOther" class="form-control" disabled>
      </div>
      <div id="requestGamJeomGroup" class="mt-3 d-none">
        <label class="form-label" for="requestGamJeomReason">Opponent's <em>gam-jeom</em></label>
        <select id="requestGamJeomReason" name="gamJeomReason" class="form-select" disabled></select>
      </div>
    </div>
    <div class="modal-footer"><span class="small text-secondary me-auto"><kbd>Esc</kbd> cancel · <kbd>Enter</kbd> save</span><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button><button type="submit" class="btn btn-primary">Save decision</button></div>
  </form></div>
</div>

<div class="modal fade" id="legendModal" tabindex="-1" aria-labelledby="legendTitle" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title fs-5" id="legendTitle">Timeline legend</h2><button class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body legend-list">
      <p><strong>Chung RM</strong> — dark blue request marker.</p>
      <p><strong>Hong RM</strong> — dark red request marker.</p>
      <p><span class="legend-swatch"></span><strong>Official request</strong> — operational context; not a coach quota event.</p>
      <p><span class="legend-swatch aur"></span><strong>AUR</strong> — Action Under Review at the common cursor.</p>
      <p><span class="legend-swatch cursor"></span><strong>Playback Cursor</strong> — current logical time for every camera.</p>
      <p><span class="legend-swatch live"></span><strong>Live Edge</strong> — newest available server time.</p>
      <p class="mb-0"><strong>PSSEL markers</strong> are navigation context only and do not adjudicate a request.</p>
    </div>
  </div></div>
</div>

<div class="modal fade" id="shortcutsModal" tabindex="-1" aria-labelledby="shortcutsTitle" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title fs-5" id="shortcutsTitle">Keyboard shortcuts</h2><button class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body"><div class="shortcut-grid">
      <kbd>Space</kbd><span>Play / pause</span><kbd>← / →</kbd><span>Previous / next frame</span>
      <kbd>Shift+←</kbd><span>Seek −1 second</span><kbd>Ctrl+←</kbd><span>Seek −5 seconds</span>
      <kbd>1 / 2 / 3</kbd><span>Show camera</span><kbd>M</kbd><span>Multi Camera View</span>
      <kbd>C / H</kbd><span>Chung / Hong request</span><kbd>S</kbd><span>Start selected review</span>
      <kbd>A</kbd><span>Mark AUR</span><kbd>L</kbd><span>Go Live</span>
      <kbd>P</kbd><span>Pause timeline and allow scrolling</span>
      <kbd>B</kbd><span>Return to AUR</span>
      <kbd>Alt+Arrows</kbd><span>Pan in SCV</span><kbd>+ / −</kbd><span>Zoom in / out in SCV</span>
    </div></div>
  </div></div>
</div>

<?php require __DIR__ . '/match-modal.php'; ?>

<div class="modal fade" id="cameraConfigModal" tabindex="-1" aria-labelledby="cameraConfigTitle" aria-hidden="true">
  <div class="modal-dialog modal-xl modal-dialog-scrollable"><form id="cameraConfigForm" class="modal-content">
    <div class="modal-header">
      <h2 class="modal-title fs-5" id="cameraConfigTitle">Camera configuration</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel camera configuration changes"></button>
    </div>
    <div class="modal-body">
      <input id="cameraConfigRing" name="ring" type="hidden">
      <div class="row g-3 fw-semibold small text-secondary d-none d-md-flex mb-1">
        <div class="col-md-1">Camera</div><div class="col-md-3">Stream ID</div><div class="col-md-3">Display name</div><div class="col-md-1">Offset (ms)</div><div class="col-md-2">Status</div><div class="col-md-2">Actions</div>
      </div>
      <?php for ($cameraNumber = 1; $cameraNumber <= 3; $cameraNumber++): ?>
      <fieldset class="row g-3 align-items-end border-top py-3 mb-0">
        <legend class="visually-hidden">Camera <?= $cameraNumber ?></legend>
        <div class="col-md-1"><label class="form-label d-md-none" for="cameraConfigNumber<?= $cameraNumber ?>">Camera</label><input id="cameraConfigNumber<?= $cameraNumber ?>" name="camera<?= $cameraNumber ?>Number" class="form-control" type="number" value="<?= $cameraNumber ?>" readonly></div>
        <div class="col-md-3"><label class="form-label d-md-none" for="cameraConfigStream<?= $cameraNumber ?>">Stream ID</label><input id="cameraConfigStream<?= $cameraNumber ?>" name="camera<?= $cameraNumber ?>StreamId" class="form-control" readonly></div>
        <div class="col-md-3"><label class="form-label d-md-none" for="cameraConfigName<?= $cameraNumber ?>">Display name</label><input id="cameraConfigName<?= $cameraNumber ?>" name="camera<?= $cameraNumber ?>Name" class="form-control" required></div>
        <div class="col-md-1"><label class="form-label d-md-none" for="cameraConfigOffset<?= $cameraNumber ?>">Sync offset (ms)</label><input id="cameraConfigOffset<?= $cameraNumber ?>" name="camera<?= $cameraNumber ?>SyncOffsetMs" class="form-control" type="number" step="1" required></div>
        <div class="col-md-2"><span id="cameraConfigStatus<?= $cameraNumber ?>" class="badge text-bg-secondary">Unavailable</span></div>
        <div class="col-md-2 dropdown">
          <button class="btn btn-sm btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">Actions</button>
          <ul id="cameraConfigActions<?= $cameraNumber ?>" class="dropdown-menu"></ul>
        </div>
      </fieldset>
      <?php endfor; ?>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button type="submit" class="btn btn-primary">Save</button>
    </div>
  </form></div>
</div>

<div class="modal fade" id="annotationModal" tabindex="-1" aria-labelledby="annotationTitle" aria-hidden="true">
  <div class="modal-dialog modal-lg modal-dialog-scrollable"><form id="annotationForm" class="modal-content">
    <div class="modal-header"><div><h2 class="modal-title fs-5" id="annotationTitle">IVR Sheet annotation</h2><div class="small text-secondary">Post-review details are not part of the response clock.</div></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">
      <div class="row g-3">
        <div class="col-md-4"><label class="form-label" for="annotationMatch">Match number</label><input id="annotationMatch" name="matchNumber" class="form-control"></div>
        <div class="col-md-4"><label class="form-label" for="annotationRound">Round</label><input id="annotationRound" name="round" class="form-control" type="number" min="1"></div>
        <div class="col-md-4"><label class="form-label" for="annotationActionTime">Action time</label><input id="annotationActionTime" name="actionTime" class="form-control" readonly></div>
        <div class="col-md-6"><label class="form-label" for="annotationIdentity">Request identity / origin</label><input id="annotationIdentity" name="identity" class="form-control" readonly></div>
        <div class="col-md-6"><label class="form-label" for="annotationJury">Review Jury</label><input id="annotationJury" name="reviewJury" class="form-control"></div>
        <div class="col-12"><label class="form-label" for="annotationReason">Request reason</label><select id="annotationReason" name="reason" class="form-select" required></select></div>
        <div id="annotationReasonOtherGroup" class="col-12 d-none">
          <label class="form-label" for="annotationReasonOther">Other reason details</label>
          <input id="annotationReasonOther" name="reasonOther" class="form-control" disabled>
        </div>
        <div id="annotationGamJeomGroup" class="col-12 d-none">
          <label class="form-label" for="annotationGamJeomReason">Opponent's <em>gam-jeom</em></label>
          <select id="annotationGamJeomReason" name="gamJeomReason" class="form-select" disabled></select>
        </div>
        <div class="col-md-6"><label class="form-label" for="annotationResult">Result</label><input id="annotationResult" name="result" class="form-control" readonly></div>
        <div class="col-12"><label class="form-label" for="annotationExplanation">Explanation</label><textarea id="annotationExplanation" name="explanation" class="form-control" rows="3"></textarea></div>
        <div class="col-12"><label class="form-label" for="annotationNotes">Notes</label><textarea id="annotationNotes" name="notes" class="form-control" rows="2"></textarea></div>
      </div>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button><button class="btn btn-primary" type="submit">Save annotation</button></div>
  </form></div>
</div>

<div class="modal fade" id="replaceAurModal" tabindex="-1" aria-labelledby="replaceAurTitle" aria-describedby="replaceAurDescription" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered"><form id="replaceAurForm" class="modal-content">
    <div class="modal-header">
      <h2 class="modal-title fs-5" id="replaceAurTitle"><i class="fa-solid fa-triangle-exclamation text-warning me-2"></i>Replace existing AUR?</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel AUR replacement"></button>
    </div>
    <div class="modal-body">
      <p id="replaceAurDescription">This review already has an Action Under Review marker. Confirm that you intend to replace it with the current playback position.</p>
      <dl class="row mb-0 small">
        <dt class="col-5">Existing AUR</dt><dd id="replaceAurExisting" class="col-7 text-end font-monospace">—</dd>
        <dt class="col-5">New AUR</dt><dd id="replaceAurNew" class="col-7 text-end font-monospace">—</dd>
      </dl>
    </div>
    <div class="modal-footer">
      <span class="small text-secondary me-auto"><kbd>Esc</kbd> cancel · <kbd>Enter</kbd> replace</span>
      <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button id="replaceAurConfirm" type="submit" class="btn btn-warning"><i class="fa-solid fa-thumbtack"></i> Replace AUR</button>
    </div>
  </form></div>
</div>

<div class="modal fade" id="deleteRequestModal" tabindex="-1" aria-labelledby="deleteRequestTitle" aria-describedby="deleteRequestDescription" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered"><form id="deleteRequestForm" class="modal-content">
    <div class="modal-header">
      <h2 class="modal-title fs-5" id="deleteRequestTitle"><i class="fa-solid fa-triangle-exclamation text-danger me-2"></i>Delete review request?</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cancel request deletion"></button>
    </div>
    <div class="modal-body">
      <p id="deleteRequestDescription">This permanently removes the request and its markers from the timeline.</p>
      <dl class="row mb-0 small">
        <dt class="col-5">Request</dt><dd id="deleteRequestId" class="col-7 text-end">—</dd>
        <dt class="col-5">Request time</dt><dd id="deleteRequestRm" class="col-7 text-end font-monospace">—</dd>
      </dl>
    </div>
    <div class="modal-footer">
      <span class="small text-secondary me-auto"><kbd>Esc</kbd> cancel · <kbd>Enter</kbd> delete</span>
      <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button id="deleteRequestConfirm" type="submit" class="btn btn-danger"><i class="fa-solid fa-trash"></i> Delete Request</button>
    </div>
  </form></div>
</div>

<?php if ($matchRequestError !== null): ?>
<div class="modal fade" id="matchRequestErrorModal" tabindex="-1" aria-labelledby="matchRequestErrorTitle" aria-describedby="matchRequestErrorDescription" aria-hidden="true" data-bs-backdrop="static" data-bs-keyboard="false">
  <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
    <div class="modal-header">
      <h2 class="modal-title fs-5" id="matchRequestErrorTitle"><i class="fa-solid fa-circle-exclamation text-danger me-2"></i><?= htmlspecialchars($matchRequestError['title'], ENT_QUOTES, 'UTF-8') ?></h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Dismiss match error"></button>
    </div>
    <div class="modal-body">
      <p id="matchRequestErrorDescription" class="mb-0"><?= htmlspecialchars($matchRequestError['message'], ENT_QUOTES, 'UTF-8') ?></p>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-primary" data-bs-dismiss="modal">OK</button>
    </div>
  </div></div>
</div>
<?php endif; ?>
