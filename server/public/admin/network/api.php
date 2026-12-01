<?php
declare(strict_types=1);
require_once __DIR__ . '/common.php';
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); http_response_code(405); echo json_encode(['ok'=>false,'error'=>'Use POST to update latency times.']); exit; }
// A custom header prevents cross-origin form submissions from starting probes.
if (($_SERVER['HTTP_X_FREEPLAY_NETWORK'] ?? '') !== '1') { http_response_code(403); echo json_encode(['ok'=>false,'error'=>'Open Network Management to update latency times.']); exit; }
try {
    $config = management_config();
    $inventory = fp_network_inventory($config);
    $devices = fp_network_measure($inventory['devices']);
    $checked = (new DateTimeImmutable('now', new DateTimeZone($config['timezone'])))->format('Y-m-d H:i:s T');
    echo json_encode(['ok'=>true,'devices'=>$devices,'checkedAt'=>$checked,'warning'=>$inventory['warning']], JSON_THROW_ON_ERROR);
} catch (Throwable $error) {
    error_log('FreePlay network probe: ' . $error->getMessage()); http_response_code(500);
    echo json_encode(['ok'=>false,'error'=>'Network latency could not be checked. Check the configuration and server log.']);
}
