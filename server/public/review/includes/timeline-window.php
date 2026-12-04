<?php
declare(strict_types=1);

/** URL times are Unix epoch seconds, including fractional seconds. */
function ivr_timeline_window(array $query, ?PDO $db, float $now, ?int $ring = null): ?array
{
    $match = isset($query['match']) && is_string($query['match']) ? trim($query['match']) : '';
    if ($match !== '' && array_key_exists('rest', $query)) {
        $rest = filter_var($query['rest'], FILTER_VALIDATE_INT, ['options'=>['min_range'=>1,'max_range'=>PHP_INT_MAX-1]]);
        if ($rest === false) throw new InvalidArgumentException('Rest must be a positive integer round number.');
        if ($db === null) throw new RuntimeException('The match database is unavailable.');
        $statement = $db->prepare('SELECT m.*,r.ring_number FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE m.match_number=? AND m.round_number IN (?,?) ORDER BY m.round_number');
        $statement->execute([$match,$rest,$rest+1]);
        $rounds = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) $rounds[(int) $row['round_number']] = $row;
        $previous = $rounds[$rest] ?? null;
        if ($previous === null || $previous['ended_at_epoch_us'] === null) throw new InvalidArgumentException("Round {$rest} has no recorded end time; its rest interval cannot be displayed.");
        if ($ring !== null && (int) $previous['ring_number'] !== $ring) throw new InvalidArgumentException('The requested rest interval belongs to another ring.');
        $next = $rounds[$rest+1] ?? null;
        $nextStart = $next['started_at_epoch_us'] ?? null;
        if ($nextStart === null && $next !== null && in_array($next['status'], ['active','paused','completed'], true)) $nextStart = $next['recording_start_epoch_us'];
        $window = ['start'=>(float) $previous['ended_at_epoch_us']/1000000,
            'end'=>$nextStart === null ? $now : (float) $nextStart/1000000,
            'rest'=>$rest,'round'=>$rest,'ring'=>(int) $previous['ring_number'],
            'startSource'=>"round {$rest} end",'endSource'=>$nextStart === null ? 'current time when page opened' : 'round ' . ($rest+1) . ' start'];
    } else {
        // A rest parameter without an explicit match is deliberately ignored.
        if (!array_key_exists('start', $query) && !array_key_exists('end', $query)) return null;
        $window = ['start'=>null,'end'=>null,'rest'=>null,'startSource'=>'URL start','endSource'=>'URL end'];
        foreach (['start','end'] as $key) if (array_key_exists($key, $query)) {
            $value = $key === 'end' && $query[$key] === 'now' ? $now
                : ((is_string($query[$key]) || is_numeric($query[$key])) ? filter_var($query[$key], FILTER_VALIDATE_FLOAT) : false);
            if ($value === false || !is_finite($value) || $value < 0) throw new InvalidArgumentException('Start and end must be finite, nonnegative Unix timestamps in seconds.');
            $window[$key] = (float) $value;
        }
    }
    if ($window['start'] !== null && $window['end'] !== null && $window['start'] > $window['end']) {
        [$window['start'],$window['end']] = [$window['end'],$window['start']];
        [$window['startSource'],$window['endSource']] = [$window['endSource'],$window['startSource']];
    }
    return $window;
}
