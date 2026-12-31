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

function fp_pssel_status(?array $config): array
{
    if ($config === null) return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'FreePlay configuration is unavailable; PSSEL status cannot be checked.'];
    $pssel = $config['pssel'] ?? [];
    if (!is_array($pssel)) return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'PSSEL configuration is invalid.'];
    if (!($pssel['enabled'] ?? false)) return ['label' => 'Disabled', 'color' => 'secondary', 'message' => 'PSSEL is disabled in config.json.'];
    $host = getenv('FREEPLAY_PSSEL_HOST') ?: ($pssel['healthHost'] ?? '127.0.0.1');
    if (in_array($host, ['0.0.0.0', '::', '[::]'], true)) {
        $host = parse_url(getenv('FREEPLAY_NODE_URL') ?: 'http://127.0.0.1', PHP_URL_HOST) ?: '127.0.0.1';
    }
    $port = filter_var($pssel['healthPort'] ?? 6001, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 65535]]);
    if (!is_string($host) || !preg_match('/^(?:[a-zA-Z0-9_.-]+|\[[a-fA-F0-9:]+\]|[a-fA-F0-9:]+)$/D', $host) || $port === false) {
        return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'PSSEL health address or port is invalid.'];
    }
    if (str_contains($host, ':') && !str_starts_with($host, '[')) $host = '[' . $host . ']';
    $context = stream_context_create(['http' => ['timeout' => 1, 'ignore_errors' => true, 'follow_location' => 0]]);
    $raw = @file_get_contents('http://' . $host . ':' . $port . '/health', false, $context, 0, 16384);
    if ($raw === false) return ['label' => 'Unavailable', 'color' => 'secondary', 'message' => 'No PSSEL health response. The receiver may be stopped or unreachable.'];
    $health = json_decode($raw, true);
    if (!is_array($health) || ($health['service'] ?? '') !== 'pssel' || !is_bool($health['ok'] ?? null)) {
        return ['label' => 'Unknown', 'color' => 'warning', 'message' => 'The health endpoint did not return a valid PSSEL response.'];
    }
    if ($health['ok']) return ['label' => 'Running', 'color' => 'success', 'message' => 'The PSSEL receiver is responding and reports healthy.'];
    $messages = ['shutting_down' => 'Receiver is shutting down.', 'listener_unavailable' => 'A receiver listener is unavailable.',
        'outbox_closed' => 'The delivery outbox is closed.', 'delivery_retrying' => 'Delivery to ingestion is retrying.',
        'records_quarantined' => 'Records were quarantined and need inspection.', 'outbox_full' => 'The delivery outbox is full.'];
    $details = [];
    foreach (is_array($health['reasons'] ?? null) ? $health['reasons'] : [] as $reason) {
        if (is_string($reason) && isset($messages[$reason])) $details[] = $messages[$reason];
    }
    return ['label' => 'Running — degraded', 'color' => 'warning', 'message' => $details ? implode(' ', $details) : 'The PSSEL receiver reports a health problem.'];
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
    $pssel = fp_pssel_status($config);
    $worker = $config === null
        ? ['label' => 'Unknown', 'color' => 'warning', 'message' => 'FreePlay configuration is unavailable; worker status cannot be checked.']
        : fp_worker_status($config['managementDb']);
    $timezone = new DateTimeZone($config['timezone'] ?? 'UTC');
    $checked = (new DateTimeImmutable('now', $timezone))->format('Y-m-d H:i:s T');
    ?>
    <section class="card shadow-sm mt-3" aria-labelledby="services-heading">
      <div class="card-body">
        <h2 id="services-heading" class="h5">Services Dashboard</h2>
        <div class="table-responsive">
          <table class="table table-striped align-middle mb-0" aria-labelledby="services-heading">
            <thead><tr><th scope="col">Service</th><th scope="col">Status</th><th scope="col">Message</th></tr></thead>
            <tbody>
          <?php foreach (['Video Manager' => $server, 'PSSEL' => $pssel, 'Data Management' => $worker] as $name => $status): ?>
              <tr>
                <th scope="row"><?= management_escape($name) ?></th>
                <td><span class="badge text-bg-<?= $status['color'] ?>"><?= management_escape($status['label']) ?></span></td>
                <td class="small text-secondary"><?= management_escape($status['message']) ?></td>
              </tr>
          <?php endforeach; ?>
            </tbody>
          </table>
        </div>
        <p class="small text-secondary mt-3 mb-0">Checked <?= management_escape($checked) ?>. Refresh the page to check again.</p>
      </div>
    </section>
    <?php
}
