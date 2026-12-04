<?php
declare(strict_types=1);
require __DIR__ . '/../includes/api-common.php';
$ring = ivr_ring();

function ivr_saved_match(PDO $db, int $ring, ?string $matchNumber = null, ?int $round = null): ?array
{
    $matchFilter = $matchNumber === null ? '' : ' AND m.match_number = :match_number';
    if ($round !== null) $matchFilter .= ' AND m.round_number = :round';
    $statement = $db->prepare(<<<SQL
        SELECT m.*, r.ring_number,
               chung.display_name AS chung_name, chung.team_name AS chung_team,
               hong.display_name AS hong_name, hong.team_name AS hong_team
        FROM ivr_matches m
        JOIN ivr_rings r ON r.id = m.ring_id
        LEFT JOIN ivr_competitors chung ON chung.id = m.chung_competitor_id
        LEFT JOIN ivr_competitors hong ON hong.id = m.hong_competitor_id
        WHERE r.ring_number = :ring{$matchFilter}
        ORDER BY CASE m.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END,
                 m.updated_at DESC, m.id DESC
        LIMIT 1
        SQL);
    $parameters = ['ring' => $ring];
    if ($matchNumber !== null) $parameters['match_number'] = $matchNumber;
    if ($round !== null) $parameters['round'] = $round;
    $statement->execute($parameters);
    return $statement->fetch() ?: null;
}

function ivr_match_payload(array $row): array
{
    return [
        'id' => (int) $row['id'],
        'number' => $row['match_number'],
        'division' => $row['division'] ?? '',
        'stage' => $row['stage'] ?? '',
        'round' => (int) $row['round_number'],
        'ring' => (int) $row['ring_number'],
        'status' => $row['status'],
        'recordingStart' => $row['recording_start_epoch_us'] === null ? null : (int) $row['recording_start_epoch_us'] / 1000000,
        'recordingEnd' => $row['ended_at_epoch_us'] === null ? null : (int) $row['ended_at_epoch_us'] / 1000000,
        'referee' => $row['referee'] ?? '',
        'reviewJury' => $row['review_jury'] ?? '',
        'chung' => ['name' => $row['chung_name'] ?? '', 'team' => $row['chung_team'] ?? '', 'quota' => (int) $row['chung_quota']],
        'hong' => ['name' => $row['hong_name'] ?? '', 'team' => $row['hong_team'] ?? '', 'quota' => (int) $row['hong_quota']],
    ];
}

function ivr_apply_saved_cameras(PDO $db, int $ring, array $cameras): array
{
    $statement = $db->prepare(<<<'SQL'
        SELECT COALESCE(c.camera, c.camera_no) AS camera_number, c.stream_id,
               rc.display_name, rc.sync_offset_ms
        FROM ivr_ring_cameras rc
        JOIN ivr_rings r ON r.id = rc.ring_id
        JOIN cameras c ON c.id = rc.camera_id
        WHERE r.ring_number = ? AND rc.active = 1
        SQL);
    $statement->execute([$ring]);
    $saved = [];
    foreach ($statement->fetchAll() as $row) $saved[(int) $row['camera_number']] = $row;
    foreach ($cameras as &$camera) {
        $configuration = $saved[(int) $camera['id']] ?? null;
        if ($configuration === null) continue;
        $camera['streamId'] = $configuration['stream_id'];
        $camera['name'] = $configuration['display_name'] ?: $camera['name'];
        $camera['syncOffsetMs'] = (int) $configuration['sync_offset_ms'];
    }
    unset($camera);
    return $cameras;
}

