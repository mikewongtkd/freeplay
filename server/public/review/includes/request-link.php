<?php
declare(strict_types=1);

/** Resolve a public ID or displayed Rxxx name, optionally scoped by the URL. */
function ivr_request_link(PDO $db, string $name, ?int $ring, ?string $match, ?int $round): ?array
{
    $sql = "SELECT q.public_id,m.match_number,m.round_number,r.ring_number
        FROM ivr_review_requests q JOIN ivr_rings r ON r.id=q.ring_id
        LEFT JOIN ivr_matches m ON m.id=q.match_id
        WHERE (lower(q.public_id)=lower(?)";
    $args = [$name];
    if (preg_match('/^R\d+$/i', $name)) {
        $sql .= ' OR lower(q.public_id) GLOB ?';
        $args[] = strtolower($name) . '-[0-9][0-9][0-9][0-9][0-9][0-9]';
    }
    $sql .= ')';
    foreach (['r.ring_number'=>$ring,'m.match_number'=>$match,'m.round_number'=>$round] as $column=>$value) {
        if ($value === null) continue;
        $sql .= " AND {$column}=?"; $args[] = $value;
    }
    $statement = $db->prepare($sql . ' ORDER BY q.id LIMIT 2');
    $statement->execute($args);
    $rows = $statement->fetchAll();
    if (count($rows) > 1) throw new InvalidArgumentException('This review name is ambiguous. Include its ring, match, and round in the link.');
    return $rows[0] ?? null;
}
