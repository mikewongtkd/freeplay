# FreePlay Simulated Cameras Feature

## Objective

Implement an optional FreePlay `simulated-cameras` mode for development and IVR operator training. Emulate the observable behavior of live camera tablets using curated prerecorded match footage, without transmitting any video stream to the ingestion server. Preserve the existing `live-cameras` behavior when simulation is disabled. This is not a synthetic network-ingestion load generator; do not implement one as part of this project.

## 1. Repository discovery

Before editing, inspect the current repository and identify the actual configuration loader, ingestion protocol and camera registry, SQLite schema and migrations, media path/index and replay APIs, PHP IVR dashboard, round lifecycle and PSSEL integration. Inspect the real directory structure, filenames, codecs, timestamps and durations under `data/simulated`. Do not invent a file naming convention or assume the footage is already in the exact container format required by replay. Report findings, proposed files to change, and any unresolved decisions. Ask for clarification before implementing behavior that conflicts with the requirements below. Keep changes narrowly scoped and reuse existing APIs and UI components.

## 2. Configuration and mode selection

Support this optional configuration in `config.json` (valid JSON; merge into existing configuration rather than replacing it):

```json
{
  "fpConf": {
    "simulate": {
      "cameras": "match-sim-01",
      "pssel": {
        "enabled": true,
        "port": {
          "intake": 6000,
          "http": 6001
        }
      }
    }
  }
}
```

- Missing or null `fpConf.simulate`, or missing or null `fpConf.simulate.cameras`: use `live-cameras`, with existing tablet ingestion unchanged.
- A nonempty string selects a directory immediately under `data/simulated` for every ring.
- A nonempty array of nonempty strings selects a directory per ring using `i = (ring.num - 1) % array.length`, where `ring.num` is the actual positive, one-based ring number, not the position in a sorted list. For `["match-sim-01", "match-sim-02", "match-sim-03"]`, rings 1–6 use 01, 02, 03, 01, 02, 03 respectively.
- Validate every configured entry, including entries not currently assigned to a ring. Missing directories, empty arrays, invalid types, malformed footage and inaccessible paths must produce a clear error alert notification in the IVR ring dashboard, identifying the configuration key, offending value and affected ring(s), where applicable. Never silently fall back to live cameras on invalid simulation configuration. Unaffected rings may operate if safely isolated; report global configuration errors visibly.
- Resolve paths against the repository/deployment's configured simulated media root, including container mount mappings. Reject absolute paths, traversal and symlink escapes. Do not hard-code the three example match names or machine-specific paths.
- When `simulate.pssel.enabled` is true in simulated-camera mode, enable the PSS event simulation described in Section 5A. Send protocol-compliant PSS messages over TCP to the existing PSSEL intake (configured port 6000 in the example); retrieve events through the existing PSSEL HTTP interface (port 6001 in the example). Resolve host/address using existing deployment configuration. Do not create duplicate listeners or bypass PSSEL persistence/retrieval. When disabled or absent, do not generate synthetic PSS events; preserve existing real PSSEL behavior. Both manual and incoming PSSEL round-start events must work in simulated-camera mode.

## 3. Data-driven simulated footage catalog

Existing examples are `match-sim-01`, `match-sim-02`, and `match-sim-03`. Each has three camera streams, organized by round and camera number, in small video files (one minute or less), with filenames/timestamps starting at `00-00-00` (zero offset). More matches will be added later.

Implement a reusable simulated video management module that discovers available matches, rounds, cameras and ordered segments by inspecting the filesystem. Derive offsets from actual filename conventions and durations from media metadata as needed. Validate the three expected camera streams, round availability, segment order, overlaps, gaps, and decodability; report problems without modifying curated source media. Do not assume all segments are exactly 60 seconds or that every camera has identical duration. Cache the catalog sensibly; document when it refreshes. Use bounded metadata probing and avoid scanning or decoding the entire collection on each replay request.

## 4. Camera emulation and media access

Provide simulated camera identities and the observable connection/availability, ring assignment, metadata and replay behavior expected by the existing IVR application. Use the existing camera numbering and UI conventions. No tablet, WebSocket video sender, network video upload, or ingestion of prerecorded frames is required. Control/status events may use existing interfaces or internal adapters as appropriate. Do not fabricate transport quality statistics that imply real network capture; clearly distinguish simulated values.

Prefer an internal media provider/adapter that reuses existing replay APIs and serves curated files directly or indexes them by reference. If existing APIs require GOP/file metadata, derive it from the actual footage and populate only necessary simulated records; never invent byte offsets, keyframes or codec configurations. Use existing remux/fragment mechanisms where needed, without duplicating or rewriting source files. Do not copy the entire curated dataset into live recording directories. Keep the browser-facing replay contract compatible with existing live mode.

