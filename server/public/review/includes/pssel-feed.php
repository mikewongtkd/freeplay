<?php
declare(strict_types=1);

/** Read-only projection of trusted PSSEL data; service credentials never reach the browser. */
function ivr_pssel_feed(PDO $db, int $ring, int $cursor = 0): array
{
    $exists = $db->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pssel_events'")->fetchColumn();
    if (!$exists) return ['events' => [], 'nextCursor' => (string) $cursor, 'hasMore' => false, 'match' => null];
    $query = $db->prepare('SELECT cursor,payload_json FROM pssel_events WHERE ring=? AND cursor>? ORDER BY cursor LIMIT 1000');
    $query->execute([$ring, $cursor]);
    $rows = $query->fetchAll(PDO::FETCH_ASSOC);
    $events = [];
    foreach ($rows as $row) {
        $cursor = (int) $row['cursor'];
        $event = json_decode($row['payload_json'], true, 512, JSON_THROW_ON_ERROR);
        if (in_array($event['contextStatus'] ?? '', ['complete', 'partial'], true)) $events[] = $event;
    }
    // Cursor is ingestion order, not occurrence order. Recovered old deliveries must not replace a newer match.
    $latest = $db->prepare("SELECT payload_json FROM pssel_events WHERE ring=? AND match_number IS NOT NULL AND match_episode_id IS NOT NULL ORDER BY CAST(received_at_epoch_us AS INTEGER) DESC,cursor DESC LIMIT 1");
    $latest->execute([$ring]);
    $last = json_decode($latest->fetchColumn() ?: 'null', true);
    $match = null;
    if ($last && in_array($last['contextStatus'] ?? '', ['complete','partial'], true)) {
        $context = $db->prepare('SELECT payload_json FROM pssel_events WHERE ring=? AND match_episode_id=? AND capture_id=? ORDER BY CAST(received_at_epoch_us AS INTEGER),CAST(record_sequence AS INTEGER),event_index');
        $context->execute([$ring, $last['matchEpisodeId'], $last['captureId']]);
        $match = ['id' => null, 'number' => $last['matchNumber'], 'round' => $last['round'] ?? 1, 'ring' => $ring, 'stage' => '', 'division' => '', 'status' => 'scheduled', 'sourceMatchId' => $last['sourceMatchId'] ?? null, 'matchEpisodeId' => $last['matchEpisodeId'], 'chung' => ['name'=>'','team'=>'','quota'=>1], 'hong' => ['name'=>'','team'=>'','quota'=>1], 'recordingStart'=>null, 'recordingEnd'=>null, 'timelinePaused'=>false, 'ivrStarted'=>false];
        $age = ''; $weight = '';
        foreach ($context->fetchAll(PDO::FETCH_COLUMN) as $payload) {
            $event = json_decode($payload, true, 512, JSON_THROW_ON_ERROR);
            if (!in_array($event['contextStatus'] ?? '', ['complete','partial'], true)) continue;
            $data = $event['data'] ?? [];
            if ($event['type'] === 'match.context') {
                $match['stage'] = $data['stage'] ?? $match['stage'];
                $age = $data['division'] ?? $age;
                $weight = $data['weightClass'] ?? $weight;
                foreach (['chung','hong'] as $side) if (isset($data['athletes'][$side])) {
                    $match[$side]['name'] = $data['athletes'][$side]['displayName'] ?? '';
                    $match[$side]['team'] = $data['athletes'][$side]['team'] ?? '';
                }
            }
            if (($event['round'] ?? null) !== null && (int) $event['round'] === (int) $match['round']) {
                if (in_array($event['type'], ['round.paused','round.resumed','round.started'], true)) $match['timelinePaused']=$event['type']==='round.paused';
                if ($event['type'] === 'round.started') { $match['status']='active'; $match['recordingStart']=(float)$event['receivedAtEpochUs']/1e6; }
                if ($event['type'] === 'round.ended') { $match['status']='paused'; $match['recordingEnd']=(float)$event['receivedAtEpochUs']/1e6; }
            }
        }
        $match['division'] = implode(' · ', array_filter([$age, $weight], fn($v)=>$v !== ''));
        // Keep IVR-owned fields when round controls persist a PSS-sourced match.
        if ($db->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ivr_matches'")->fetchColumn()) {
            $saved = $db->prepare('SELECT m.id,m.referee,m.review_jury,m.chung_quota,m.hong_quota,m.recording_start_epoch_us FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE r.ring_number=? AND m.match_number=? AND m.round_number=? LIMIT 1');
            $saved->execute([$ring,$match['number'],$match['round']]);
            if ($row = $saved->fetch(PDO::FETCH_ASSOC)) {
                $match['ivrStarted']=$row['recording_start_epoch_us']!==null;
                $match['id']=(int)$row['id']; $match['referee']=$row['referee']; $match['reviewJury']=$row['review_jury'];
                $match['chung']['quota']=(int)$row['chung_quota']; $match['hong']['quota']=(int)$row['hong_quota'];
            }
        }

    }
    return ['events'=>$events, 'nextCursor'=>(string)$cursor, 'hasMore'=>count($rows)===1000, 'match'=>$match];
}
