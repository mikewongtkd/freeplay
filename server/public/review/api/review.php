<?php
declare(strict_types=1);
require __DIR__ . '/../includes/api-common.php';
require_once __DIR__ . '/../includes/review-store.php';
require_once __DIR__ . '/../includes/review-times.php';
set_exception_handler(function (Throwable $error): void {
    global $store;
    if (isset($store)) $store->rollback();
    if (!$error instanceof InvalidArgumentException) error_log((string) $error);
    ivr_json(['ok' => false, 'error' => ['code' => 'review_storage_failed', 'message' => $error instanceof InvalidArgumentException ? $error->getMessage() : 'The review database could not complete this request.']], $error instanceof InvalidArgumentException ? 409 : 500);
});
if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'POST'], true)) ivr_json(['ok' => false, 'error' => ['code' => 'method_not_allowed', 'message' => 'Only GET and POST are supported.']], 405);
$store = new IvrReviewStore(ivr_db(), $_SERVER['REQUEST_METHOD'] === 'POST');

function &ivr_find_review(array &$reviews, string $id): array
{
    foreach ($reviews as &$review) {
        if (($review['id'] ?? '') === $id) return $review;
    }
    ivr_json(['ok' => false, 'error' => ['code' => 'review_not_found', 'message' => 'Selected review was not found.']], 404);
}

function ivr_review_response(array $reviews, ?array $review = null, ?array $serverTime = null): void
{
    global $ring, $store, $orphans, $action;
    $timezone = ivr_report_timezone()->getName();
    $store->save($reviews, $orphans, $action ?? "read");
    $data = ['reviews' => array_values($reviews), 'workflow' => ivr_review_workflow($reviews),
        'orphanAurs' => array_values($orphans), 'timezone' => $timezone];
    if ($review !== null) $data['review'] = $review;
    if ($serverTime !== null) $data['serverTime'] = $serverTime;
    ivr_json(['ok' => true, 'data' => $data]);
}

function ivr_reposition_notes(array &$review): void
{
    $history = $review['annotation']['repositionedFrom'] ?? [];
    if (!$history) return;
    require_once __DIR__ . '/../includes/report-time.php';
    $times = array_map(static function ($time): string {
        $date = DateTimeImmutable::createFromFormat('U.u', sprintf('%.6F', $time));
        return $date->setTimezone(ivr_report_timezone())->format('Y-m-d H:i:s.v T');
    }, $history);
    $notes = rtrim(preg_replace('/^Repositioned from:.*(?:\R|$)/m', '', (string) ($review['annotation']['notes'] ?? '')));
    $review['annotation']['notes'] = $notes . ($notes === '' ? '' : "\n") . 'Repositioned from: ' . implode(', ', $times);
}

function ivr_has_status(array $reviews, array $statuses): bool
{
    foreach ($reviews as $review) if (in_array($review['status'] ?? '', $statuses, true)) return true;
    return false;
}

function ivr_activate_review(array &$review, array $now): void
{
    $review['status'] = 'active';
    $review['rst'] = $now['epochSeconds'];
    $review['rstEpochUs'] = $now['epochUs'];
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $ring = ivr_ring();
    $requestedId = isset($_GET['request']) && is_string($_GET['request']) ? $_GET['request'] : null;
    $reviews = $store->load($ring, $requestedId);
    $orphans = $store->orphans($ring);
    ivr_review_response($reviews);
}

$body = ivr_body();
$action = (string) ($body['action'] ?? '');
$ring = max(1, min(14, (int) ($body['ring'] ?? 1)));
$reviews = $store->load($ring);
$orphans = $store->orphans($ring);

if ($action === 'reset') {
    ivr_json(['ok' => false, 'error' => ['code' => 'reset_disabled', 'message' => 'Persistent review records cannot be reset through the review API.']], 409);
}