Each ring must have independent simulation state even when several rings share the same source match. Three cameras within a ring share one logical round clock and synchronized offset mapping. Maintain a mapping between round-relative media offsets and the application timeline/epoch timestamps, including multiple rounds and repeated use of a match. Historical replay must resolve the correct round and instance rather than accidentally selecting a later reuse of the same source.

## 5. Live view and round lifecycle

- When the user selects **Go Live**, retrieve and display a single frame for each displayed camera, rather than continuously streaming live frames. Treat the camera feeds as live for the existing IVR controls and state semantics. Avoid continuous polling or repeated decoding merely to refresh the still image.
- When a round starts, either manually or through an incoming PSSEL message, start playback of the selected round at offset zero (`00-00-00`) on all three cameras. Route both triggers through the same round lifecycle logic; duplicate start messages for the same round must not inadvertently restart playback.
- Preserve existing review workflow, timeline, request/AUR markers, camera selection, seeking, speed changes, frame stepping and synchronized replay wherever supported by the existing application. Use the simulated logical capture clock to determine available replay coverage; do not expose future footage through ordinary live/replay controls before its simulated capture time.
- Frame retrieval is defined per camera and round: requests before offset zero return the first decodable frame as a still; requests after the end of the footage return the last decodable frame as a still. Requests while the review timeline is paused return the frame at the current timeline timestamp as a still (using the same frame-selection convention as existing replay). At exact boundaries use the first/last available frame as appropriate. These rules apply to Go Live and replay requests; do not continuously stream or loop a boundary still. Interior missing segments remain unavailable rather than being silently clamped to unrelated frames.
- Go Live before round start shows the first frame; during a round it retrieves a single frame at the current simulated capture offset. Explicit round start begins synchronized playback at zero. Preserve existing pause/resume/stop and round-selection semantics. Distinguish review timeline pause from the simulated capture/round clock; pausing replay must not itself pause a live round. Keep ordinary replay within simulated capture coverage, except for the explicit boundary-still behavior above. Do not treat an arbitrary seek or boundary still as a new live observation for PSS event emission.
- Handle missing segments or cameras with existing unavailable-video UI semantics and clear diagnostics; never substitute unrelated footage silently.

## 5A. Simulated PSS events through PSSEL

Currently the IVR Review System, the Ingestion server, and the PSSEL intake server are being developed in another git fork. Additionally, the match videos have not yet been curated. While these milestones are progressing, simply review this section and do not act on them. When the PSSEL subsystem of FreePlay is further developed, the branches will be merged and then you will be asked to implement this section. Also suspend all acceptance tests related to PSSEL until you are asked to implement simulated PSS events.

The IVR Review System shall simulate PSS events associated with curated match footage. On first live viewing of the frame at a PSS event's round-relative time offset, send the corresponding PSS event message to the PSSEL server intake via TCP. On subsequent viewings (including IVR replay), retrieve the already recorded event using the existing PSSEL event retrieval interface and render the normal timeline annotation. Do not resend events on replay, seek, reverse playback, repeated still requests, camera switching or browser refresh.

