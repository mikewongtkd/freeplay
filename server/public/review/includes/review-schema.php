<?php
declare(strict_types=1);

function ivr_review_schema(PDO $db): void
{
    $db->exec(<<<'SQL'

CREATE TABLE IF NOT EXISTS ivr_orphan_aurs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL UNIQUE REFERENCES ivr_matches(id) ON DELETE CASCADE,
    aur_epoch_us INTEGER NOT NULL CHECK (aur_epoch_us > 0),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ivr_orphan_aur_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL REFERENCES ivr_matches(id) ON DELETE CASCADE,
    review_request_id INTEGER REFERENCES ivr_review_requests(id) ON DELETE SET NULL,
    event_type TEXT NOT NULL,
    occurred_at_epoch_us INTEGER NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data_json))
);
CREATE INDEX IF NOT EXISTS idx_ivr_orphan_history_match ON ivr_orphan_aur_history(match_id, id);
SQL);
}
