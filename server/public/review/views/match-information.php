<aside id="reviewPanel" class="review-panel" aria-label="Match information">
  <div class="panel-section request-actions" data-visible-when="monitoring">
    <h2 class="panel-title">Match Information</h2>
    <div class="request-match-controls mb-2">
      <div class="request-match-number"><label for="requestMatchNumber" class="form-label small mb-1">Match number</label><input id="requestMatchNumber" class="form-control form-control-sm" type="text" autocomplete="off" required></div>
      <div class="request-match-round"><label for="requestMatchRound" class="form-label small mb-1">Round</label><input id="requestMatchRound" class="form-control form-control-sm" type="number" min="1" step="1" aria-describedby="requestRoundHint" required></div>
      <div class="request-match-information"><label for="requestMatchButton" class="form-label small mb-1">Details</label><br><button id="requestMatchButton" class="btn btn-sm btn-outline-primary" type="button" data-bs-toggle="modal" data-bs-target="#matchModal"><i class="fa-solid fa-pen-to-square"></i> Match</button></div>
    </div>
    <div class="panel-kicker" id="requestDivInfo">Loading Match Data...</div>

  </div>
  <section id="scoreOverlay" class="score-overlay" aria-label="Score overlay" hidden>
    <div class="score-overlay-heading"><strong>Score overlay</strong><span data-score="context">Waiting for PSS events</span></div>
    <div class="score-overlay-values">
      <div class="score-chung"><span>Chung</span><strong data-score="chung">—</strong><small>Gam-jeom <span data-score="chungPenalties">—</span></small></div>
      <div class="score-clock"><span>Match time</span><strong data-score="clock">—</strong></div>
      <div class="score-hong"><span>Hong</span><strong data-score="hong">—</strong><small>Gam-jeom <span data-score="hongPenalties">—</span></small></div>
    </div>
  </section>
</aside>
