<?php
declare(strict_types=1);

/** SQLite persistence for the review API's public payloads. Writes hold a single
 * IMMEDIATE transaction through validation, orphan adoption, and audit logging. */
final class IvrReviewStore
{
    private array $original = [];
    private array $originalOrphans = [];
    private int $ring = 1;
    private bool $open = true;

    public function __construct(private PDO $db, private bool $writing)
    {
        $db->exec($writing ? 'BEGIN IMMEDIATE' : 'BEGIN');
        register_shutdown_function(fn() => $this->rollback());
    }

    public function rollback(): void
    {
        if ($this->open) { $this->db->exec('ROLLBACK'); $this->open = false; }
    }

    private function rows(string $sql, array $args = []): array
    {
        $q = $this->db->prepare($sql); $q->execute($args); return $q->fetchAll();
    }

    private function execute(string $sql, array $args = []): void
    {
        $this->db->prepare($sql)->execute($args);
    }

    private static function us($seconds): ?int
    {
        return $seconds === null ? null : (int) round((float) $seconds * 1000000);
    }

    private static function seconds($us): ?float
    {
        return $us === null ? null : (float) $us / 1000000;
    }

    private static function json(array $data): string
    {
        return json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    }

    public function load(int $ring, ?string $requestedId = null): array
    {
        $this->ring = $ring;
        $records = $this->rows("SELECT q.*,m.match_number,m.round_number,l.public_id AS linked_public_id,
            (SELECT e.data_json FROM ivr_review_audit_events e WHERE e.review_request_id=q.id AND json_type(e.data_json, '$.after.aurHistory')='array' ORDER BY e.id DESC LIMIT 1) AS history_json,
            d.result,d.decided_at_epoch_us,d.review_duration_ms,a.metadata_json,a.review_jury,a.reason AS annotation_reason,a.gam_jeom_type,a.explanation,a.notes
            FROM ivr_review_requests q JOIN ivr_rings r ON r.id=q.ring_id
            LEFT JOIN ivr_matches m ON m.id=q.match_id LEFT JOIN ivr_review_requests l ON l.id=q.linked_review_id
            LEFT JOIN ivr_review_decisions d ON d.review_request_id=q.id
            LEFT JOIN ivr_review_annotations a ON a.review_request_id=q.id
            WHERE r.ring_number=? AND (q.status<>'cancelled' OR q.public_id=?) ORDER BY q.id", [$ring,$requestedId]);
        $reviews = [];
        foreach ($records as $q) {
            $history = $q['history_json'] === null ? [] : (json_decode($q['history_json'], true)['after']['aurHistory'] ?? []);
            $annotation = $q['metadata_json'] === null ? [] : json_decode($q['metadata_json'], true);
            foreach (['reviewJury'=>'review_jury','reason'=>'annotation_reason','gamJeomType'=>'gam_jeom_type','explanation'=>'explanation','notes'=>'notes'] as $key=>$column) {
                if ($q[$column] !== null && !array_key_exists($key, $annotation)) $annotation[$key] = $q[$column];
            }
            $review = ['id'=>$q['public_id'],'ring'=>$ring,'side'=>$q['side'],'origin'=>$q['origin'], 'issueType'=>$q['issue_type'],
                'reason'=>$q['reason'],'matchNumber'=>$q['match_number'] ?? '', 'round'=>(int) ($q['round_number'] ?? 1),
                'isCoachRequest'=>$q['origin']==='coach','rm'=>self::seconds($q['request_mark_epoch_us']),'rmEpochUs'=>(string) $q['request_mark_epoch_us'],
                'aur'=>self::seconds($q['aur_epoch_us']),'aurHistory'=>$history,'rst'=>self::seconds($q['review_start_epoch_us']),
                'decisionAt'=>self::seconds($q['decided_at_epoch_us']),'result'=>$q['result'],'status'=>$q['status'],
                'issues'=>json_decode($q['issues_json'], true),'linkedReviewId'=>$q['linked_public_id'],'annotation'=>$annotation];
            if ($q['review_start_epoch_us'] !== null) $review['rstEpochUs'] = (string) $q['review_start_epoch_us'];
            if ($q['review_duration_ms'] !== null) $review['reviewDurationSeconds'] = (float) $q['review_duration_ms'] / 1000;
            $reviews[] = $review;
        }
        return $this->original = $reviews;
    }

    public function orphans(int $ring): array
    {
        $orphans = [];
        foreach ($this->rows('SELECT o.*,m.match_number,m.round_number FROM ivr_orphan_aurs o JOIN ivr_matches m ON m.id=o.match_id JOIN ivr_rings r ON r.id=m.ring_id WHERE r.ring_number=?', [$ring]) as $row) {
            $history = [];
            foreach ($this->rows("SELECT data_json FROM ivr_orphan_aur_history WHERE match_id=? AND review_request_id IS NULL AND event_type='moved' ORDER BY id", [$row['match_id']]) as $event) {
                $history[] = json_decode($event['data_json'], true);
            }
            $key = self::json([$row['match_number'], (int) $row['round_number']]);
            $orphans[$key] = ['ring'=>$ring,'matchNumber'=>$row['match_number'],'round'=>(int) $row['round_number'], 'aur'=>self::seconds($row['aur_epoch_us']),
                'aurHistory'=>$history,'version'=>(int) $row['version'],'updatedAt'=>$row['updated_at']];
        }
        return $this->originalOrphans = $orphans;
    }

    public function nextSequence(): int
    {
        return 1 + (int) ($this->db->query("SELECT seq FROM sqlite_sequence WHERE name='ivr_review_requests'")->fetchColumn() ?: 0);
    }

    private function match(string $number, int $round): array
    {
        if (trim($number) === '' || $round < 1) throw new InvalidArgumentException('A match number and positive round are required.');
        $rows = $this->rows('SELECT m.*,r.ring_number FROM ivr_matches m JOIN ivr_rings r ON r.id=m.ring_id WHERE m.match_number=? AND m.round_number=?', [$number,$round]);
        if ($rows) {
            if ((int) $rows[0]['ring_number'] !== $this->ring) throw new InvalidArgumentException('This match and round belong to another ring.');
            return $rows[0];
        }
        $this->execute("INSERT INTO ivr_tournaments(external_id,name,status) VALUES ('freeplay-default','FreePlay Tournament','active') ON CONFLICT(external_id) DO NOTHING");
        $tournament = $this->db->query("SELECT id FROM ivr_tournaments WHERE external_id='freeplay-default'")->fetchColumn();
        $this->execute('INSERT INTO ivr_rings(tournament_id,ring_number) VALUES (?,?) ON CONFLICT(tournament_id,ring_number) DO NOTHING', [$tournament,$this->ring]);
        $ringId = $this->rows('SELECT id FROM ivr_rings WHERE tournament_id=? AND ring_number=?', [$tournament,$this->ring])[0]['id'];
        $this->execute("INSERT INTO ivr_matches(ring_id,match_number,round_number,stage) VALUES (?,?,?,'Final') ON CONFLICT(match_number,round_number) DO NOTHING", [$ringId,$number,$round]);
        return $this->rows('SELECT * FROM ivr_matches WHERE match_number=? AND round_number=?', [$number,$round])[0];
    }

    private function audit(int $id, string $action, array $data): void
    {
        $this->execute('INSERT INTO ivr_review_audit_events(review_request_id,event_type,occurred_at_epoch_us,data_json) VALUES (?,?,?,?)', [$id,$action,self::us(microtime(true)),self::json($data)]);
    }

    /** Cancelling an open request retains its record. Already cancelled or
     * resolved-without-review requests can be permanently removed. */
    public function deleteRequest(string $publicId): bool
    {
        $rows = $this->rows('SELECT q.id,q.status FROM ivr_review_requests q JOIN ivr_rings r ON r.id=q.ring_id WHERE q.public_id=? AND r.ring_number=?', [$publicId,$this->ring]);
        if (!$rows) return false;
        $row = $rows[0];
        if (in_array($row['status'], ['cancelled','resolved_without_review'], true)) {
            $this->execute('DELETE FROM ivr_orphan_aur_history WHERE review_request_id=?', [$row['id']]);
            $this->execute('DELETE FROM ivr_review_requests WHERE id=?', [$row['id']]);
        } else {
            $this->execute("UPDATE ivr_review_requests SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=?", [$row['id']]);
            $this->audit((int) $row['id'], 'delete-request', ['previousStatus'=>$row['status'],'status'=>'cancelled']);
        }
        return true;
    }

    public function save(array $reviews, array $orphans, string $action): void
    {
        if ($this->writing) {
            $old = array_column($this->original, null, 'id');
            foreach ($reviews as $review) {
                $before = $old[$review['id']] ?? null;
                if ($before === $review) continue;
                $match = $this->match($review['matchNumber'], $review['round']);
                $linked = null;
                if ($review['linkedReviewId'] !== null) {
                    $linkedRows = $this->rows('SELECT q.id,r.ring_number FROM ivr_review_requests q JOIN ivr_rings r ON r.id=q.ring_id WHERE q.public_id=?', [$review['linkedReviewId']]);
                    if (!$linkedRows || (int) $linkedRows[0]['ring_number'] !== $this->ring) throw new InvalidArgumentException('The linked review must exist on this ring.');
                    $linked = $linkedRows[0]['id'];
                }
                if ($before === null) {
                    $this->execute('INSERT INTO ivr_review_requests(public_id,ring_id,match_id,linked_review_id,side,origin,issue_type,reason,issues_json,status,request_mark_epoch_us,review_start_epoch_us,aur_epoch_us) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                        [$review['id'],$match['ring_id'],$match['id'],$linked,$review['side'],$review['origin'],$review['issueType'],$review['reason'],self::json($review['issues']),$review['status'],self::us($review['rm']),self::us($review['rst']),self::us($review['aur'])]);
                } else {
                    $this->execute('UPDATE ivr_review_requests SET linked_review_id=?,origin=?,issue_type=?,reason=?,issues_json=?,status=?,request_mark_epoch_us=?,review_start_epoch_us=?,aur_epoch_us=?,updated_at=CURRENT_TIMESTAMP WHERE public_id=?',
                        [$linked,$review['origin'],$review['issueType'],$review['reason'],self::json($review['issues']),$review['status'],self::us($review['rm']),self::us($review['rst']),self::us($review['aur']),$review['id']]);
                }
                $id = (int) $this->rows('SELECT id FROM ivr_review_requests WHERE public_id=?', [$review['id']])[0]['id'];
                if ($review['result'] !== null) $this->execute('INSERT INTO ivr_review_decisions(review_request_id,result,decided_at_epoch_us,review_duration_ms) VALUES (?,?,?,?) ON CONFLICT(review_request_id) DO UPDATE SET result=excluded.result,decided_at_epoch_us=excluded.decided_at_epoch_us,review_duration_ms=excluded.review_duration_ms,updated_at=CURRENT_TIMESTAMP',
                    [$id,$review['result'],self::us($review['decisionAt']),isset($review['reviewDurationSeconds']) ? (int) round($review['reviewDurationSeconds']*1000) : null]);
                if ($review['annotation']) {
                    $a = $review['annotation'];
                    $this->execute('INSERT INTO ivr_review_annotations(review_request_id,review_jury,reason,gam_jeom_type,explanation,notes,metadata_json) VALUES (?,?,?,?,?,?,?) ON CONFLICT(review_request_id) DO UPDATE SET review_jury=excluded.review_jury,reason=excluded.reason,gam_jeom_type=excluded.gam_jeom_type,explanation=excluded.explanation,notes=excluded.notes,metadata_json=excluded.metadata_json,updated_at=CURRENT_TIMESTAMP',
                        [$id,$a['reviewJury'] ?? null,$a['reason'] ?? null,$a['gamJeomType'] ?? null,$a['explanation'] ?? null,$a['notes'] ?? null,self::json($a)]);
                }
                $this->audit($id,$action,['before'=>$before,'after'=>$review]);
                $key = self::json([$review['matchNumber'],$review['round']]);
                if (isset($this->originalOrphans[$key]) && !isset($orphans[$key])) {
                    $this->execute('UPDATE ivr_orphan_aur_history SET review_request_id=? WHERE match_id=? AND review_request_id IS NULL', [$id,$match['id']]);
                    $this->execute("INSERT INTO ivr_orphan_aur_history(match_id,review_request_id,event_type,occurred_at_epoch_us,data_json) VALUES (?,?,'attached',?,?)", [$match['id'],$id,self::us(microtime(true)),self::json($this->originalOrphans[$key])]);
                }
            }
            foreach ($orphans as $key=>$orphan) {
                $before = $this->originalOrphans[$key] ?? null;
                if ($before === $orphan) continue;
                $match = $this->match($orphan['matchNumber'],$orphan['round']);
                $this->execute('INSERT INTO ivr_orphan_aurs(match_id,aur_epoch_us,version,updated_at) VALUES (?,?,?,?) ON CONFLICT(match_id) DO UPDATE SET aur_epoch_us=excluded.aur_epoch_us,version=excluded.version,updated_at=excluded.updated_at', [$match['id'],self::us($orphan['aur']),$orphan['version'],$orphan['updatedAt']]);
                $data = $before === null ? $orphan : end($orphan['aurHistory']);
                $this->execute('INSERT INTO ivr_orphan_aur_history(match_id,event_type,occurred_at_epoch_us,data_json) VALUES (?,?,?,?)', [$match['id'],$before === null ? 'created' : 'moved',self::us(microtime(true)),self::json($data)]);
            }
            foreach ($this->originalOrphans as $key=>$orphan) if (!isset($orphans[$key])) {
                $match = $this->match($orphan['matchNumber'],$orphan['round']);
                $this->execute('DELETE FROM ivr_orphan_aurs WHERE match_id=?', [$match['id']]);
            }
        }
        $this->db->exec('COMMIT'); $this->open = false;
    }
}
