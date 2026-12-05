<?php
declare(strict_types=1);

require_once __DIR__ . '/includes/api-common.php';
require_once __DIR__ . '/includes/report-time.php';

$config = require __DIR__ . '/config/prototype.php';
$pageTitle = 'Matches · ' . $config['name'];
$bodyClass = 'ivr-list-body';
$headerMode = 'matches';
$ring = null;
$ringParameterPresent = array_key_exists('ring', $_GET);
$ringValue = filter_input(INPUT_GET, 'ring', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 14]]);
$parameterError = null;
$databaseError = null;
$tournament = null;
$tournamentName = 'Current tournament';
$matches = [];
$matchGroups = [];

if ($ringParameterPresent) {
    if ($ringValue === false || $ringValue === null) {
        $parameterError = 'The ring parameter must be a number from 1 through 14.';
    } else {
        $ring = $ringValue;
    }
}
$headerContext = $ring === null ? 'All rings' : 'Ring ' . $ring;

try {
    ivr_report_timezone();
    $db = ivr_db();
    $tournament = $db->query(<<<'SQL'
        SELECT *
        FROM ivr_tournaments
        WHERE status = 'active'
        ORDER BY COALESCE(starts_at, updated_at) DESC,
                 id DESC
        LIMIT 1
        SQL)->fetch() ?: null;

    if ($tournament !== null) {
        $tournamentName = (string) $tournament['name'];
        $sql = <<<'SQL'
            SELECT m.id, m.match_number, m.division, m.stage, m.round_number,
                   m.status, m.scheduled_at, m.updated_at, m.started_at_epoch_us,
                   m.ended_at_epoch_us, m.recording_start_epoch_us,
                   r.ring_number,
                   (EXISTS(SELECT 1 FROM ivr_review_requests q WHERE q.match_id=m.id)
                    OR EXISTS(SELECT 1 FROM ivr_orphan_aurs a WHERE a.match_id=m.id)
                    OR EXISTS(SELECT 1 FROM ivr_orphan_aur_history h WHERE h.match_id=m.id)) AS has_review_data,
                   chung.display_name AS chung_name, chung.team_name AS chung_team,
                   hong.display_name AS hong_name, hong.team_name AS hong_team
            FROM ivr_matches m
            JOIN ivr_rings r ON r.id = m.ring_id
            LEFT JOIN ivr_competitors chung ON chung.id = m.chung_competitor_id
            LEFT JOIN ivr_competitors hong ON hong.id = m.hong_competitor_id
            WHERE r.tournament_id = :tournament_id
            SQL;
        $parameters = ['tournament_id' => (int) $tournament['id']];
        $sql .= ' ORDER BY r.ring_number, COALESCE(m.scheduled_at, m.created_at), m.id';
        $statement = $db->prepare($sql);
        $statement->execute($parameters);
        $matches = $statement->fetchAll();
        $matchGroups = ivr_group_matches($matches);
        if ($ring !== null) $matchGroups = array_values(array_filter($matchGroups, static fn(array $group): bool => (int) $group['match']['ring_number'] === $ring));
    }
} catch (Throwable $error) {
    error_log('FreePlay match report: ' . $error->getMessage());
    $databaseError = 'The match database or server timezone configuration could not be loaded. Please check the server log and try again.';
}

/** Keep string identifiers distinct, including numeric-looking names like 001. */
function ivr_group_matches(array $rows): array
{
    $groups = [];
    foreach ($rows as $row) {
        $key = 'match:' . $row['match_number'];
        if (!isset($groups[$key])) $groups[$key] = ['match'=>$row,'rounds'=>[]];
        $groups[$key]['rounds'][] = $row;
        $current = $groups[$key]['match'];
        if ([$row['updated_at'], (int) $row['id']] > [$current['updated_at'], (int) $current['id']]) $groups[$key]['match'] = $row;
    }
    foreach ($groups as &$group) usort($group['rounds'], static fn(array $a, array $b): int => (int) $a['round_number'] <=> (int) $b['round_number']);
    unset($group);
    uasort($groups, static fn(array $a, array $b): int =>
        ((int) $a['match']['ring_number'] <=> (int) $b['match']['ring_number'])
        ?: strnatcasecmp((string) $a['match']['match_number'], (string) $b['match']['match_number'])
        ?: strcmp((string) $a['match']['match_number'], (string) $b['match']['match_number']));
    return array_values($groups);
}

