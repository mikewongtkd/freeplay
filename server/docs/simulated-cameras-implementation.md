# Simulated cameras: implementation status

## Discovery (December 31, 2026)

The checked-out server uses `src/freeplay.js` and `src/config.json`, defaulted from `src/config-default.json`. `dataDir` currently resolves to `/data`; neither `/data` nor repository `data/simulated` exists in this workspace. No curated filename, round/camera directory convention, container, codec, timestamp origin, duration, or keyframe layout could be verified. The three example match names are specification examples, not discovered footage. The footage owner confirmed that the data is not ready and will provide it in a later request. Do not enable operator training yet.

The ingestion protocol is a WebSocket JSON hello followed by FPV1 binary frames. Camera identities are `ringN_camN`; registration/session writes happen immediately after hello validation. The live recorder writes fragmented MP4 with actual codec configuration and GOP byte ranges. `src/replay-service.js` builds MSE manifests using those codec/GOP records, RAM replay, and tokenized fragments. A regular MP4 cannot simply be substituted for an indexed fragment. The browser uses `media-controller.js`/`mcv-live-controller.js`, and manual lifecycle uses `round-controller.js`. PHP match/review persistence is independent of Node ingestion. This checkout's `freeplay.js` does not integrate the separate PSSEL intake service. PSS simulation and its acceptance tests are deferred by instruction.

## Implemented preparation features

- `src/simulation/config.js`: live vs simulation selection, strict child directory names, scalar/all-ring selection and array selection by actual one-based ring number. Missing/null selection preserves live mode. Invalid selected configuration remains simulation mode, never silently live.
- `src/simulation/catalog.js`: read-only directory discovery and bounded metadata inventory of every valid configured source, including currently unassigned sources. Reports missing/inaccessible directories, symlink escapes, empty footage, malformed metadata and unavailable probes. Paths remain unassigned; no assumed round/camera/segment naming is introduced.
- `src/simulation/service.js`: preflight diagnostics, ring selection, bounded/rate-limited real-camera rejection notifications using an SSE control channel. It sends no video or PSS messages.
- Node rejects real tablet hellos before registration/session/media writes when simulation is selected, including invalid selections. It returns `hello_ack` with `accepted:false`, reason `simulated_camera_mode`, then closes with code 1008. Ring-scoped reconnect notifications are limited to one per ten seconds; a recent rejection is available to newly opened dashboards.
- IVR shows a simulated-camera preparation banner, global configuration/source errors, the selected source and ring, and camera rejection toasts. Review controller initialization is stopped. PHP database access (including automatic schema writes) through the IVR API is blocked in this phase. Node simulation mode blocks live replay and media APIs, so it cannot show unrelated real footage as training data.
- Live mode keeps its existing camera registration and replay paths. Configuration is read at process startup; restart Node and reload the browser after changes. PHP reads the current shared config for each request. Stop services before changing modes, as existing real recordings must not be interrupted implicitly.

## Configuration and inspection

Merge into `fpConf` rather than replacing existing values:

```json
{
  "simulate": {"cameras": ["match-sim-01", "match-sim-02"]},
  "simulatedMediaRoot": "/data/simulated",
  "simulatedFfprobe": "ffprobe"
}
```

`simulatedMediaRoot` defaults to `<fpConf.dataDir>/simulated`. Relative overrides resolve against the directory containing `config.json`. Mount that directory read-only in containers. `simulatedFfprobe` is an optional executable path. Install FFprobe alongside FFmpeg using your existing deployment tooling. Each source must be an immediate child; absolute source names, traversal, empty selections, control characters and escaped symlinks are rejected. Nested symlinks are deliberately rejected. Real directories inside the configured root are inspected read-only. Sources are limited to 256 entries.

Run `node src/simulation/inspect.js` for a JSON report without starting ingestion or accessing the database. `FREEPLAY_CONFIG=/path/config.json` selects a mounted configuration for this CLI; it does not change the existing ingestion configuration loader. The CLI returns nonzero for preparation/configuration/media errors. Its report includes the resolved media root, source-relative filenames and probed metadata; retain it to establish the actual media mapping. Node diagnostics are available at `GET /api/ivr/v1/simulation?ring=1`; the browser also opens `/api/ivr/v1/simulation/events?ring=1` for control notifications, not video polling.

The catalog serializes inspection/probes, coalesces repeated source inspections through a 60-second per-source cache, and bounds directory depth (8), entries (10,000), video files (2,048), probe output (64 KiB), individual probe time (5 seconds), and per-source inspection budget (30 seconds). `discover()` lists immediate match directories; startup inspects configured selections only. Restart to force a fresh preflight after curation changes. Metadata probes do not decode or certify whole-file decodability; that is explicitly reported. No catalog, video, thumbnail, match, or training state is persisted.

## Remaining work and provenance gate

The next step requires access to actual curated footage. Inspect it, establish round/camera/segment naming, validate duration/offset/gap/overlap/decodability behavior and implement the replay provider against real containers. Still outstanding: simulated camera availability, synchronized/independent logical clocks, persisted repeat-instance mapping, single-frame Go Live, boundary and paused stills, coverage limits, and common manual/incoming round lifecycle behavior. Do not interpret the preparation banner as a working camera simulator.

Database migration and hard-delete cleanup remain deferred until simulated write ownership is implemented. Current write paths are: ingestion camera/session/codec/statistics/file/GOP records; PHP match writes to tournaments, rings, competitors and matches; camera configuration writes to cameras and ring-camera junctions; review writes to requests, decisions, annotations, audit events and orphan AUR/history. Configuration/test tables and management audit/storage are separate ownership concerns. Existing shared default tournaments, unique match-number/round pairs and `ringN_camN` identities cannot safely be reused as simulated records. Merely adding a `simulated` column would not protect existing rows from upserts or propagate provenance. Implement isolated training identities/storage and audited propagation before lifting the current write gate, then add the additive schema migration and transactional dry-run/confirmed cleanup specified in the design. No simulated rows currently exist as a consequence of this implementation, so no cleanup action or schema migration is installed prematurely.

PSS event emission, TCP scheduling, event ledgers, retrieval, PSSEL provenance, and PSS-specific tests are intentionally unimplemented. Even `simulate.pssel.enabled=true` does not transmit anything. Real PSSEL implementations are unchanged.

## Validation scope

Automated tests cover selection/ring mapping, invalid configuration, directory and symlink safeguards, bounded inventory/caching, malformed metadata, PHP write gating, diagnostic notification throttling, and ingestion rejection/replay isolation with temporary fixtures. Generated silent test video can verify metadata probing without standing in for curated footage. These are preparation tests, not end-to-end simulated playback acceptance. Real curated media, Raspberry Pi deployment and browser training behavior remain unverified.

### Checks run

54 tests passed across the new preparation/ingestion tests and existing protocol, recorder, replay, round actions, client rendering, workflow, match migration/upsert and orphan-AUR suites. PHP syntax checks, JavaScript syntax checks and `git diff --check` passed. FFprobe inspected a generated silent H.264 fixture successfully. The installed `better-sqlite3` binary is not loadable on this Mac; the isolated ingestion tests use a temporary `node:sqlite` compatibility adapter, not the native production addon. Existing PHP migration tests required a temporary include-path adjustment for their preexisting relative include. No production database/configuration or curated media was modified by testing. No browser visual verification, Raspberry Pi/container deployment, native-addon integration, actual curated playback, or simulated PSS acceptance testing was performed.
