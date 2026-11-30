<aside class="review-panel" aria-label="Review requests and selection">
  <div class="panel-section" data-visible-when="monitoring">
    <h2 class="panel-title">Review Request</h2>
    <div class="btn-group w-100 mb-2">
      <button class="btn btn-chung action-button" data-action="create-request" data-side="chung"><i class="fa-solid fa-flag"></i> Chung <kbd>C</kbd></button>
      <button class="btn btn-hong action-button" data-action="create-request" data-side="hong"><i class="fa-solid fa-flag"></i> Hong <kbd>H</kbd></button>
    </div>
    <h2 class="panel-title mt-3">Review Queue</h2>
    <div class="dropdown">
      <button id="reviewQueueToggle" class="btn btn-outline-secondary dropdown-toggle w-100 text-start text-wrap" type="button" data-bs-toggle="dropdown" data-bs-config='{"popperConfig":{"strategy":"fixed"}}' aria-expanded="false" aria-controls="pendingReviewList">No Review Selected</button>
      <ul id="pendingReviewList" class="dropdown-menu review-queue-menu" aria-labelledby="reviewQueueToggle"></ul>
    </div>
  </div>
</aside>
