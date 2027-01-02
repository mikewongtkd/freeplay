<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/includes/mock-data.php';
require_once __DIR__ . '/match-schema.php';
require_once __DIR__ . '/simulation.php';

function ivr_db(): PDO
{
    if (ivr_simulation_selection()['active']) throw new RuntimeException('Simulated-camera training storage is not ready; database access is blocked to protect real records.');
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $path = getenv('FREEPLAY_DB') ?: '/data/freeplay.sqlite';
    $pdo = new PDO('sqlite:' . $path);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA foreign_keys=ON');
    $pdo->exec('PRAGMA busy_timeout=5000');
    $hasIvrSchema = $pdo->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ivr_tournaments'")->fetchColumn();
    if (!$hasIvrSchema) {
        $schemaPath = getenv('FREEPLAY_SCHEMA') ?: '/deploy/db/schema.sql';
        $schema = @file_get_contents($schemaPath);
        if ($schema === false) throw new RuntimeException("IVR database schema not found at {$schemaPath}.");
        $pdo->exec($schema);
    }
    if (!ivr_has_match_round_schema($pdo)) throw new RuntimeException('Match schema requires offline migration: deploy/db/migrate/match-round.php; see docs/match-identifiers.md.');
    $matchColumns = array_column($pdo->query('PRAGMA table_info(ivr_matches)')->fetchAll(), 'name');
    if (!in_array('referee', $matchColumns, true)) $pdo->exec('ALTER TABLE ivr_matches ADD COLUMN referee TEXT');
    if (!in_array('review_jury', $matchColumns, true)) $pdo->exec('ALTER TABLE ivr_matches ADD COLUMN review_jury TEXT');
    require_once __DIR__ . "/review-schema.php";
    ivr_review_schema($pdo);
    return $pdo;
}

function ivr_json(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}

function ivr_body(): array
{
    $raw = file_get_contents('php://input');
    $body = json_decode($raw ?: '{}', true);
    if (!is_array($body)) {
        ivr_json(['ok' => false, 'error' => ['code' => 'invalid_json', 'message' => 'Request body must be JSON.']], 400);
    }
    return $body;
}

function ivr_ring(): int
{
    $ring = filter_input(INPUT_GET, 'ring', FILTER_VALIDATE_INT) ?: 1;
    return max(1, min(14, $ring));
}

function ivr_review_workflow(array $reviews): array
{
    $selected = null;
    $active = null;
    foreach ($reviews as $review) {
        if (($review['status'] ?? '') === 'selected') $selected = $review['id'];
        if (($review['status'] ?? '') === 'active') $active = $review['id'];
    }
    return ['selectedReviewId' => $selected, 'activeReviewId' => $active];
}

function ivr_now(): array
{
    $epoch = microtime(true);
    return ['epochSeconds' => $epoch, 'epochUs' => sprintf('%.0f', $epoch * 1000000), 'iso' => gmdate('c')];
}

// The initial simulation foundation intentionally permits no training writes,
// including schema initialization on GET, until provenance/isolation is complete.
if (str_starts_with($_SERVER['SCRIPT_NAME'] ?? '', '/review/api/') && ivr_simulation_selection()['active']) {
    ivr_json(['ok' => false, 'error' => ['code' => 'simulation_not_ready', 'message' => 'Simulated-camera playback and training storage are not ready. Real match and review records have not been changed.']], 503);
}
