-- Additive PSSEL prototype storage. No changes to authoritative IVR match/review tables.
CREATE TABLE IF NOT EXISTS pssel_events (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    ring INTEGER,
    source_id TEXT,
    mapping_version TEXT,
    capture_id TEXT NOT NULL,
    record_sequence TEXT NOT NULL,
    event_index INTEGER NOT NULL,
    match_number TEXT,
    round_number INTEGER,
    source_match_id TEXT,
    match_episode_id TEXT,
    received_at_epoch_us TEXT NOT NULL,
    accepted_at_epoch_us TEXT NOT NULL,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pssel_events_ring_cursor ON pssel_events(ring,cursor);
CREATE INDEX IF NOT EXISTS idx_pssel_events_instance ON pssel_events(ring,match_number,source_match_id,round_number,cursor);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pssel_receipt_event ON pssel_events(capture_id,record_sequence,event_index);
CREATE INDEX IF NOT EXISTS idx_pssel_ring_receipt ON pssel_events(ring,CAST(received_at_epoch_us AS INTEGER) DESC,cursor DESC);
CREATE INDEX IF NOT EXISTS idx_pssel_episode ON pssel_events(ring,match_episode_id,capture_id);
