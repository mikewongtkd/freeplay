<?php
declare(strict_types=1);
require_once __DIR__ . '/common.php';
header('Content-Type: application/json; charset=utf-8'); header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); http_response_code(405); echo json_encode(['ok'=>false,'error'=>'Use POST to register the review laptop.']); exit; }
if (($_SERVER['HTTP_X_FREEPLAY_NETWORK'] ?? '') !== '1') { http_response_code(403); echo json_encode(['ok'=>false,'error'=>'Registration must come from the review app.']); exit; }
$body = json_decode(file_get_contents('php://input'), true);
$ring = is_array($body) ? filter_var($body['ring'] ?? null, FILTER_VALIDATE_INT, ['options'=>['min_range'=>1,'max_range'=>14]]) : false;
$address = fp_network_address($_SERVER['REMOTE_ADDR'] ?? null);
if ($ring === false || $address === null) { http_response_code(400); echo json_encode(['ok'=>false,'error'=>'A valid ring and browser address are required.']); exit; }
try {
    fp_network_register_laptop(management_config(), $ring, $address);
    echo json_encode(['ok'=>true]);
} catch (Throwable $error) {
    error_log('FreePlay laptop registration: ' . $error->getMessage()); http_response_code(500);
    echo json_encode(['ok'=>false,'error'=>'The review laptop could not be registered.']);
}
