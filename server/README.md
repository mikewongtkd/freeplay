# FreePlay FPV1 Ingestion Server

Node.js/WebSocket ingestion and PHP/SQLite replay administration for FreePlay cameras. The ingest path validates FPV1, preserves 64-bit timestamps, builds GOPs without decoding, retains a bounded RAM replay window, and continuously remuxes completed GOPs into fragmented MP4 files.

## Run

Requires Node.js 20+, PHP 8+ with PDO SQLite, and npm.

```bash
cd src
npm install
npm test
npm start
```

From the repository root, serve the dashboard separately:

```bash
php -S 0.0.0.0:80 -t public
```

Cameras connect to `ws://SERVER_IP:9000`. Node endpoints include `GET /health`, `GET /api/live`, and the versioned IVR media API under `/api/ivr/v1`. PHP APIs live under `/api/*.php`.

For the first IVR media milestone, request a single-camera manifest with `GET /api/ivr/v1/replay?ring=1&camera=1&timeEpochUs=<epoch-us>&beforeSeconds=5&afterSeconds=5`. The response contains opaque fMP4 initialization and fragment URLs suitable for Chrome Media Source Extensions. It resolves both the bounded live RAM cache and indexed disk recordings without exposing storage paths. `GET /api/ivr/v1/capabilities` describes the currently implemented production features.

## Ingestion validation

Open `http://SERVER_IP:80/tests/` for the test-suite index, then select **Ingestion Tests**. The ingestion report provides protocol, codec/GOP, timing, recording, replay/cache, resilience, synchronization, endurance, backpressure, and capacity tests. Automatic tests use production parsers and indexes; live tests observe the real ingest event stream.

Fault-injection, backpressure, and capacity controls are disabled by default. Explicitly enable them only on a test server:

```bash
FREEPLAY_TEST_MODE=1 npm start
```

Test API routes are under `/api/tests`, including run, stop, evaluate, operator action, live status, historical runs, and JSON results. Long-running state belongs to the Node process and completed results are retained in SQLite.

## FPV1

The first frame must be the version-1 `freeplay-ingest` JSON `hello` described in [ingestion protocol](docs/ingestion/ingestion-protocol.md). Accepted clients receive `hello_ack` followed by `request_keyframe`. Binary messages contain the exact 32-byte, big-endian `FPV1` header followed by the declared H.264 payload. Video before registration, malformed frames, unsupported clients, and duplicate stream ownership are rejected.

## Configuration

The Node server reads `fpConf.port`, `fpConf.db`, and `fpConf.videoDir` from `src/config.json` at startup. Ingestion defaults are stored in SQLite's `configuration` table. Environment overrides include `FREEPLAY_RAM_REPLAY_SECONDS` and `FREEPLAY_FILE_SECONDS`.

If `src/config.json` is missing at startup, the Node server copies `src/config-default.json` into place. For read-only deployments, including the supplied systemd service, place `src/config.json` alongside `src/freeplay.js` before starting the service.

The schema is applied idempotently. Startup adds missing protocol-era columns to the original prototype database without deleting data. Back up `data/freeplay.sqlite` before a production upgrade.

Recordings are placed under `data/video/YYYY-MM-DD/ringNN/camN/`. No decoding, transcoding, or permanent ffmpeg process is used.

### Ingestion timezone

Set `fpConf.timezone` in `src/config.json` to an IANA timezone, for example
`America/Los_Angeles`. If omitted, ingestion uses the value in
`src/config-default.json` (currently `America/Los_Angeles`). Invalid timezone
values fail startup before recording begins. Restart ingestion after changing it.

Server-generated ingestion timestamps are ISO 8601 strings with the applicable
UTC offset, including DST. Video paths use local `YYYY-MM-DD/ringNN/camN/HH-MM-SS.mp4`
values in that timezone; repeated local times use the existing numeric collision
suffix. Epoch microseconds, stream PTS and replay timing remain unchanged. Existing
records and video folders are not rewritten or renamed. Older folders retain
the timezone used when recorded; folder dates alone cannot establish membership
when the configured timezone has changed. Archive Data labels and previews use
the current configured timezone and timezone-aware day boundaries.

## Network Management

Open **Network Management** in the navigation menu for server/worker status and per-ring camera/laptop latency checks. Laptops are detected when they open the review app. See [network-management.md](docs/network-management.md) for discovery, optional address overrides, and ping requirements.


### Simulated camera preparation

Camera simulation is under development. Configuration validation, read-only media inventory, dashboard diagnostics and real-camera rejection are available; simulated playback and training writes are intentionally gated pending curated footage inspection and provenance support. PSS event simulation is deferred. See [implementation status and setup](docs/simulated-cameras-implementation.md) and the [design specification](docs/simulated-cameras.md).