/** Build chronological starts once, independently of match-number ordering. */
function ivr_match_gap_index(array $groups): array
{
    $index = [];
    foreach ($groups as $group) {
        $start = null;
        foreach ($group['rounds'] as $row) {
            $roundStart = $row['started_at_epoch_us'] ?? (in_array($row['status'], ['active','paused','completed'], true) ? $row['recording_start_epoch_us'] : null);
            if ($roundStart !== null) $start = $start === null ? $roundStart : min($start, $roundStart);
        }
        if ($start !== null) $index[(int) $group['match']['ring_number']][] = ['start'=>$start,'number'=>$group['match']['match_number']];
    }
    foreach ($index as &$starts) usort($starts, static fn(array $a, array $b): int => $a['start'] <=> $b['start']);
    unset($starts);
    return $index;
}

function ivr_match_gap(array $group, array $index): array
{
    $last = $group['rounds'][count($group['rounds']) - 1];
    $end = $last['ended_at_epoch_us'];
    $nextStart = null;
    if ($end !== null) {
        $starts = $index[(int) $group['match']['ring_number']] ?? [];
        $low = 0; $high = count($starts);
        while ($low < $high) {
            $middle = intdiv($low + $high, 2);
            if ($starts[$middle]['start'] < $end) $low = $middle + 1;
            else $high = $middle;
        }
        for ($i = $low; $i < count($starts); $i++) if ($starts[$i]['number'] !== $group['match']['match_number']) {
            $nextStart = $starts[$i]['start']; break;
        }
    }
    return ['label'=>$nextStart === null ? 'After' : 'Between',
        'url'=>$end === null ? null : '/review/index.php?' . http_build_query([
            'ring'=>(int) $last['ring_number'],'match'=>$last['match_number'],'round'=>(int) $last['round_number'],
            'start'=>(float) $end/1000000,'end'=>$nextStart === null ? 'now' : (float) $nextStart/1000000,
        ])];
}

function ivr_match_time(?int $epochUs, bool $isFirstRound = false): string
{
    if ($epochUs === null) return '—';
    if( $isFirstRound ) {
      return ivr_report_date($epochUs) . ' ' . ivr_report_timestamp($epochUs);
    } else {
      return ivr_report_timestamp($epochUs);
    }
}

function ivr_status_class(string $status): string
{
    return match ($status) {
        'active' => 'text-bg-success',
        'paused' => 'text-bg-warning',
        'completed' => 'text-bg-primary',
        'cancelled' => 'text-bg-danger',
        default => 'text-bg-secondary',
    };
}

