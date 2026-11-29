<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/public/review/includes/match-schema.php';

function migrate_match_round(PDO $db, string $schema, bool $apply = false): array
{
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    if (ivr_has_match_round_schema($db)) return ['changed' => false];
    $columns = array_column($db->query('PRAGMA table_info(ivr_matches)')->fetchAll(), 'type', 'name');
    if (strtoupper($columns['id'] ?? '') !== 'INTEGER') throw new RuntimeException('Unsupported primary key: this migration preserves existing integer match IDs.');
    if ($db->query('PRAGMA foreign_key_check')->fetchAll()) throw new RuntimeException('Resolve existing foreign-key violations before migration.');
    $seen = [];
    foreach ($db->query('SELECT id,match_number,round_number FROM ivr_matches')->fetchAll() as $row) {
        if (!preg_match('/^[0-9]+$/D', (string) $row['match_number']) || !is_int($row['round_number']) || $row['round_number'] < 1) throw new RuntimeException('Match ' . $row['id'] . ' requires a digits-only number and positive integer round.');
        $key = $row['match_number'] . ' ' . $row['round_number'];
        if (isset($seen[$key])) throw new RuntimeException('Duplicate match/round pair: ' . $key . '. Resolve duplicates explicitly; matches and reviews will not be merged.');
        $seen[$key] = true;
    }
    if (!preg_match('/CREATE TABLE IF NOT EXISTS ivr_matches \([\s\S]*?\n\);/', $schema, $match)) throw new RuntimeException('Match schema definition is unavailable.');
    foreach ($db->query("SELECT type,name FROM sqlite_master WHERE tbl_name='ivr_matches' AND sql IS NOT NULL AND type IN ('index','trigger')")->fetchAll() as $object) {
        if ($object['type'] === 'trigger' || !in_array($object['name'], ['idx_ivr_matches_ring_status','idx_ivr_matches_chung','idx_ivr_matches_hong'], true)) throw new RuntimeException('Unsupported schema extension: ' . $object['name']);
    }
    $targetColumns = [];
    preg_match_all('/^    ([a-z_]+) (?:INTEGER|TEXT)/m', $match[0], $names); $targetColumns = $names[1];
    if (array_diff(array_keys($columns), $targetColumns)) throw new RuntimeException('Unsupported extra match columns.');
    if (!$apply) return ['changed' => true, 'dryRun' => true, 'matches' => count($seen), 'idsPreserved' => true];
    // SQLite's table-rebuild procedure. Validation is mandatory before commit;
    // suspending enforcement here never permits a resulting invalid FK graph.
    $db->exec('PRAGMA foreign_keys=OFF; BEGIN EXCLUSIVE');
    try {
        $sequence = (int) $db->query("SELECT COALESCE(MAX(seq),0) FROM sqlite_sequence WHERE name='ivr_matches'")->fetchColumn();
        $db->exec(str_replace('CREATE TABLE IF NOT EXISTS ivr_matches (', 'CREATE TABLE ivr_matches_migrating (', $match[0]));
        $select = array_map(static fn($name) => isset($columns[$name]) ? '"' . $name . '"' : 'NULL', $targetColumns);
        $db->exec('INSERT INTO ivr_matches_migrating (' . implode(',', $targetColumns) . ') SELECT ' . implode(',', $select) . ' FROM ivr_matches');
        $db->exec('DROP TABLE ivr_matches; ALTER TABLE ivr_matches_migrating RENAME TO ivr_matches');
        $statement = $db->prepare("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='ivr_matches'"); $statement->execute([$sequence]);
        $statement = $db->prepare("INSERT INTO sqlite_sequence(name,seq) SELECT 'ivr_matches',? WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='ivr_matches')"); $statement->execute([$sequence]);
        preg_match_all('/CREATE INDEX IF NOT EXISTS idx_ivr_matches_[^;]+;/', $schema, $indexes);
        foreach ($indexes[0] as $sql) $db->exec($sql);
        if ($db->query('PRAGMA foreign_key_check')->fetchAll()) throw new RuntimeException('Foreign-key validation failed.');
        if ($db->query('PRAGMA integrity_check')->fetchColumn() !== 'ok') throw new RuntimeException('Integrity validation failed.');
        $db->exec('COMMIT');
    } catch (Throwable $e) { $db->exec('ROLLBACK'); throw $e; }
    finally { $db->exec('PRAGMA foreign_keys=ON'); }
    return ['changed' => true, 'dryRun' => false, 'matches' => count($seen), 'idsPreserved' => true];
}

if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    try {
        $file = $argv[1] ?? ''; $apply = in_array('--apply', $argv, true);
        if (!is_file($file) || is_link($file)) throw new RuntimeException('Usage: php deploy/db/migrate
        /match-pairs.php /path/freeplay.sqlite [--apply --offline]');
        if ($apply && !in_array('--offline', $argv, true)) throw new RuntimeException('--offline acknowledges that ingestion, management and PHP writers have been stopped.');
        $db = new PDO('sqlite:' . $file); $db->exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
        $schema = (string) file_get_contents(__DIR__ . '/schema.sql');
        $result = migrate_match_round($db, $schema);
        if ($apply && $result['changed']) {
            $backup = $file . '.before-match-pairs.' . bin2hex(random_bytes(8));
            $db->exec('VACUUM INTO ' . $db->quote($backup));
            $result = migrate_match_round($db, $schema, true); $result['backup'] = $backup;
        }
        echo json_encode($result, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR) . PHP_EOL;
    } catch (Throwable $e) { fwrite(STDERR, $e->getMessage() . PHP_EOL); exit(1); }
}
