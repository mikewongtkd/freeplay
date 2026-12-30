<?php
declare(strict_types=1);
require __DIR__ . '/../includes/api-common.php';
require_once dirname(__DIR__, 2) . '/admin/data/common.php';
require_once __DIR__ . '/../includes/pssel-feed.php';

if ($_SERVER['REQUEST_METHOD'] !== 'GET') ivr_json(['ok'=>false,'error'=>['message'=>'Only GET is supported.']],405);
// Default bootstrap stays manual, and does not fetch simulated or real PSS events.
if (($_GET['enabled'] ?? '') !== '1') ivr_json(['ok'=>true,'data'=>['events'=>[], 'registered'=>false]]);
$cursor = (string)($_GET['cursor'] ?? '0');
if (!preg_match('/^\d{1,18}$/D', $cursor)) ivr_json(['ok'=>false,'error'=>['message'=>'Invalid PSSEL history cursor.']],400);
try {
    $conf = management_config();
    $ring = ivr_ring();
    $registered = false;
    foreach (($conf['pssel']['bindings'] ?? []) as $binding) {
        if (($binding['current'] ?? true) && (int)($binding['ring'] ?? 0)===$ring) { $registered=true; break; }
    }
    $enabled = (bool)($conf['pssel']['enabled'] ?? false);
    $path = $conf['db'];
    if (!is_file($path)) throw new RuntimeException('PSSEL database is unavailable.');
    $db = new PDO('sqlite:'.$path, null, null, [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA query_only=ON');
    $db->exec('PRAGMA busy_timeout=100');
    $feed = ivr_pssel_feed($db, $ring, (int)$cursor);
    ivr_json(['ok'=>true,'data'=>array_merge($feed,['registered'=>$registered,'serverEnabled'=>$enabled])]);
} catch (Throwable $error) {
    error_log('IVR PSSEL feed: '.$error->getMessage());
    ivr_json(['ok'=>false,'error'=>['message'=>'PSS event data is unavailable. Please call an IVR technician.']],503);
}