require __DIR__ . '/includes/header.php';
?>
<main id="ivrMain" class="matches-shell container">
  <div class="d-flex flex-wrap align-items-start justify-content-between gap-3 mb-4">
    <div>
      <h1 class="h3 mb-1">Matches</h1>
      <p class="text-secondary mb-0">
        <?= htmlspecialchars($tournamentName, ENT_QUOTES, 'UTF-8') ?> · <?= $ring === null ? 'All rings' : 'Ring ' . (int) $ring ?>
      </p>
    </div>
    <form class="d-flex align-items-end gap-2" method="get" action="/review/matches.php">
      <?php if ($reportNewTab): ?><input type="hidden" name="newTab" value="1"><?php endif; ?>
      <div>
        <label class="form-label small mb-1" for="matchesRing">Filter by ring</label>
        <input id="matchesRing" class="form-control form-control-sm" type="number" name="ring" min="1" max="14" value="<?= $ring === null ? '' : (int) $ring ?>" placeholder="All">
      </div>
      <button class="btn btn-sm btn-primary" type="submit">Apply</button>
      <?php if ($ring !== null): ?><a class="btn btn-sm btn-outline-secondary" href="/review/matches.php<?= $reportNewTab ? '?newTab=1' : '' ?>">Clear</a><?php endif; ?>
    </form>
  </div>

  <?php if ($parameterError !== null): ?>
    <div class="alert alert-warning" role="alert"><?= htmlspecialchars($parameterError, ENT_QUOTES, 'UTF-8') ?></div>
  <?php endif; ?>
  <?php if ($databaseError !== null): ?>
    <div class="alert alert-danger" role="alert"><?= htmlspecialchars($databaseError, ENT_QUOTES, 'UTF-8') ?></div>
  <?php elseif ($tournament === null): ?>
    <div class="alert alert-info" role="status">No current tournament was found.</div>
  <?php elseif ($matchGroups === []): ?>
    <div class="alert alert-info" role="status">No matches were found<?= $ring === null ? '' : ' for Ring ' . (int) $ring ?>.</div>
  <?php else: ?>
    <?php $matchGapIndex = ivr_match_gap_index($matchGroups); ?>
    <?php foreach ($matchGroups as $group):
        $match = $group['match'];
        $headingId = 'match-heading-' . (int) $match['id'];
        $roundNumbers = array_map('intval', array_column($group['rounds'], 'round_number'));
        $lastRound = max($roundNumbers);
        $matchGap = ivr_match_gap($group, $matchGapIndex);
        $firstRoundStart = null;
        foreach ($group['rounds'] as $row) if ((int) $row['round_number'] === 1) {
            $firstRoundStart = $row['started_at_epoch_us'] ?? $row['recording_start_epoch_us'];
            break;
        }
    ?>
    <section class="card match-list-card mb-4" data-match-group="<?= htmlspecialchars((string) $match['match_number'], ENT_QUOTES, 'UTF-8') ?>" aria-labelledby="<?= $headingId ?>">
      <div class="card-header d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div><h2 id="<?= $headingId ?>" class="h5 mb-0">Match <?= htmlspecialchars((string) $match['match_number'], ENT_QUOTES, 'UTF-8') ?></h2><div class="small text-secondary mt-1">Start: <?= ivr_match_time($firstRoundStart, true) ?></div></div>
        <button class="btn btn-sm btn-outline-secondary text-nowrap d-print-none" type="button" data-bs-toggle="modal" data-bs-target="#matchModal" data-match-scope="match" data-match-number="<?= htmlspecialchars((string) $match['match_number'], ENT_QUOTES, 'UTF-8') ?>" data-match-round="<?= (int) $match['round_number'] ?>" data-match-ring="<?= (int) $match['ring_number'] ?>"><i class="fa-solid fa-pen-to-square"></i> Edit Match</button>
      </div>
      <div class="card-body border-bottom">
        <dl class="row g-3 mb-0">
          <div class="col-6 col-md-2"><dt class="small text-secondary fw-normal">Ring</dt><dd class="mb-0"><?= (int) $match['ring_number'] ?></dd></div>
          <div class="col-6 col-md-2"><dt class="small text-secondary fw-normal">Division</dt><dd class="mb-0"><?= htmlspecialchars((string) ($match['division'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></dd></div>
          <div class="col-6 col-md-2"><dt class="small text-secondary fw-normal">Stage</dt><dd class="mb-0"><?= htmlspecialchars((string) ($match['stage'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></dd></div>
          <div class="col-6 col-md-3"><dt class="small text-primary fw-normal">Chung</dt><dd class="mb-0"><div><?= htmlspecialchars((string) ($match['chung_name'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></div><small class="text-secondary"><?= htmlspecialchars((string) ($match['chung_team'] ?: ''), ENT_QUOTES, 'UTF-8') ?></small></dd></div>
          <div class="col-6 col-md-3"><dt class="small text-danger fw-normal">Hong</dt><dd class="mb-0"><div><?= htmlspecialchars((string) ($match['hong_name'] ?: '—'), ENT_QUOTES, 'UTF-8') ?></div><small class="text-secondary"><?= htmlspecialchars((string) ($match['hong_team'] ?: ''), ENT_QUOTES, 'UTF-8') ?></small></dd></div>
        </dl>
      </div>
      <div class="table-responsive">
        <table class="table table-hover align-middle">
          <thead class="table-light">
            <tr><th scope="col">Round</th><th scope="col">Status</th><th scope="col">Recording</th><th class="d-print-none"><span class="visually-hidden">Action</span></th></tr>
          </thead>
          <tbody>
          <?php foreach ($group['rounds'] as $roundMatch):
              $round = max(1, (int) $roundMatch['round_number']);
              $reviewUrl = '/review/index.php?' . http_build_query(['ring'=>(int) $roundMatch['ring_number'],'match'=>$roundMatch['match_number'],'round'=>$round]);
              $restUrl = in_array($round + 1, $roundNumbers, true)
                  ? '/review/index.php?' . http_build_query(['ring'=>(int) $roundMatch['ring_number'],'match'=>$roundMatch['match_number'],'rest'=>$round]) : null;
          ?>
            <tr data-match-round="<?= $round ?>">
              <th scope="row"><?= $round ?></th>
              <td><div class="d-flex align-items-center gap-2"><span class="badge <?= ivr_status_class((string) $roundMatch['status']) ?>"><?= htmlspecialchars(ucfirst((string) $roundMatch['status']), ENT_QUOTES, 'UTF-8') ?></span>
                <?php if ($roundMatch['status'] === 'scheduled' && $roundMatch['started_at_epoch_us'] === null && $roundMatch['ended_at_epoch_us'] === null && $roundMatch['recording_start_epoch_us'] === null && !(int) $roundMatch['has_review_data']): ?>
                <button type="button" class="btn btn-sm btn-outline-danger d-print-none" data-delete-round="<?= $round ?>" data-match-id="<?= (int) $roundMatch['id'] ?>" data-match-number="<?= htmlspecialchars((string) $roundMatch['match_number'], ENT_QUOTES, 'UTF-8') ?>" data-match-ring="<?= (int) $roundMatch['ring_number'] ?>" aria-label="Delete unused round <?= $round ?> of match <?= htmlspecialchars((string) $roundMatch['match_number'], ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-trash"></i> Delete</button>
                <?php endif; ?>
              </div></td>
              <td class="small"><div><span class="text-secondary">Start:</span> <?= ivr_match_time($roundMatch['recording_start_epoch_us']) ?></div><div><span class="text-secondary">End:</span> <?= ivr_match_time($roundMatch['ended_at_epoch_us']) ?></div></td>
              <td class="text-end d-print-none"><div class="d-flex flex-wrap justify-content-end gap-2">
                <a class="btn btn-sm btn-outline-primary text-nowrap" href="<?= htmlspecialchars($reviewUrl, ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-video"></i> Round <?= $round ?></a>
                <?php if ($round === $lastRound): ?>
                  <?php if ($matchGap['url'] !== null): ?><a class="btn btn-sm btn-outline-secondary text-nowrap" href="<?= htmlspecialchars($matchGap['url'], ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-video"></i> <?= $matchGap['label'] ?></a>
                  <?php else: ?><button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" disabled title="This round needs a recorded end time before its following interval can be reviewed."><i class="fa-solid fa-video"></i> <?= $matchGap['label'] ?></button><?php endif; ?>
                <?php endif; ?>
                <?php if ($restUrl !== null): ?><a class="btn btn-sm btn-outline-secondary text-nowrap" href="<?= htmlspecialchars($restUrl, ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-video"></i> Rest <?= $round ?></a><?php endif; ?>
              </div></td>
            </tr>
          <?php endforeach; ?>
          </tbody>
        </table>
      </div>
    </section>
    <?php endforeach; ?>
  <?php endif; ?>
</main>
<?php $matchEditorScope = 'match'; require __DIR__ . '/includes/match-modal.php'; ?>
<div id="matchEditorToasts" class="toast-container position-fixed bottom-0 end-0 p-3" aria-live="polite"></div>
<script src="/vendor/bootstrap/5.3.3/js/bootstrap.bundle.min.js"></script>
<script type="module" src="/review/assets/js/match-editor.js"></script>
</body>
</html>
