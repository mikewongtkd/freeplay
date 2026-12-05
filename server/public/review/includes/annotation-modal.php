<div class="modal fade" id="annotationModal" tabindex="-1" aria-labelledby="annotationTitle" aria-hidden="true">
  <div class="modal-dialog modal-lg modal-dialog-scrollable"><form id="annotationForm" class="modal-content">
    <div class="modal-header"><div><h2 class="modal-title fs-5" id="annotationTitle">IVR Sheet annotation</h2></div><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">
      <div class="row g-3">
        <div class="col-md-4"><label class="form-label" for="annotationRequestName">Review request</label><input id="annotationRequestName" name="requestName" class="form-control" readonly></div>
        <div class="col-md-4"><label class="form-label" for="annotationMatch">Match number</label><input id="annotationMatch" name="matchNumber" class="form-control" readonly></div>
        <div class="col-md-4"><label class="form-label" for="annotationRound">Round</label><input id="annotationRound" name="round" class="form-control" type="number" min="1" readonly></div>
        <div class="col-12"><div class="row g-3">
          <div class="col-md-6"><label class="form-label" for="annotationRequestTime">Request time</label><input id="annotationRequestTime" name="requestTime" class="form-control" type="time" step="0.001" required></div>
          <div class="col-md-6"><label class="form-label" for="annotationActionTime">Action time</label><input id="annotationActionTime" name="actionTime" class="form-control" type="time" step="0.001"></div>
        </div></div>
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
        <div class="col-12"><div class="row g-3">
          <?php foreach ([1,2] as $issueNumber): $issuePrefix = 'annotationIssue' . $issueNumber; ?>
          <div class="col-md-6">
            <label class="form-label" for="<?= $issuePrefix ?>Reason">Issues Found <?= $issueNumber ?></label>
            <select id="<?= $issuePrefix ?>Reason" name="issue<?= $issueNumber ?>" class="form-select" required></select>
            <div id="<?= $issuePrefix ?>ReasonOtherGroup" class="mt-2 d-none">
              <label class="form-label" for="<?= $issuePrefix ?>ReasonOther">Other issue details</label>
              <input id="<?= $issuePrefix ?>ReasonOther" name="issue<?= $issueNumber ?>Other" class="form-control" disabled>
            </div>
            <div id="<?= $issuePrefix ?>GamJeomGroup" class="mt-2 d-none">
              <label class="form-label" for="<?= $issuePrefix ?>GamJeomReason">Opponent's <em>gam-jeom</em></label>
              <select id="<?= $issuePrefix ?>GamJeomReason" name="issue<?= $issueNumber ?>GamJeom" class="form-select" disabled></select>
            </div>
          </div>
          <?php endforeach; ?>
        </div></div>
        <div class="col-md-6"><label class="form-label" for="annotationResult">Result</label><input id="annotationResult" name="result" class="form-control" readonly></div>
        <div class="col-12"><label class="form-label" for="annotationExplanation">Explanation</label><textarea id="annotationExplanation" name="explanation" class="form-control" rows="3"></textarea></div>
        <div class="col-12"><label class="form-label" for="annotationNotes">Notes</label><textarea id="annotationNotes" name="notes" class="form-control" rows="2"></textarea></div>
      </div>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Close</button><button class="btn btn-primary" type="submit">Save annotation</button></div>
  </form></div>
</div>

