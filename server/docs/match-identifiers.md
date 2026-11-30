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

## Review Request card

The Matches listing and IVR Review Report also provide **Edit Match** buttons.
They reuse `public/review/includes/match-modal.php`, the same dialog markup used
by the review app. Opening an editor loads fresh match/round data; a successful
save refreshes the report with its filters preserved and shows a success toast.
Editing an existing pair preserves its tournament, status and recording boundaries.

Match Information provides an inline text match number, an integer round and the
Match details button. Committing a different match number selects round 1.
Selecting a saved number/round loads that row without overwriting it. A missing
pair is upserted immediately as a scheduled match and an information toast reports
creation; recording start remains unset until Start Round is used.
Selecting an unstarted round leaves its timeline frozen and shows Start Round.
Selecting or reloading an active round with a saved recording start shows Stop
Round instead. Live playback is not used as evidence that a round has started.
Start Round and Stop Round act without confirmation dialogs and show information
toasts after a successful save. Stop records the end time, freezes the timeline
and keeps the same match/round selected; it never advances the round. The stopped
round shows Start Round again. A subsequent start restarts that same round and
clears its previous end time. Choose another round explicitly in Match Information.

A new match defaults to Stage `Final`, retains the previous Division, and clears
officials, competitors, teams and quotas (zero). A missing later round copies the
nearest preceding saved round's details. Editing Chung or Hong competitor name
or team propagates that side's name/team to every round with the same match
number. Quotas, officials and timing remain round-specific. Competitor records
shared by unrelated matches are not modified by this propagation. Timing/lifecycle fields are not
copied. Existing rounds always load their saved details. Partial match records and
blank competitor names are allowed; there is no tournament-schema migration.

The ring-prefix check and the usual round range of 1–3 issue Bootstrap warning
toasts rather than block valid text match numbers or positive integer rounds above
3. Fractional/nonpositive rounds and empty match numbers remain invalid. Saving
the Match information dialog reports the match number in a success toast. An
active formal review must finish before switching match context.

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
