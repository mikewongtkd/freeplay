<?php
declare(strict_types=1);
require_once dirname(__DIR__) . '/admin/data/common.php';

function fp_ingestion_status(?array $config): array
{
    $base = rtrim(getenv('FREEPLAY_NODE_URL') ?: 'http://127.0.0.1:' . ($config['port'] ?? 9000), '/');
    $url = str_ends_with($base, '/health') ? $base : $base . '/health';
    $context = stream_context_create(['http' => ['timeout' => 1, 'ignore_errors' => true, 'follow_location' => 0]]);
    $raw = @file_get_contents($url, false, $context);
    if ($raw === false) return ['label' => 'Unavailable', 'color' => 'secondary', 'message' => 'No health response. The server may be stopped or unreachable.'];
    $health = json_decode($raw, true);
    if (!is_array($health) || ($health['service'] ?? '') !== 'freeplay' || !array_key_exists('ok', $health)) {
        return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'The health endpoint did not return a valid FreePlay response.'];
    }
    return $health['ok'] === true
        ? ['label' => 'Running', 'color' => 'success', 'message' => 'The ingestion server is responding and reports healthy.']
        : ['label' => 'Running — degraded', 'color' => 'warning', 'message' => 'The ingestion server is responding but reports a health problem.'];
}

function fp_worker_status(string $file, ?int $now = null): array
{
    if (!is_file($file)) return ['label' => 'Not running', 'color' => 'secondary', 'message' => 'No administrative database or worker heartbeat is available.'];
    try {
        $openFlags = class_exists(\Pdo\Sqlite::class) ? \Pdo\Sqlite::ATTR_OPEN_FLAGS : constant('PDO::SQLITE_ATTR_OPEN_FLAGS');
        $readOnly = class_exists(\Pdo\Sqlite::class) ? \Pdo\Sqlite::OPEN_READONLY : constant('PDO::SQLITE_OPEN_READONLY');
        $db = new PDO('sqlite:' . $file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, $openFlags => $readOnly]);
        $db->exec('PRAGMA busy_timeout=1000; PRAGMA query_only=ON');
        $worker = $db->query('SELECT heartbeat FROM worker_lock WHERE singleton=1')->fetch();
        if (!$worker) return ['label' => 'Not running', 'color' => 'secondary', 'message' => 'No management worker is registered.'];
        $heartbeat = strtotime((string) $worker['heartbeat']);
        $age = $heartbeat === false ? null : ($now ?? time()) - $heartbeat;
        if ($age !== null && $age >= -5 && $age <= 15) {
            return ['label' => 'Running', 'color' => 'success', 'message' => 'A recent management worker heartbeat was received.'];
        }
        $active = $db->query("SELECT COUNT(*) FROM operations WHERE state='running'")->fetchColumn();
        return ['label' => 'Status uncertain', 'color' => 'warning', 'message' => $active
            ? 'Heartbeat is stale. An inspection may still be busy; refresh again after it finishes.'
            : 'No recent heartbeat. The worker may have stopped without releasing its lock.'];
    } catch (Throwable $error) {
        return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'Worker status could not be read from administrative storage.'];
    }
}

function fp_service_status_panel(): void
{
    try { $config = management_config(); }
    catch (Throwable $error) { $config = null; }
    $server = fp_ingestion_status($config);
    $worker = $config === null
        ? ['label' => 'Unknown', 'color' => 'warning', 'message' => 'FreePlay configuration is unavailable; worker status cannot be checked.']
        : fp_worker_status($config['managementDb']);
    $timezone = new DateTimeZone($config['timezone'] ?? 'UTC');
    $checked = (new DateTimeImmutable('now', $timezone))->format('Y-m-d H:i:s T');
    ?>
    <section class="card shadow-sm mt-3" aria-labelledby="services-heading">
      <div class="card-body">
        <h2 id="services-heading" class="h5">Server and Worker Dashboard</h2>
        <div class="row g-3">
          <?php foreach (['Ingestion server' => $server, 'Data management worker' => $worker] as $name => $status): ?>
          <div class="col-md-6">
            <div class="d-flex align-items-center gap-2 mb-1"><h3 class="h6 mb-0"><?= $name ?></h3><span class="badge text-bg-<?= $status['color'] ?>"><?= management_escape($status['label']) ?></span></div>
            <p class="small text-secondary mb-0"><?= management_escape($status['message']) ?></p>
          </div>
          <?php endforeach; ?>
        </div>
        <p class="small text-secondary mt-3 mb-0">Checked <?= management_escape($checked) ?>. Refresh the page to check again.</p>
      </div>
    </section>
    <?php
}