if ($action === 'mark-orphan-aur') {
    $number = trim((string) ($body['matchNumber'] ?? ''));
    $round = filter_var($body['round'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $time = filter_var($body['time'] ?? null, FILTER_VALIDATE_FLOAT);
    if ($number === '' || $round === false || $time === false || !is_finite($time) || $time <= 0) {
        ivr_json(['ok' => false, 'error' => ['code' => 'invalid_orphan_aur', 'message' => 'Match, round and a valid AUR time are required.']], 400);
    }
    $key = json_encode([$number, $round], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    $existing = $orphans[$key] ?? null;
    if ($existing !== null && (empty($body['replace']) || ($body['expectedVersion'] ?? null) !== $existing['version'])) {
        ivr_json(['ok' => false, 'error' => ['code' => 'orphan_aur_exists', 'message' => 'An orphaned AUR already exists. Refresh and confirm moving the existing AUR.']], 409);
    }
    $now = ivr_now();
    $history = $existing['aurHistory'] ?? [];
    if ($existing !== null) $history[] = ['aur' => $existing['aur'], 'replacedAt' => $now['epochSeconds'], 'replacedAtEpochUs' => $now['epochUs']];
    $orphans[$key] = ['ring' => $ring, 'matchNumber' => $number, 'round' => $round, 'aur' => $time,
        'aurHistory' => $history, 'version' => ($existing['version'] ?? 0) + 1, 'updatedAt' => $now['iso']];
    ivr_review_response($reviews, null, $now);
}

if ($action === 'create-request') {
    $startImmediately = !empty($body['startImmediately']);
    if ($startImmediately && ivr_has_status($reviews, ['active'])) {
        ivr_json(['ok' => false, 'error' => ['code' => 'active_review_locked', 'message' => 'Finish or delete the active review before starting another.']], 409);
    }
    $side = in_array($body['side'] ?? '', ['chung', 'hong'], true) ? $body['side'] : 'chung';
    $origin = in_array($body['origin'] ?? '', ['coach', 'referee'], true) ? $body['origin'] : 'coach';
    $issueType = ($body['issueType'] ?? '') === 'technical' ? 'technical' : 'standard';
    $reason = trim((string) ($body['reason'] ?? '')) ?: 'Reason pending';
    $now = ivr_now();
    $isCoach = $origin === 'coach';
    $requestedTimestamp = isset($body['timestamp']) && is_numeric($body['timestamp']) ? (float) $body['timestamp'] : $now['epochSeconds'];
    if (!is_finite($requestedTimestamp) || $requestedTimestamp <= 0) {
        ivr_json(['ok' => false, 'error' => ['code' => 'invalid_timestamp', 'message' => 'Review request timestamp is invalid.']], 400);
    }
    $requestedEpochUs = sprintf('%.0f', $requestedTimestamp * 1000000);
    $sequence = $store->nextSequence();
    $id = 'R' . str_pad((string) $sequence, 3, '0', STR_PAD_LEFT) . '-' . substr($now['epochUs'], -6);
    $hasOpenRequest = ivr_has_status($reviews, ['selected', 'active']);
    $issues = array_values(array_slice(array_filter((array) ($body['issues'] ?? []), 'is_string'), 0, 2));
    $review = [
        'id' => $id, 'ring' => $ring, 'side' => $side, 'origin' => $origin, 'issueType' => $issueType, 'reason' => $reason,
        'matchNumber' => trim((string) ($body['matchNumber'] ?? '')), 'round' => max(1, (int) ($body['round'] ?? 1)),
        'isCoachRequest' => $isCoach, 'rm' => $requestedTimestamp, 'rmEpochUs' => $requestedEpochUs,
        'aur' => null, 'aurHistory' => [], 'rst' => null, 'decisionAt' => null, 'result' => null,
        'status' => ($hasOpenRequest || !empty($body['preserveSelection'])) ? 'pending' : 'selected', 'issues' => $issues ?: [$reason],
        'linkedReviewId' => $body['linkedReviewId'] ?? null, 'annotation' => [],
    ];
    if ($startImmediately) {
        foreach ($reviews as &$item) if (($item['status'] ?? '') === 'selected') $item['status'] = 'pending';
        unset($item);
        ivr_activate_review($review, $now);
    }
    $orphanKey = json_encode([$review['matchNumber'], $review['round']], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    $orphan = $orphans[$orphanKey] ?? null;
    if ($orphan !== null) {
        $review['aur'] = $orphan['aur'];
        $review['aurHistory'] = $orphan['aurHistory'];
        unset($orphans[$orphanKey]);
    }
    $reviews[] = $review;
    ivr_review_response($reviews, $review, $now);
}

if ($action === 'delete-request') {
    $id = (string) ($body['reviewId'] ?? '');
    if (!$store->deleteRequest($id)) ivr_json(['ok'=>false,'error'=>['code'=>'review_not_found','message'=>'The review request to delete was not found.']], 404);
    // Reload to reflect cascades and linked-review references cleared by SQLite.
    $reviews = $store->load($ring);
    ivr_review_response($reviews);
}

if ($action === 'deselect') {
    if (ivr_has_status($reviews, ['active'])) ivr_json(['ok' => false, 'error' => ['code' => 'active_review_locked', 'message' => 'Complete the active review before deselecting it.']], 409);
    foreach ($reviews as &$item) if (($item['status'] ?? '') === 'selected') $item['status'] = 'pending';
    unset($item);
    ivr_review_response($reviews);
}

$id = (string) ($body['reviewId'] ?? '');
$review =& ivr_find_review($reviews, $id);
$now = ivr_now();

switch ($action) {
    case 'select':
        if (ivr_has_status($reviews, ['active'])) {
            ivr_json(['ok' => false, 'error' => ['code' => 'active_review_locked', 'message' => 'Complete the active review before selecting another request.']], 409);
        }
        if (!in_array($review['status'], ['pending', 'selected'], true)) {
            ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'Only a pending request can be selected.']], 409);
        }
        foreach ($reviews as &$item) if (($item['status'] ?? '') === 'selected') $item['status'] = 'pending';
        unset($item);
        if (!empty($body['startImmediately'])) {
            ivr_activate_review($review, $now);
        } else {
            $review['status'] = 'selected';
        }
        break;
    case 'start':
        if ($review['status'] !== 'selected') ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'Select this request before starting formal review.']], 409);
        if (ivr_has_status($reviews, ['active'])) ivr_json(['ok' => false, 'error' => ['code' => 'active_review_locked', 'message' => 'Another review is already active for this ring.']], 409);
        ivr_activate_review($review, $now);
        break;
    case 'move-request':
        $time = filter_var($body['time'] ?? null, FILTER_VALIDATE_FLOAT);
        if ($time === false || !is_finite($time) || $time <= 0) ivr_json(['ok'=>false,'error'=>['code'=>'invalid_timestamp','message'=>'A valid review marker time is required.']], 400);
        if (!isset($body['expectedTime']) || !is_numeric($body['expectedTime']) || abs((float) $body['expectedTime'] - $review['rm']) > 0.000001) ivr_json(['ok'=>false,'error'=>['code'=>'marker_changed','message'=>'This marker has changed. Refresh before moving it again.']], 409);
        if (abs($time - $review['rm']) < 0.000001) break;
        $review['annotation']['repositionedFrom'] ??= [];
        array_unshift($review['annotation']['repositionedFrom'], $review['rm']);
        $review['annotation']['updatedAt'] = $now['iso'];
        $review['rm'] = $time;
        $review['rmEpochUs'] = sprintf('%.0f', $time * 1000000);
        ivr_reposition_notes($review);
        break;
    case 'mark-aur':
        if (!in_array($review['status'], ['active', 'completed'], true)) ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'Start review before marking AUR.']], 409);
        if (($review['aur'] ?? null) !== null) {
            $review['aurHistory'] ??= [];
            $review['aurHistory'][] = ['aur' => $review['aur'], 'replacedAt' => $now['epochSeconds'], 'replacedAtEpochUs' => $now['epochUs']];
        }
        $time = filter_var($body['time'] ?? $now['epochSeconds'], FILTER_VALIDATE_FLOAT);
        if ($time === false || !is_finite($time) || $time <= 0) ivr_json(['ok' => false, 'error' => ['code' => 'invalid_timestamp', 'message' => 'A valid AUR time is required.']], 400);
        $review['aur'] = $time;
        break;
    case 'resolve-without-review':
        if (!in_array($review['status'], ['pending', 'selected'], true)) ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'This disposition is available only before Start Review.']], 409);
        $review['result'] = 'resolved_without_review'; $review['decisionAt'] = $now['epochSeconds']; $review['status'] = 'resolved_without_review';
        break;
    case 'set-result':
        $result = (string) ($body['result'] ?? '');
        if ($review['status'] !== 'active' || !in_array($result, ['accepted', 'rejected', 'ivr_issue'], true)) ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'A valid formal result requires an active review.']], 409);
        if (array_key_exists('details', $body)) {
            $details = $body['details'];
            if (!is_array($details)
                || !in_array($details['origin'] ?? null, ['coach', 'referee'], true)
                || !in_array($details['issueType'] ?? null, ['standard', 'technical'], true)
                || !is_string($details['reason'] ?? null)
                || trim($details['reason']) === '') {
                ivr_json(['ok' => false, 'error' => ['code' => 'invalid_details', 'message' => 'Choose an origin, issue type, and review reason.']], 400);
            }
            $review['origin'] = $details['origin'];
            $review['isCoachRequest'] = $details['origin'] === 'coach';
            $review['issueType'] = $details['issueType'];
            $review['reason'] = trim($details['reason']);
            $review['issues'][0] = $review['reason'];
        }
        $review['result'] = $result; $review['decisionAt'] = $now['epochSeconds']; $review['status'] = 'completed';
        $review['reviewDurationSeconds'] = max(0, $review['decisionAt'] - (float) $review['rst']);
        break;
    case 'annotate':
        if (!in_array($review['status'], ['completed', 'resolved_without_review'], true)) ivr_json(['ok' => false, 'error' => ['code' => 'invalid_state', 'message' => 'Finalize or resolve the request before post-review annotation.']], 409);
        $annotation = (array) ($body['annotation'] ?? []);
        if (array_key_exists('issues', $annotation)) {
            $issues = $annotation['issues'];
            if (!is_array($issues) || !array_is_list($issues) || count($issues) > 2
                || count(array_filter($issues, static fn($issue): bool => is_string($issue) && trim($issue) !== '')) !== count($issues)) {
                ivr_json(['ok'=>false,'error'=>['code'=>'invalid_issues','message'=>'Choose up to two valid issues, or None.']], 400);
            }
            $review['issues'] = array_map('trim', $issues);
        }
        // Issues are authoritative in ivr_review_requests.issues_json, not annotation metadata.
        unset($annotation['issues']);
        foreach ([1,2] as $number) unset($annotation['issue'.$number], $annotation['issue'.$number.'Other'], $annotation['issue'.$number.'GamJeom']);

        try {
            $requestTime = array_key_exists('requestTime', $annotation) ? ivr_annotation_time($annotation['requestTime'], (float) $review['rm']) : $review['rm'];
            $actionTime = array_key_exists('actionTime', $annotation)
                ? ($annotation['actionTime'] === '' ? null : ivr_annotation_time($annotation['actionTime'], (float) ($review['aur'] ?? $review['rm'])))
                : $review['aur'];
        } catch (InvalidArgumentException $error) {
            ivr_json(['ok'=>false,'error'=>['code'=>'invalid_marker_time','message'=>$error->getMessage()]], 400);
        }
        if (abs($requestTime - $review['rm']) > 0.000001) {
            $review['annotation']['repositionedFrom'] ??= [];
            array_unshift($review['annotation']['repositionedFrom'], $review['rm']);
            $review['rm'] = $requestTime;
            $review['rmEpochUs'] = sprintf('%.0f', $requestTime * 1000000);
        }
        if ($actionTime !== $review['aur']) {
            if ($review['aur'] !== null) $review['aurHistory'][] = ['aur'=>$review['aur'],'replacedAt'=>$now['epochSeconds'],'replacedAtEpochUs'=>$now['epochUs']];
            $review['aur'] = $actionTime;
        }
        unset($annotation['repositionedFrom']); // Marker history belongs to the server.
        $review['annotation'] = array_merge($review['annotation'], $annotation, ['updatedAt' => $now['iso']]);
        ivr_reposition_notes($review);
        break;
    default:
        ivr_json(['ok' => false, 'error' => ['code' => 'invalid_action', 'message' => 'Unsupported review action.']], 400);
}

ivr_review_response($reviews, $review, $now);
