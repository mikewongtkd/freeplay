# IVR match identity

`ivr_matches.id` remains `INTEGER PRIMARY KEY AUTOINCREMENT`.
`ivr_review_requests.match_id` remains a nullable integer foreign key; other
review children continue referencing review-request IDs.

The global identity constraint is `UNIQUE(match_number, round_number)`.
Date, ring and tournament are not components. The match number is a nonempty
text string; leading zeroes are preserved (`001` differs from `1`).
Round is a non-null positive integer, so NULL cannot bypass pair uniqueness.
External IDs, when present, are unique per ring and round.

Every match save uses `INSERT ... ON CONFLICT(match_number, round_number)
DO UPDATE`. A new pair receives an autoincremented ID; an existing pair retains
its ID and updates its data. Changing the date or ring does not create another
match. A different number or round creates another row, even if the form still
contains the prior match ID. When a match moves rings, its persisted review
requests move to the same ring. No `REPLACE` deletion occurs, so foreign-key links
are preserved. Match lookup uses the requested round rather than relabelling
another round's saved record.

## Existing databases

Fresh databases use `deploy/db/schema.sql`. Existing databases with the old
`UNIQUE(ring_id, match_number)` definition or the previous digits-only CHECK
constraint need an offline table rebuild. Nonempty match labels may contain
letters, spaces and punctuation; the API trims surrounding whitespace.
Startup refuses that outdated schema rather than modifying it while recording.
No migration is automatically run against tournament data.

Stop ingestion, management workers and PHP/Apache writers. Keep them stopped
throughout migration. Preview:

```sh
php deploy/db/migrate/match-round.php /absolute/path/freeplay.sqlite
```

Apply only after checking the preview:

```sh
php deploy/db/migrate/match-round.php /absolute/path/freeplay.sqlite --apply --offline
```

The apply command creates a uniquely named consistent `VACUUM INTO` backup first.
It transactionally rebuilds only `ivr_matches`, preserves all integer IDs and the
historical autoincrement high-water mark, recreates standard indexes, and checks
integrity and all foreign keys before committing. SQLite's standard table-rebuild
procedure temporarily suspends enforcement around the rebuild, then re-enables
it; a final foreign-key violation causes rollback. Existing review references,
nullable links and review children remain unchanged.

Duplicate pairs across rings, missing rounds, empty match numbers, foreign-key
violations or unsupported custom columns/indexes/triggers cause refusal, not an
automatic merge or deletion. Resolve such conflicts explicitly before applying.
Already-current schemas are unchanged. This tool supports the existing integer-ID
schema; it refuses text-ID variants. Keep the backup until the migrated
installation is verified. Do not migrate a master archive.
