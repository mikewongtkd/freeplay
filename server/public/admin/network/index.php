<?php
declare(strict_types=1);
require_once __DIR__ . '/common.php';
require_once dirname(__DIR__, 2) . '/includes/admin-navigation.php';
header('Cache-Control: no-store');
$devices = []; $error = null; $warning = null;
try { $config = management_config(); ['devices'=>$devices,'warning'=>$warning] = fp_network_inventory($config); }
catch (Throwable $exception) { error_log('FreePlay network: ' . $exception->getMessage()); $error = 'Network configuration could not be loaded. Check config.json and the server log.'; }
?>
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Network Management · FreePlay</title><link rel="stylesheet" href="/vendor/bootstrap/5.3.3/css/bootstrap.min.css"></head>
<body class="bg-body-tertiary">
<?php fp_admin_navigation('network'); ?>
<main class="container py-4">
  <h1 class="h3">Network Management</h1>
  <p>Monitor the ingestion server, data management worker, PSSEL server, and device connectivity. Changes to config.json require a service restart.</p>
  <?php fp_service_status_panel(); ?>
  <section class="card shadow-sm mt-3" aria-labelledby="devices-heading"><div class="card-body">
    <h2 id="devices-heading" class="h5">Devices</h2>
    <?php if ($error !== null): ?><div class="alert alert-danger" role="alert"><?= management_escape($error) ?></div><?php endif; ?>
    <?php if ($warning !== null): ?><div class="alert alert-warning" role="alert"><?= management_escape($warning) ?></div><?php endif; ?>
    <p class="small text-secondary">Latency is the round-trip ping time from the server. Camera addresses come from their latest ingestion connections. Laptops are detected when they open the review app. Optional address overrides use <code>fpConf.networkDevices</code> in config.json.</p>
    <button id="update-latencies" type="button" class="btn btn-primary mb-3" <?= !$devices || $error !== null ? 'disabled' : '' ?>>Update latency times</button>
    <p id="latency-status" class="small text-secondary" role="status" aria-live="polite">Not measured yet. Devices without an address are shown as Not configured.</p>
    <div class="table-responsive"><table class="table table-striped align-middle mb-0">
      <thead><tr><th scope="col">Ring number</th><th scope="col">Device</th><th scope="col">Latency (ms)</th></tr></thead>
      <tbody id="device-rows">
      <?php foreach ($devices as $device): ?>
        <tr data-ring="<?= $device['ring'] ?>" data-device="<?= management_escape($device['device']) ?>"><td><?= $device['ring'] ?></td><td><?= management_escape(ucfirst($device['device'])) ?><?php if ($device['address'] !== null): ?><div class="small text-secondary"><?= management_escape($device['address']) ?></div><?php endif; ?></td><td data-latency><?= $device['address'] === null ? 'Not configured' : 'Not measured' ?></td></tr>
      <?php endforeach; ?>
      <?php if (!$devices): ?><tr><td colspan="3" class="text-secondary">No rings found. Connect cameras or configure networkDevices to list devices.</td></tr><?php endif; ?>
      </tbody>
    </table></div>
  </div></section>
</main>
<script src="/vendor/bootstrap/5.3.3/js/bootstrap.bundle.min.js"></script>
<script src="/admin/network/network.js" defer></script>
</body></html>
