<?php
declare(strict_types=1);
require_once __DIR__ . '/includes/simulation.php';
$simulationSelection = ivr_simulation_selection();
$config = require __DIR__ . '/config/prototype.php';
$ringValue = filter_input(INPUT_GET, 'ring', FILTER_VALIDATE_INT);
$ring = $ringValue === false || $ringValue === null ? $config['defaultRing'] : max(1, min(14, $ringValue));
$requestedMatchNumber = trim((string) ($_GET['match'] ?? ''));
$roundValue = filter_input(INPUT_GET, 'round', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
$requestedRound = $roundValue === false || $roundValue === null ? 1 : $roundValue;
$matchRequestError = null;
$requestedReviewId = null;
$requestLinkError = null;
$requestedReviewName = trim((string) ($_GET['request'] ?? ''));
if ($requestedReviewName !== '') {
    require_once __DIR__ . '/includes/api-common.php';
    require_once __DIR__ . '/includes/request-link.php';
    try {
        $request = ivr_request_link(ivr_db(), $requestedReviewName,
            isset($_GET['ring']) ? $ring : null,
            $requestedMatchNumber !== '' ? $requestedMatchNumber : null,
            isset($_GET['round']) ? $requestedRound : null);
        if ($request === null) {
            $requestLinkError = 'The requested review was not found.';
        } else {
            $requestedReviewId = $request['public_id'];
            $ring = (int) $request['ring_number'];
            if ($request['match_number'] !== null) {
                $requestedMatchNumber = $request['match_number'];
                $requestedRound = (int) $request['round_number'];
            }
        }
    } catch (Throwable $error) {
        error_log('FreePlay review link: ' . $error->getMessage());
        $requestLinkError = $error instanceof InvalidArgumentException ? $error->getMessage() : 'The requested review could not be loaded.';
    }
}

$timelineWindow = null;
$timelineWindowError = null;
require_once __DIR__ . '/includes/timeline-window.php';
try {
    $restRequested = isset($_GET['match']) && is_string($_GET['match']) && trim($_GET['match']) !== '' && array_key_exists('rest', $_GET);
    if ($restRequested) require_once __DIR__ . '/includes/api-common.php';
    $timelineWindow = ivr_timeline_window($_GET, $restRequested ? ivr_db() : null, microtime(true), isset($_GET['ring']) ? $ring : null);
    if ($timelineWindow !== null && $timelineWindow['rest'] !== null) {
        $requestedRound = $timelineWindow['round'];
        $ring = $timelineWindow['ring'];
    }
} catch (Throwable $error) {
    error_log('FreePlay timeline window: ' . $error->getMessage());
    $timelineWindowError = $error instanceof InvalidArgumentException ? $error->getMessage() : 'The requested rest interval could not be loaded.';
}

if ($requestedMatchNumber !== '') {
    require_once __DIR__ . '/includes/api-common.php';
    try {
        $statement = ivr_db()->prepare(<<<'SQL'
            SELECT m.id, r.ring_number
            FROM ivr_matches m
            JOIN ivr_rings r ON r.id = m.ring_id
            WHERE m.match_number = :match_number AND m.round_number = :round_number
            ORDER BY CASE WHEN r.ring_number = :ring_number THEN 0 ELSE 1 END,
                     m.updated_at DESC, m.id DESC
            SQL);
        $statement->execute(['match_number' => $requestedMatchNumber, 'ring_number' => $ring, 'round_number' => $requestedRound]);
        $matches = $statement->fetchAll();
        if ($matches === []) {
            $matchRequestError = [
                'title' => 'Match not found',
                'message' => "Match {$requestedMatchNumber} was not found in the database.",
            ];
        } else {
            $ringMatch = array_values(array_filter($matches, static fn (array $match): bool => (int) $match['ring_number'] === $ring));
            if ($ringMatch === []) {
                $actualRing = (int) $matches[0]['ring_number'];
                $matchRequestError = [
                    'title' => 'Match is assigned to another ring',
                    'message' => "Match {$requestedMatchNumber} is assigned to Ring {$actualRing}, not Ring {$ring}.",
                ];
            }
        }
    } catch (Throwable $error) {
        $matchRequestError = [
            'title' => 'Match lookup unavailable',
            'message' => 'The match database could not be queried. Please check the server log and try again.',
        ];
    }
}
require __DIR__ . '/includes/header.php';
?>
<?php if ($simulationSelection['active']): ?>
<section id="simulationDiagnostics" class="container-fluid py-2" aria-live="polite">
  <div class="alert alert-warning mb-0" role="alert"><strong>Simulated cameras — preparation only.</strong> Playback and training writes are disabled pending verified footage mapping and database provenance. Real tablet connections are rejected. <?= htmlspecialchars($simulationSelection['error'] ?? '', ENT_QUOTES, 'UTF-8') ?></div>
</section>
<?php endif; ?>
<main id="ivrMain" class="ivr-shell" tabindex="-1">
  <section id="statusStrip" class="status-strip" aria-live="polite"></section>
  <?php require __DIR__ . '/views/mcv.php'; ?>
  <?php require __DIR__ . '/views/scv.php'; ?>
  <?php require __DIR__ . '/views/timeline.php'; ?>
  <?php require __DIR__ . '/views/playback-controls.php'; ?>
</main>
<?php require __DIR__ . '/includes/modals.php'; ?>
<?php require __DIR__ . '/includes/footer.php'; ?>