try {
    $db = ivr_db();
} catch (Throwable $error) {
    ivr_json(['ok' => false, 'error' => ['code' => 'database_unavailable', 'message' => 'The match database could not be initialized: ' . $error->getMessage()]], 500);
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $requestedMatchNumber = trim((string) ($_GET['match'] ?? ''));
    $requestedMatchNumber = $requestedMatchNumber === '' ? null : $requestedMatchNumber;
    $roundValue = filter_input(INPUT_GET, 'round', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $requestedRound = $roundValue === false || $roundValue === null ? 1 : $roundValue;
    $model = ivr_mock_match($ring);
    $model['cameras'] = ivr_apply_saved_cameras($db, $ring, $model['cameras']);
    $saved = ivr_saved_match($db, $ring, $requestedMatchNumber, $requestedMatchNumber === null ? null : $requestedRound);
    if ($requestedMatchNumber !== null && $saved === null) {
        ivr_json(['ok' => false, 'error' => ['code' => 'match_not_found', 'message' => "Match {$requestedMatchNumber} was not found for Ring {$ring}."]], 404);
    }
    if ($saved !== null) {
        $model['match'] = ivr_match_payload($saved);
        if ($saved['recording_start_epoch_us'] !== null) {
            $recordingStart = (int) $saved['recording_start_epoch_us'] / 1000000;
            $model['timeline']['start'] = $recordingStart;
            $model['timeline']['recordingStart'] = $recordingStart;
            $model['timeline']['roundStart'] = $recordingStart;
            $model['timeline']['startSource'] = "match {$saved['match_number']} round {$model['match']['round']} recording start";
        }
        if ($saved['ended_at_epoch_us'] !== null) {
            $recordingEnd = (int) $saved['ended_at_epoch_us'] / 1000000;
            $model['timeline']['end'] = $recordingEnd;
            $model['timeline']['liveEdge'] = $recordingEnd;
            $model['timeline']['recordingEnd'] = $recordingEnd;
        }
        $model['prototype'] = false;
    }
    ivr_json(['ok' => true, 'data' => $model, 'scenarios' => ivr_scenarios()]);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: GET, POST');
    ivr_json(['ok' => false, 'error' => ['code' => 'method_not_allowed', 'message' => 'Only GET and POST are supported.']], 405);
}

$body = ivr_body();
$matchScope = ($body['scope'] ?? '') === 'match' && !in_array($body['action'] ?? '', ['select','start','stop'], true);
if ($matchScope) unset($body['start']);
$selecting = ($body['action'] ?? '') === 'select';
$stopping = ($body['action'] ?? '') === 'stop';
$matchNumber = trim((string) ($body['matchNumber'] ?? ''));
$chungName = trim((string) ($body['chungName'] ?? ''));
$hongName = trim((string) ($body['hongName'] ?? ''));
$hasStart = isset($body['start']) && $body['start'] !== '';
$start = $hasStart ? filter_var($body['start'], FILTER_VALIDATE_FLOAT) : null;
$round = filter_var($body['round'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
$requestedRing = filter_var($body['ring'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 14]]);
if ($matchNumber === '' || ($hasStart && ($start === false || !is_finite($start) || $start <= 0)) || $round === false || $requestedRing === false) {
    ivr_json(['ok' => false, 'error' => ['code' => 'invalid_match', 'message' => 'A nonempty match number, positive integer round, valid ring, and a valid start time when supplied are required.']], 400);
}
$end = $stopping ? filter_var($body['end'] ?? null, FILTER_VALIDATE_FLOAT) : null;
if (($stopping && ($end === false || !is_finite($end) || $end <= 0)) || (($body['action'] ?? '') === 'start' && !$hasStart)) {
    ivr_json(['ok' => false, 'error' => ['code' => 'invalid_round_time', 'message' => 'Starting or stopping a round requires a valid server timestamp.']], 400);
}

$db->exec('BEGIN IMMEDIATE');
try {
    // Identity is the number/round pair, regardless of a stale form matchId.
    $find = $db->prepare('SELECT * FROM ivr_matches WHERE match_number=? AND round_number=?');
    $find->execute([$matchNumber, $round]);
    $existing = $find->fetch() ?: null;

    if (($body['action'] ?? '') === 'delete-round') {
        if ($existing === null) throw new RuntimeException('The scheduled round was not found.');
        $owner = $db->prepare('SELECT ring_number FROM ivr_rings WHERE id=?');
        $owner->execute([$existing['ring_id']]);
        if ((int) $owner->fetchColumn() !== $requestedRing || (isset($body['matchId']) && (int) $body['matchId'] !== (int) $existing['id'])) throw new InvalidArgumentException('This round has changed. Refresh the match report before deleting it.');
        if ($existing['status'] !== 'scheduled' || $existing['started_at_epoch_us'] !== null || $existing['ended_at_epoch_us'] !== null || $existing['recording_start_epoch_us'] !== null) throw new InvalidArgumentException('Only an unused scheduled round can be deleted.');
        $linked = $db->prepare('SELECT EXISTS(SELECT 1 FROM ivr_review_requests WHERE match_id=?) OR EXISTS(SELECT 1 FROM ivr_orphan_aurs WHERE match_id=?) OR EXISTS(SELECT 1 FROM ivr_orphan_aur_history WHERE match_id=?)');
        $linked->execute([$existing['id'],$existing['id'],$existing['id']]);
        if ($linked->fetchColumn()) throw new InvalidArgumentException('This round has review or action data and cannot be deleted.');
        $db->prepare('DELETE FROM ivr_matches WHERE id=?')->execute([$existing['id']]);
        $db->commit();
        ivr_json(['ok'=>true,'data'=>['deleted'=>true,'matchNumber'=>$matchNumber,'round'=>$round]]);
    }

    if ($existing !== null) {
        $parent = $db->prepare('SELECT tournament_id FROM ivr_rings WHERE id=?');
        $parent->execute([$existing['ring_id']]);
        $tournamentId = (int) $parent->fetchColumn();
    } else {
        $db->prepare("INSERT INTO ivr_tournaments(external_id,name,status) VALUES ('freeplay-default','FreePlay Tournament','active') ON CONFLICT(external_id) DO UPDATE SET updated_at=CURRENT_TIMESTAMP")->execute();
        $tournamentId = (int) $db->query("SELECT id FROM ivr_tournaments WHERE external_id='freeplay-default'")->fetchColumn();
    }
    $ringStatement = $db->prepare('INSERT INTO ivr_rings(tournament_id,ring_number) VALUES (?,?) ON CONFLICT(tournament_id,ring_number) DO UPDATE SET active=1,updated_at=CURRENT_TIMESTAMP');
    $ringStatement->execute([$tournamentId, $requestedRing]);
    $ringStatement = $db->prepare('SELECT id FROM ivr_rings WHERE tournament_id=? AND ring_number=?');
    $ringStatement->execute([$tournamentId, $requestedRing]);
    $ringId = (int) $ringStatement->fetchColumn();

    if ($stopping) {
        if ($existing === null) throw new RuntimeException('The round to stop was not found.');
        if ((int) $existing['ring_id'] !== $ringId || $existing['recording_start_epoch_us'] === null || !in_array($existing['status'], ['active', 'paused'], true)) {
            throw new InvalidArgumentException('Only a started round on this ring can be stopped.');
        }
        if ($existing['status'] !== 'paused' || $existing['ended_at_epoch_us'] === null) {
            $endUs = max((int) $existing['recording_start_epoch_us'], (int) round($end * 1000000));
            $db->prepare("UPDATE ivr_matches SET status='paused',ended_at_epoch_us=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")->execute([$endUs, $existing['id']]);
        }
        $saved = ivr_saved_match($db, $requestedRing, $matchNumber, $round);
        $reviewQuery = $db->prepare('SELECT 1 FROM ivr_review_requests WHERE match_id = ? LIMIT 1');
        $reviewQuery->execute([$saved['id']]);
        $hasReviews = $reviewQuery->fetchColumn() !== false;
        $db->commit();
        ivr_json(['ok' => true, 'data' => ['match' => ivr_match_payload($saved), 'created' => false, 'hasReviews' => $hasReviews]]);
    }

    if ($selecting && $existing !== null) {
        $actualRing = $db->prepare('SELECT ring_number FROM ivr_rings WHERE id=?'); $actualRing->execute([$existing['ring_id']]);
        $saved = ivr_saved_match($db, (int) $actualRing->fetchColumn(), $matchNumber, $round);
        $db->commit();
        ivr_json(['ok' => true, 'data' => ['match' => ivr_match_payload($saved), 'created' => false, 'start' => $saved['recording_start_epoch_us'] === null ? null : (int) $saved['recording_start_epoch_us'] / 1000000]]);
    }
    if ($selecting) {
        $previous = null;
        if ($round > 1) {
            $previousQuery = $db->prepare('SELECT * FROM ivr_matches WHERE match_number=? AND round_number<? ORDER BY round_number DESC LIMIT 1');
            $previousQuery->execute([$matchNumber, $round]); $previousRow = $previousQuery->fetch();
            if ($previousRow) {
                $actualRing = $db->prepare('SELECT ring_number FROM ivr_rings WHERE id=?'); $actualRing->execute([$previousRow['ring_id']]);
                $previous = ivr_saved_match($db, (int) $actualRing->fetchColumn(), $matchNumber, (int) $previousRow['round_number']);
            }
        }
        $body = array_merge($body, [
            'stage' => $previous === null ? 'Final' : ($previous['stage'] ?? ''),
            'division' => $previous === null ? ($body['division'] ?? '') : ($previous['division'] ?? ''),
            'referee' => $previous['referee'] ?? '', 'reviewJury' => $previous['review_jury'] ?? '',
            'chungTeam' => $previous['chung_team'] ?? '', 'hongTeam' => $previous['hong_team'] ?? '',
            'chungQuota' => $previous['chung_quota'] ?? 0, 'hongQuota' => $previous['hong_quota'] ?? 0,
        ]);
        $chungName = $previous['chung_name'] ?? ''; $hongName = $previous['hong_name'] ?? '';
        $start = null;
    }

    $competitorDetails = function (?int $id) use ($db): array {
        if ($id === null) return ['display_name' => '', 'team_name' => ''];
        $statement = $db->prepare('SELECT display_name,team_name,tournament_id FROM ivr_competitors WHERE id=?');
        $statement->execute([$id]);
        return $statement->fetch() ?: ['display_name' => '', 'team_name' => ''];
    };
    $saveCompetitor = function (?int $id, string $name, string $team, int $parentTournament) use ($db, $competitorDetails): ?int {
        if ($name === '' && $team === '') return null;
        if ($id !== null) {
            $old = $competitorDetails($id);
            if (($old['tournament_id'] ?? null) === $parentTournament && $old['display_name'] === $name && ($old['team_name'] ?? '') === $team) return $id;
        }
        // Clone on change: the old competitor may also belong to another match.
        $statement = $db->prepare('INSERT INTO ivr_competitors(tournament_id,display_name,team_name) VALUES (?,?,?)');
        $statement->execute([$parentTournament, $name, $team ?: null]);
        return (int) $db->lastInsertId();
    };
    $sides = [
        'chung' => ['name' => $chungName, 'team' => trim((string) ($body['chungTeam'] ?? ''))],
        'hong' => ['name' => $hongName, 'team' => trim((string) ($body['hongTeam'] ?? ''))],
    ];
    $changedSides = []; $sideIds = [];
    foreach ($sides as $side => $details) {
        $oldId = $existing[$side . '_competitor_id'] ?? null;
        $old = $competitorDetails($oldId === null ? null : (int) $oldId);
        $changedSides[$side] = $matchScope || (!$selecting && ($body['action'] ?? '') !== 'start'
            && ($old['display_name'] !== $details['name'] || ($old['team_name'] ?? '') !== $details['team']));
        $sideIds[$side] = $saveCompetitor($oldId === null ? null : (int) $oldId, $details['name'], $details['team'], $tournamentId);
    }
    $chungId = $sideIds['chung']; $hongId = $sideIds['hong'];
    $values = [
        $matchNumber, trim((string) ($body['division'] ?? '')) ?: null, trim((string) ($body['stage'] ?? '')) ?: null, $round,
        trim((string) ($body['referee'] ?? '')) ?: null, trim((string) ($body['reviewJury'] ?? '')) ?: null,
        $chungId, $hongId, max(0, (int) ($body['chungQuota'] ?? 0)), max(0, (int) ($body['hongQuota'] ?? 0)),
        $start === null ? null : (int) round($start * 1000000),
        ($body['action'] ?? '') === 'start' ? 'active' : ($existing['status'] ?? 'scheduled'),
    ];
    $statement = $db->prepare("INSERT INTO ivr_matches(ring_id,match_number,division,stage,round_number,referee,review_jury,chung_competitor_id,hong_competitor_id,chung_quota,hong_quota,recording_start_epoch_us,status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(match_number,round_number) DO UPDATE SET
        ring_id=excluded.ring_id,division=excluded.division,stage=excluded.stage,referee=excluded.referee,review_jury=excluded.review_jury,
        chung_competitor_id=excluded.chung_competitor_id,hong_competitor_id=excluded.hong_competitor_id,chung_quota=excluded.chung_quota,hong_quota=excluded.hong_quota,
        recording_start_epoch_us=COALESCE(excluded.recording_start_epoch_us,ivr_matches.recording_start_epoch_us),status=excluded.status,updated_at=CURRENT_TIMESTAMP");
    $statement->execute([$ringId, ...$values]);
    if (in_array(true, $changedSides, true)) {
        $rounds = $db->prepare('SELECT m.id,m.chung_competitor_id,m.hong_competitor_id,r.tournament_id FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE m.match_number=?');
        $rounds->execute([$matchNumber]);
        $allRounds = $rounds->fetchAll();
        foreach ($sides as $side => $details) {
            if (!$changedSides[$side]) continue;
            $idsByTournament = [$tournamentId => $sideIds[$side]];
            foreach ($allRounds as $target) {
                $parent = (int) $target['tournament_id'];
                if (!array_key_exists($parent, $idsByTournament)) {
                    $oldId = $target[$side . '_competitor_id'];
                    $idsByTournament[$parent] = $saveCompetitor($oldId === null ? null : (int) $oldId, $details['name'], $details['team'], $parent);
                }
                $db->prepare('UPDATE ivr_matches SET ' . $side . '_competitor_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')->execute([$idsByTournament[$parent], $target['id']]);
            }
        }
    }

    if ($matchScope) {
        // Only the shared report fields propagate; round-specific values
        // on the other rounds remain unchanged.
        $rounds = $db->prepare('SELECT m.id,r.tournament_id FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE m.match_number=?');
        $rounds->execute([$matchNumber]);
        foreach ($rounds->fetchAll() as $target) {
            $ringStatement = $db->prepare('INSERT INTO ivr_rings(tournament_id,ring_number) VALUES (?,?) ON CONFLICT(tournament_id,ring_number) DO NOTHING');
            $ringStatement->execute([$target['tournament_id'],$requestedRing]);
            $ringStatement = $db->prepare('SELECT id FROM ivr_rings WHERE tournament_id=? AND ring_number=?');
            $ringStatement->execute([$target['tournament_id'],$requestedRing]);
            $targetRing = (int) $ringStatement->fetchColumn();
            $db->prepare('UPDATE ivr_matches SET ring_id=?,division=?,stage=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')->execute([$targetRing,trim((string) ($body['division'] ?? '')) ?: null,trim((string) ($body['stage'] ?? '')) ?: null,$target['id']]);
            $db->prepare('UPDATE ivr_review_requests SET ring_id=?,updated_at=CURRENT_TIMESTAMP WHERE match_id=?')->execute([$targetRing,$target['id']]);
        }
    }

    if (($body['action'] ?? '') === 'start') {
        $db->prepare('UPDATE ivr_matches SET started_at_epoch_us=recording_start_epoch_us,ended_at_epoch_us=NULL WHERE match_number=? AND round_number=?')->execute([$matchNumber, $round]);
    }
    if ($existing !== null && (int) $existing['ring_id'] !== $ringId) {
        $db->prepare('UPDATE ivr_review_requests SET ring_id=?,updated_at=CURRENT_TIMESTAMP WHERE match_id=?')->execute([$ringId, (int) $existing['id']]);
    }
    $db->commit();
} catch (Throwable $error) {
    if ($db->inTransaction()) $db->rollBack();
    $status = $error instanceof RuntimeException ? 404 : 409;
    ivr_json(['ok' => false, 'error' => ['code' => 'match_save_failed', 'message' => $error->getMessage()]], $status);
}

$saved = ivr_saved_match($db, $requestedRing, $matchNumber, $round);
ivr_json(['ok' => true, 'data' => ['match' => ivr_match_payload($saved), 'created' => $existing === null, 'start' => $saved['recording_start_epoch_us'] === null ? null : (int) $saved['recording_start_epoch_us'] / 1000000]]);
