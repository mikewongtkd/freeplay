<?php
declare(strict_types=1);

require_once __DIR__ . '/includes/api-common.php';
require_once __DIR__ . '/includes/report-time.php';

$config = require __DIR__ . '/config/prototype.php';
$pageTitle = 'Review Report · ' . $config['name'];
$bodyClass = 'ivr-list-body';
$headerMode = 'report';
$ring = null;
$matchNumber = trim((string) ($_GET['match'] ?? ''));
$round = null;
$ringValue = filter_input(INPUT_GET, 'ring', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 14]]);
$roundValue = filter_input(INPUT_GET, 'round', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
$parameterErrors = [];
$databaseError = null;
$tournament = null;
$tournamentName = 'Current tournament';
$reviews = [];

if (isset($_GET['ring']) && $_GET['ring'] !== '') {
    if ($ringValue === false || $ringValue === null) {
        $parameterErrors[] = 'The ring parameter must be a number from 1 through 14.';
    } else {
        $ring = $ringValue;
    }
}

if (isset($_GET['round']) && $_GET['round'] !== '') {
    if ($roundValue === false || $roundValue === null) {
        $parameterErrors[] = 'The round parameter must be a positive integer.';
    } else {
        $round = $roundValue;
    }
}

$contextParts = [];
if ($ring !== null) $contextParts[] = 'Ring ' . $ring;
if ($matchNumber !== '') $contextParts[] = 'Match ' . $matchNumber;
if ($round !== null) $contextParts[] = 'Round ' . $round;
$headerContext = $contextParts === [] ? 'All reviews' : implode(' · ', $contextParts);

try {
    ivr_report_timezone();
    $db = ivr_db();
    $tournament = $db->query(<<<'SQL'
        SELECT *
        FROM ivr_tournaments
        WHERE status = 'active'
        ORDER BY COALESCE(starts_at, updated_at) DESC, id DESC
        LIMIT 1
        SQL)->fetch() ?: null;

    if ($tournament !== null) {
        $tournamentName = (string) $tournament['name'];
        $sql = <<<'SQL'
            SELECT rr.public_id, rr.side, rr.origin, rr.issue_type, rr.reason,
                   rr.issues_json, rr.status, rr.request_mark_epoch_us,
                   rr.review_start_epoch_us, rr.aur_epoch_us,
                   rr.cameras_available_json,
                   rr.cameras_reviewed_json, rr.operator_identity,
                   r.ring_number, m.match_number, m.round_number,
                   d.result, d.decided_at_epoch_us, d.review_duration_ms,
                   d.quota_outcome, d.recommendations,
                   a.review_jury, a.reason AS annotation_reason, a.explanation, a.notes
            FROM ivr_review_requests rr
            JOIN ivr_rings r ON r.id = rr.ring_id
            LEFT JOIN ivr_matches m ON m.id = rr.match_id
            LEFT JOIN ivr_review_decisions d ON d.review_request_id = rr.id
            LEFT JOIN ivr_review_annotations a ON a.review_request_id = rr.id
            WHERE r.tournament_id = :tournament_id
            SQL;
        $parameters = ['tournament_id' => (int) $tournament['id']];
        if ($ring !== null) {
            $sql .= ' AND r.ring_number = :ring_number';
            $parameters['ring_number'] = $ring;
        }
        if ($matchNumber !== '') {
            $sql .= ' AND m.match_number = :match_number';
            $parameters['match_number'] = $matchNumber;
        }
        if ($round !== null) {
            $sql .= ' AND m.round_number = :round_number';
            $parameters['round_number'] = $round;
        }
        $sql .= ' ORDER BY rr.request_mark_epoch_us DESC, rr.id DESC';
        $statement = $db->prepare($sql);
        $statement->execute($parameters);
        $reviews = $statement->fetchAll();
    }
} catch (Throwable $error) {
    error_log('FreePlay review report: ' . $error->getMessage());
    $databaseError = 'The review database or server timezone configuration could not be loaded. Please check the server log and try again.';
}

function ivr_report_time(mixed $epochUs): string
{
    return ivr_report_timestamp($epochUs);
}

function ivr_report_status_class(string $status): string
{
    return match ($status) {
        'active' => 'text-bg-success',
        'selected' => 'text-bg-info',
        'completed', 'resolved_without_review' => 'text-bg-primary',
        'cancelled' => 'text-bg-danger',
        default => 'text-bg-secondary',
    };
}

function ivr_report_json_list(?string $json): string
{
    $values = json_decode($json ?: '[]', true);
    if (!is_array($values) || $values === []) return '—';
    return implode(', ', array_map(static fn (mixed $value): string => (string) $value, $values));
}

require __DIR__ . '/includes/header.php';
?>
<main id="ivrMain" class="matches-shell container">
  <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 mb-4">
    <div>
      <h1 class="h3 mb-1">IVR Review Report</h1>
      <p class="text-secondary mb-0"><?= htmlspecialchars($tournamentName, ENT_QUOTES, 'UTF-8') ?> · <?= htmlspecialchars($headerContext, ENT_QUOTES, 'UTF-8') ?></p>
    </div>
    <form class="d-flex flex-wrap align-items-end gap-2" method="get" action="/review/report.php">
      <div>
        <label class="form-label small mb-1" for="reportRing">Ring</label>
        <input id="reportRing" class="form-control form-control-sm" type="number" name="ring" min="1" max="14" value="<?= $ring === null ? '' : (int) $ring ?>" placeholder="All">
      </div>
      <div>
        <label class="form-label small mb-1" for="reportMatch">Match</label>
        <input id="reportMatch" class="form-control form-control-sm" name="match" value="<?= htmlspecialchars($matchNumber, ENT_QUOTES, 'UTF-8') ?>" placeholder="All">
      </div>
      <div>
        <label class="form-label small mb-1" for="reportRound">Round</label>
        <input id="reportRound" class="form-control form-control-sm" type="number" name="round" min="1" value="<?= $round ?? '' ?>" placeholder="All">
      </div>
      <button class="btn btn-sm btn-primary" type="submit">Apply</button>
      <?php if ($ring !== null || $matchNumber !== '' || $round !== null || $parameterErrors !== []): ?><a class="btn btn-sm btn-outline-secondary" href="/review/report.php">Clear</a><?php endif; ?>
    </form>
  </div>

  <?php foreach ($parameterErrors as $parameterError): ?>
    <div class="alert alert-warning" role="alert"><?= htmlspecialchars($parameterError, ENT_QUOTES, 'UTF-8') ?></div>
  <?php endforeach; ?>
  <?php if ($databaseError !== null): ?>
    <div class="alert alert-danger" role="alert"><?= htmlspecialchars($databaseError, ENT_QUOTES, 'UTF-8') ?></div>
  <?php elseif ($tournament === null): ?>
    <div class="alert alert-info" role="status">No current tournament was found.</div>
  <?php elseif ($reviews === []): ?>
    <div class="alert alert-info" role="status">No reviews were found for the selected filters.</div>
  <?php else: ?>
    <div class="d-grid gap-3">
    <?php foreach ($reviews as $review):
        $reviewRound = $review['round_number'] === null ? 1 : max(1, (int) $review['round_number']);
        $reviewUrl = $review['match_number'] === null ? null : '/review/index.php?' . http_build_query([
            'ring' => (int) $review['ring_number'],
            'match' => $review['match_number'],
            'round' => $reviewRound,
            'request' => preg_replace('/^(R\d+)-\d{6}$/', '$1', (string) $review['public_id']),
        ]);
    ?>
      <article class="card match-list-card">
        <div class="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            <strong><?= htmlspecialchars(preg_replace('/^(R\d+)-\d{6}$/', '$1', (string) $review['public_id']), ENT_QUOTES, 'UTF-8') ?></strong>
            <span class="badge <?= $review['side'] === 'chung' ? 'text-bg-primary' : 'text-bg-danger' ?>"><?= htmlspecialchars(ucfirst((string) $review['side']), ENT_QUOTES, 'UTF-8') ?></span>
            <span class="badge <?= ivr_report_status_class((string) $review['status']) ?>"><?= htmlspecialchars(ucwords(str_replace('_', ' ', (string) $review['status'])), ENT_QUOTES, 'UTF-8') ?></span>
          </div>
          <div class="small text-secondary">Ring <?= (int) $review['ring_number'] ?> · Match <?= htmlspecialchars((string) ($review['match_number'] ?? '—'), ENT_QUOTES, 'UTF-8') ?> · Round <?= $reviewRound ?></div>
          <button class="btn btn-sm btn-outline-secondary d-print-none" type="button" data-bs-toggle="modal" data-bs-target="#annotationModal" data-review-id="<?= htmlspecialchars((string) $review['public_id'], ENT_QUOTES, 'UTF-8') ?>" data-review-ring="<?= (int) $review['ring_number'] ?>" data-timezone="<?= htmlspecialchars(ivr_report_timezone()->getName(), ENT_QUOTES, 'UTF-8') ?>" <?= in_array($review['status'], ['completed','resolved_without_review'], true) ? '' : 'disabled title="Finalize the review before editing its IVR report."' ?>><i class="fa-solid fa-pen-to-square"></i> Edit IVR Report</button>
          <?php if (in_array($review['status'], ['cancelled','resolved_without_review'], true)): ?>
          <button class="btn btn-sm btn-outline-danger d-print-none" type="button" data-bs-toggle="modal" data-bs-target="#deleteRequestModal" data-review-id="<?= htmlspecialchars((string) $review['public_id'], ENT_QUOTES, 'UTF-8') ?>" data-review-ring="<?= (int) $review['ring_number'] ?>" data-review-time="<?= htmlspecialchars(ivr_report_time($review['request_mark_epoch_us']), ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-trash"></i> Delete Request</button>
          <?php endif; ?>
        </div>
        <div class="card-body">
          <div class="row g-3">
            <div class="col-md-4"><div class="small text-secondary">Request</div><div><?= htmlspecialchars(ucfirst((string) $review['origin']), ENT_QUOTES, 'UTF-8') ?> · <?= $review['issue_type'] === 'technical' ? 'Technical (Green)' : 'Team (Red or Blue)' ?></div><div><?= htmlspecialchars((string) ($review['reason'] ?: 'Reason not recorded'), ENT_QUOTES, 'UTF-8') ?></div></div>
            <div class="col-md-4"><div class="small text-secondary">Issues</div><div><?= htmlspecialchars(ivr_report_json_list($review['issues_json']), ENT_QUOTES, 'UTF-8') ?></div><div class="small text-secondary mt-2">Cameras reviewed</div><div><?= htmlspecialchars(ivr_report_json_list($review['cameras_reviewed_json']), ENT_QUOTES, 'UTF-8') ?></div></div>
            <div class="col-md-4"><div class="small text-secondary">Result</div><div><?= htmlspecialchars($review['result'] === null ? 'Pending' : ucwords(str_replace('_', ' ', (string) $review['result'])), ENT_QUOTES, 'UTF-8') ?></div><div class="small text-secondary mt-2">Quota outcome</div><div><?= htmlspecialchars($review['quota_outcome'] === null ? '—' : ucwords(str_replace('_', ' ', (string) $review['quota_outcome'])), ENT_QUOTES, 'UTF-8') ?></div></div>
          </div>
          <?php if ($review['annotation_reason'] || $review['review_jury']): ?>
          <div class="row g-3 mt-1">
            <div class="col-md-8"><div class="small text-secondary">IVR report reason</div><div><?= htmlspecialchars((string) ($review['annotation_reason'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></div></div>
            <div class="col-md-4"><div class="small text-secondary">Review Jury</div><div><?= htmlspecialchars((string) ($review['review_jury'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></div></div>
          </div>
          <?php endif; ?>
          <hr>
          <div class="row g-3 small">
            <div class="col-md-4"><span class="text-secondary">Requested:</span><br><?= ivr_report_time($review['request_mark_epoch_us']) ?></div>
            <div class="col-md-4"><span class="text-secondary">AUR:</span><br><?= ivr_report_time($review['aur_epoch_us']) ?></div>
            <div class="col-md-4"><span class="text-secondary">Decision:</span><br><?= ivr_report_time($review['decided_at_epoch_us']) ?><?= $review['review_duration_ms'] === null ? '' : '<br>' . number_format((int) $review['review_duration_ms'] / 1000, 3) . ' s' ?></div>
          </div>
          <?php if ($review['explanation'] || $review['notes'] || $review['recommendations']): ?>
          <div class="alert alert-light border mt-3 mb-0"><strong>Notes:</strong> <?= htmlspecialchars(implode(' · ', array_filter([$review['explanation'], $review['notes'], $review['recommendations']])), ENT_QUOTES, 'UTF-8') ?></div>
          <?php endif; ?>
        </div>
        <?php if ($reviewUrl !== null): ?><div class="card-footer text-end d-print-none"><a class="btn btn-sm btn-outline-primary" href="<?= htmlspecialchars($reviewUrl, ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-video"></i> Review</a></div><?php endif; ?>
      </article>
    <?php endforeach; ?>
    </div>
  <?php endif; ?>
</main>
<?php require __DIR__ . '/includes/annotation-modal.php'; ?>
<?php require __DIR__ . '/includes/delete-request-modal.php'; ?>
<script src="/vendor/bootstrap/5.3.3/js/bootstrap.bundle.min.js"></script>
<script src="/vendor/jquery/3.7.1/jquery.min.js"></script>
<script type="module" src="/review/assets/js/report-editor.js"></script>
<script>
$(() => {
  $('#closeReportTab').off( 'click' ).click(() => {
    console.log('Closing report tab...'); // MW
    window.close();
    // A browser can refuse to close a tab that the app did not open.
    window.setTimeout(() => window.alert('Use your browser’s close-tab command to close this report.'), 100);
  });
});
</script>
</body>
</html>