- If a curated match directory (e.g. `match-sim-01`) contains `pss-events.json` and PSS simulation is enabled then the IVR Review System shall simulate PSS events. Discover the PSS event data alongside the footage; do not hard-code event schedules. Inspect the existing PSSEL specifications and implementation for the actual TCP framing, message fields, adapter selection, identifiers and HTTP retrieval contract. Do not invent a wire format or infer scoring events from video pixels.
- The file shall contain PSS metadata (including `adapter`, e.g. `daedo-gen3-fop`), curation metadata (including `author` and `date-created`, with room for additional metadata), and an array of events, each containing a time offset and a `message` JSON object holding the actual PSS event data. Proposed concrete file convention, subject to confirmation during discovery: top-level `pss`, `curation`, and `events` objects/array; each event has `round`, `offset_ms` (nonnegative integer milliseconds relative to that round's zero), and `message`. Explicit round identification avoids ambiguity when offsets reset between rounds. Example structure (empty event array intentionally avoids inventing protocol payloads):

  ```json
  {
    "pss": { "adapter": "daedo-gen3-fop" },
    "curation": { "author": "Mike Wong", "date-created": "2027/1/1" },
    "events": []
  }
  ```

  Each populated event must carry the real curated PSS JSON payload, not a normalized timeline annotation. Preserve unknown metadata and the original message fields; adapt ring/match identifiers and timestamps only as required by the existing protocol for the simulated instance. Validate file syntax, adapter, round references, offsets and payloads against the actual contract; report missing/invalid files in the dashboard when PSS simulation is enabled. Do not prevent camera-only simulation when PSS simulation is disabled. Document the final file format and provide a fixture using actual supported message examples from the repository.

- Use one authoritative event scheduler per ring and match/round instance, shared by all three cameras and all clients. Associate each curated event with a stable identity within that instance, including an ordinal for multiple events at the same offset. Track delivery state server-side or in an equivalent shared authoritative component; never rely solely on browser memory or per-camera callbacks. Persist simulation-owned state with simulated provenance if needed to survive refresh/reconnect.
- Trigger events on the first forward live presentation reaching or crossing their offset, not on exact floating-point equality or every decoded frame. Process all crossed events in deterministic offset/order sequence, including offset zero on round start where applicable. A dropped display frame or coarse playback tick must not silently lose an event. Ordinary replay navigation must not advance the live event-emission cursor. A paused review timeline must not re-emit events; preserve the existing distinction between live round progression and replay pause. Clarify behavior when no live viewer is present or a live view jumps forward before implementing if the existing architecture does not settle it.
- Map offsets to the same application timeline/epoch clock used by the simulated cameras. Use the actual protocol's timestamp semantics and preserve ring/round identity. Subsequent replay must retrieve the recorded PSSEL events and display normal annotations at the correct timestamps; do not inject annotations directly as a substitute for TCP intake and HTTP retrieval.
- Prevent feedback loops: an incoming PSSEL round-start message may start the simulated round, but its resulting state change must not endlessly re-emit the same round-start event. Define event ownership and deduplication using existing protocol capabilities. Duplicate round-start notifications must not reset the event ledger. A deliberately new match/round instance may emit its own events anew.
- Use the existing TCP intake transport and its existing behavior only. Attempt each scheduled event once per simulated round instance; the shared emission ledger prevents repeated viewing from triggering another attempt, not a guarantee of delivery. On transmission failure, report/log the failure using existing mechanisms and continue the curated schedule where possible. Do not add retries, retransmission queues, acknowledgment protocols, delivery recovery, missing-event synthesis, or new state reconciliation logic. Do not resend failed events on replay or reconnect. Preserve any recovery or state inference already implemented in PSSEL unchanged. The original UDP protocol may have been broadcast-only, but this is not established; do not infer or emulate undocumented transport behavior. Overlapping information in subsequent status messages may allow existing PSSEL logic to infer state; pass those messages normally and do not manufacture missing messages. Do not fabricate successful annotations when PSSEL is unavailable.
- Ensure simulated PSSEL records, including those persisted by PSSEL itself, can be distinguished from real competition records and safely hard-deleted. Inspect the PSSEL storage and provenance contract; if it cannot safely isolate simulated writes, report the blocker and propose a compatible change or isolated training store before enabling transmission. Never send training events to a production scoring system or contaminate real tournament records.

## 6. Database provenance and hard-delete cleanup

All database records created by simulated cameras or attributable to simulated training activity must be marked `simulated` so they can be permanently removed after training/development. Inspect every write path, including indirect IVR/PSSEL writes, and document ownership. The current schema includes camera/session/codec/statistics/files/GOP/events, configuration/testing and IVR tournament/ring/competitor/match/review tables; verify the actual current schema rather than assuming this list is exhaustive.

Implement a backward-compatible migration and update canonical schema/documentation. Prefer a `simulated INTEGER NOT NULL DEFAULT 0 CHECK (simulated IN (0,1))` provenance column on each relevant persisted table, including junction tables where simulation creates rows. Existing rows remain non-simulated. Add a simulation run identifier if necessary to distinguish repeated training sessions and enable safe cleanup. Do not mark shared real records as simulated or reuse live camera identities in a way that mutates live records. Ensure provenance propagates across all derived records; do not tag unrelated global configuration or preexisting records simply because simulation is enabled.

Provide an explicit administrative cleanup action (and a testable backend/CLI equivalent if consistent with repository conventions). Show a dry-run count by table and require confirmation before hard deletion. Stop/quiesce simulation and its writes first. Use a transaction, foreign-key enforcement, and dependency-aware deletion order; account for restrictive and cascading relationships. Refuse cleanup if a non-simulated record depends on a simulated record in a way that would delete or modify real data. Verify no targeted simulated rows remain and run foreign-key checks before commit. Roll back on failure. Never delete live recordings, shared real records, or curated files under `data/simulated`; remove only explicitly owned disposable simulation artifacts if any. Do not automatically purge data on mode change or application startup. Keep cleanup accessible after simulation is disabled. Document any records intentionally retained, such as administrative audit entries outside tournament data.

## 7. UI and operational safeguards

Show a clear simulated-camera mode indicator on the IVR ring dashboard, including selected match source and current round where useful. Use existing Bootstrap/jQuery/PHP conventions and alert notification mechanisms. Surface invalid configuration and unavailable media without crashing the dashboard. In simulated-camera mode, reject real tablet connections at the ingestion server before registration, session creation or media writes. Display a toast notification in the IVR ring dashboard identifying the rejected connection/ring when known and explaining that simulated-camera mode is enabled. Use existing notification mechanisms and rate-limit repeated reconnect toasts. Return a protocol-compatible rejection to the tablet where supported. Do not silently accept real cameras or allow them to overwrite simulated identities. Preserve normal acceptance in live-camera mode. Mode transitions must not interrupt or overwrite real recordings silently. Preserve normal startup, live camera ingestion and replay when simulation is absent or disabled. Document whether configuration changes require a restart.

## 8. Implementation sequence

1. Inspect repository and footage; present findings and proposed decisions, especially media format, the specified `pss-events.json` format, TCP/HTTP contracts, one-attempt event emission state and database provenance. The boundary-frame and real-camera rejection rules are settled requirements; obtain approval only for genuinely unresolved behavior.
2. Implement configuration validation and filesystem catalog with unit tests.
3. Implement simulated camera registry/media provider and round clock, using existing replay interfaces.
4. Integrate manual and PSSEL round events, real-camera rejection/toasts, and the curated PSS event scheduler with actual TCP intake and HTTP retrieval. Ensure provenance safeguards are implemented before any simulated writes or PSS transmission.
5. Implement provenance migration and safe hard-delete workflow; ensure provenance is present before any simulated data can be persisted.
6. Run integration and regression tests; update schema documentation, configuration examples and developer/training instructions. Report changed files, migration effects, tests and remaining limitations.

Do not make unrelated UI redesigns, TTP changes, archive management changes, or synthetic network load-testing changes. Follow repository conventions and existing test framework. Do not commit or push without explicit authorization.

## 9. Acceptance tests

- Missing/null simulation configuration and missing/null cameras key preserve normal live behavior.
- Scalar selection works for all rings; array selection cycles correctly for rings 1–6 and nonconsecutive ring numbers; adding a valid match folder requires no code changes.
- Invalid scalar/array entries, empty array, path traversal, missing folders and malformed/missing footage produce dashboard alerts and no silent live fallback.
- Three simulated cameras appear with expected identity and availability; no video packets are sent to the ingestion server and no live recording copies are created.
- Go Live retrieves one still per displayed camera; manual and PSSEL round starts begin at zero, with synchronized cameras and independent rings. Duplicate events, pause/resume, next round, segment boundaries, end of footage and repeated matches follow the specified rules.
- Replay seeks across segment boundaries, review controls and timeline markers work with simulated timestamps; future coverage and missing media are handled correctly.
- Requests at negative offsets return the first frame; requests beyond each camera’s duration return its last frame; paused requests return a still at the selected timestamp. Verify exact endpoints, different camera durations, repeated still requests and interior missing segments.
- Real tablet connections in simulated mode are rejected before any camera/session/media writes, with a dashboard toast; reconnect attempts do not flood the UI. Live mode accepts normal tablets.
- With PSSEL simulation enabled, first forward live presentation crossing a curated event offset sends the correct TCP message; actual PSSEL HTTP retrieval returns the event and the normal timeline annotates it. Verify offset zero, multiple events at one offset, skipped frames, three camera views, multiple clients, refresh, replay, reverse, pause, seeks, independent rings, duplicate round starts and intentional new round instances. Verify no duplicate emission on subsequent viewing, no feedback loop, and visible failure behavior for unavailable PSSEL. Verify failed sends are not retried or replayed on reconnect, subsequent curated messages continue normally, and no new recovery or state inference is introduced. Validate missing/malformed `pss-events.json`, adapter metadata, round-relative offsets, and preservation of actual JSON payloads. Test disabled/missing PSSEL configuration and preservation of real PSSEL behavior.
- Verify simulated PSSEL persistence and cleanup, including mixed real/simulated records; do not enable transmission if safe isolation is unverified.
- Migration preserves existing data and is repeatable. Every simulation-owned persisted record has provenance. Mixed live/simulated fixture proves cleanup removes simulated records only, respects foreign keys, leaves source footage byte-for-byte unchanged, and rolls back safely on failure.
- Existing live camera ingestion and replay regression tests pass. Verify operation on supported Raspberry Pi and macOS/container environments where available; explicitly report untested environments.

## Deliverables

Working `simulated-cameras` feature integrated into FreePlay, automated tests, additive schema migration and updated schema reference, sample configuration, and concise operator/developer documentation explaining setup, footage discovery, mode behavior, PSSEL integration, troubleshooting and cleanup. Include a final implementation report with evidence of tests actually run; distinguish proposed behavior from verified results.
