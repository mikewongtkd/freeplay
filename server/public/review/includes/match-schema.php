<?php
declare(strict_types=1);

function ivr_has_match_round_schema(PDO $db): bool
{
    $sql = (string) $db->query("SELECT sql FROM sqlite_master WHERE type='table' AND name='ivr_matches'")->fetchColumn();
    if (preg_match('/match_number\s+NOT\s+GLOB/i', $sql)) return false;
    $columns = array_column($db->query('PRAGMA table_info(ivr_matches)')->fetchAll(PDO::FETCH_ASSOC), null, 'name');
    if (strtoupper($columns['id']['type'] ?? '') !== 'INTEGER' || !($columns['id']['pk'] ?? false) || !($columns['round_number']['notnull'] ?? false)) return false;
    foreach ($db->query('PRAGMA index_list(ivr_matches)')->fetchAll(PDO::FETCH_ASSOC) as $index) {
        if (!$index['unique'] || ($index['partial'] ?? 0)) continue;
        $name = str_replace('"', '""', $index['name']);
        $fields = array_column($db->query('PRAGMA index_info("' . $name . '")')->fetchAll(PDO::FETCH_ASSOC), 'name');
        if ($fields === ['match_number', 'round_number']) return true;
    }
    return false;
}
