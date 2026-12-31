# PSSEL server prototype

A general TCP/UDP listener with source-isolated adapters, a durable raw-record outbox, and authenticated delivery to FreePlay's ingestion server. The first adapter is `adapter/daedo-gen3-fop.js`, extending `adapter/base.js`. It recognizes the WT semicolon message family; that family is not a unique Daedo hardware fingerprint. Adapter identification uses the first recognized complete record, and remains fixed for the source/capture. Equal adapter identification scores are rejected unless an adapter is explicitly configured.

## Module responsibilities

- `server.js` is the separately launched TCP/UDP receiver on port 6000. It identifies adapters, normalizes source records and forwards them through the durable outbox.
- `service.js` runs inside ingestion, loaded by `src/freeplay.js`. It handles PSSEL HTTP intake, validation/authentication, history/status and coordination with the stream and database worker.
- `stream.js` distributes live events over SSE, validates browser tickets, retains reconnect cursors and bounds client buffers.
- `worker.js` is a worker thread started by `service.js`, with its own SQLite connection for persistence, deduplication and history queries. It is not a separately launched server.

## Browser settings

Choose **PSSEL settings** in the Dashboard navigation menu, or open `/pssel/index.php`. The form uses General, Network, Message Format, Message Limits, PSS laptop bindings and SSE stream limits nav pills. The shared Save button applies all categories; invalid fields open their category before validation is shown. The form reads `config.json` (respecting `FREEPLAY_CONFIG`) and falls back to neighboring or bundled `config-default.json` values and the service defaults. It saves only PSSEL settings, preserving unrelated configuration and unknown extension values. Adapter options come from installed filenames, excluding `base`. Discovery first checks `pssel/adapter/` beside the active config, then `fpConf.root` (relative to the config directory), the repository layout and standard `/usr/local/freeplay` layouts. This supports Docker mounting `src/` directly at `/usr/local/freeplay`. The PHP container must be able to read those files; input format options match the receiver's supported profiles. Boolean settings use switches.

The page requires the existing `fpConf.adminPass` password when configured and protects saves with a CSRF token and a configuration-revision check. With a blank administrator password, it follows FreePlay's no-password policy and shows a warning that anyone who can reach the page can change settings. Set an administrator password or restrict network access accordingly.

The read-only token field displays 32 asterisks when a token exists. Show and Copy retrieve the saved secret only on demand. Generate creates a 32-byte cryptographically random secret encoded as 64 hex characters; Regenerate requires confirmation. The new token is staged until Save. Opening the page does not generate or replace a token, and saved secrets are not embedded in the initial form. Saving without a token generates one automatically; otherwise, saving without a replacement retains the existing token. Secure generation itself adds no significant security hazard. The secret stays in config.json and must be shared by ingestion and the receiver.

PHP must be able to read the defaults and read/write config.json and its containing directory. Updates use a lock, revision check and atomic replacement. For Docker, mount the configuration directory writable; an individual bind-mounted or read-only config file may prevent atomic replacement. Preserve permissions that let both services read the saved configuration. Restart ingestion and the separate PSSEL receiver after saving; this page does not restart processes or change a running source assignment. The laptop-binding editor is administrator configuration, not the proposed PSS operator self-registration workflow.

## Receiver health endpoint

The standalone receiver serves `GET /health` on `fpConf.pssel.healthHost` (default `127.0.0.1`) and `healthPort` (default `6001`). Port 6000 remains dedicated to raw PSS traffic. Configure the health address and port in the settings page's Network category, then restart the receiver. A health bind failure aborts startup and releases the source listeners.

The endpoint returns JSON identifying `service: "pssel"`, `ok`, `status`, reason codes, uptime, enabled/listening TCP and UDP states, last record receipt time, and delivery statistics: pending records, retrying records, cumulative retries, quarantined records, delivered events, and last successful delivery time. Timestamps are UTC ISO 8601. It returns HTTP 200 when healthy or 503 when degraded; unsupported methods return 405 and unknown paths return 404. Shutdown closes the health listener with the receiver.

Idle input and no previous deliveries are healthy. Degradation means a configured listener failed, the outbox is closed/full, delivery is retrying, or quarantine requires inspection. Successful retries restore delivery health; historical retry totals alone do not imply degradation. Existing quarantined JSON records are counted at startup; inspect and resolve them, then restart to refresh that count. Health requests read memory only and make no database, disk, or ingestion probes. They do not guarantee future delivery or test ingestion connectivity while idle. No tokens, competitor details, raw records, source addresses, or downstream error text are returned.

For a local installation, try `curl http://127.0.0.1:6001/health`. In separate Docker containers, bind the health listener to `0.0.0.0` on the private service network and set `FREEPLAY_PSSEL_HOST` in PHP to the receiver's service hostname. For wildcard health binds, PHP otherwise uses the host from `FREEPLAY_NODE_URL` or loopback. A loopback health bind is reachable only within the receiver's own host/container. Do not publish the unauthenticated health port to the public network. Network Management now uses this endpoint, including for UDP-only receivers; refresh the page to update status.

## Requirements and startup

PSSEL and its ingestion persistence worker require **Node.js 22.13 or newer** (`node:sqlite`). The standalone PSSEL listener has no npm dependencies. The ingestion server retains its existing `src` dependencies. Install the complete server tree, including `src/pssel/` and `deploy/db/pssel.sql`.

Merge the following `pssel` block into `fpConf` in **`src/config.json`**; preserve your existing database/video/timezone settings. Defaults are in `src/config-default.json`. Both processes read the same configuration file at startup.

```json
{
  "pssel": {
    "enabled": true,
    "host": "0.0.0.0",
    "port": 6000,
    "tcp": true,
    "udp": true,
    "inputProfile": "auto",
    "adapter": "daedo-gen3-fop",
    "ingestionUrl": "http://127.0.0.1:9000/api/ivr/v1/pssel/events",
    "token": "replace-with-the-same-private-service-token",
    "outboxPath": "var",
    "maxPending": 10000,
    "intakeMaxPending": 256,
    "bindings": [
      {"sourceId":"pss-ring-1","address":"192.168.1.21","ring":1,"mappingVersion":"1"}
    ]
  }
}
```

The example IP must be replaced with the **Windows PSS computer's address**, not the reviewer Chromebook's. For local replay use `127.0.0.1`. Bindings are a prototype substitute for the proposed PHP registration workflow; no browser registration has been added. Restart both processes after edits. There can be one current binding per IP/ring. To change an assignment, retain the previous binding with `current:false` and add a new version. Intake accepts historical versions for old queued events; the listener uses only the current binding. Do not reuse versions or relabel pending records.

`ingestionUrl` defaults to loopback and `fpConf.port` (normally 9000). Across Docker containers, use the ingestion service name on their shared network rather than container-local loopback. Expose **both TCP and UDP** port 6000 when both are enabled. Mount the same config into both services, mount the ingestion database where configured, and give the adapter a persistent writable outbox directory. `outboxPath` is relative to `src/pssel/` unless absolute; `/data/pssel-outbox` is useful for UNIX deployments where the installation directory is read-only. The PHP server continues to serve the existing UI independently; the adapter does not contact PHP on each message.

From the server directory:

```sh
cd src
npm start
```

In another terminal, from the server directory:

```sh
node src/pssel/server.js
```

Alternatively, `npm run pssel` from `src/`. Stop with SIGINT or SIGTERM. Undelivered records remain in the outbox and retry after restart. Existing configuration files are not automatically overwritten with new defaults. PSSEL is disabled by default and refuses to run enabled without a nonempty token.

## Input formats

TCP and UDP may listen on the same numeric port. A new adapter instance and context belongs to each TCP connection or UDP source IP/port; different peers never share match/round state. UDP source contexts expire after five idle minutes by default. TCP peers have the same idle timeout.

- Native TCP text: semicolon payloads terminated by LF or CRLF. Split/coalesced reads and split UTF-8 are buffered correctly. A final semicolon alone cannot frame a multi-group TCP stream. Confirm the sender's actual framing before tournament use.
- Native UDP: each datagram is one complete semicolon payload, with an optional CRLF suffix. No concatenation across datagrams; delivery/order is not guaranteed.
- Capture NDJSON: each line contains `MessageType`, `data.encoding`, `data.payload`, and `data.bytes`, as in the supplied logs. The wrapper byte count is validated. It is a capture/replay format, not presumed WT native wire data.

With `inputProfile:"auto"`, the first complete TCP line chooses capture JSON if its first non-whitespace character is `{`, otherwise native text. It locks that framing for the connection; no midstream switching. To commission a known sender, explicitly choose `tcp_text` or `wrapper_ndjson`. UDP independently identifies wrapper datagrams or native text. The payload's `MessageType:"UDP"` does not choose transport. An unknown/ambiguous first protocol record is retained as a diagnostic; a later recognized record can establish an adapter.

Example native sends after configuring the local binding:

```sh
printf 'hl2;31;\r\n' | nc -w 1 127.0.0.1 6000
printf 'hl1;99;' | nc -u -w 1 127.0.0.1 6000
```

To replay fixtures on TCP:

```sh
nc -w 1 127.0.0.1 6000 < src/pssel/test/fixtures/log02.ndjson
```

## Normalization and persistence

The adapter parses every message in both supplied captures, plus WT injury/IVR schemas. It preserves accurate hit levels, named metadata/thresholds, GUID/load-episode identity, clocks, base awards, absolute scores, penalties, results/statistics, and source announcements. Technical head bonus **+3** appears as a snapshot-only adjustment in C2. Matrix/current snapshots reconcile once. Malformed input produces diagnostics without corrupting the prior parser state. Match/court disagreements are marked against the **registered** ring; they never silently reassign a source or change an IVR match. Unknown sources produce unassigned network diagnostics with their raw records retained.

The outbox writes each record to an atomic JSON file, synchronizes the file and containing directory before forwarding, and retains exact original bytes as base64. The event IDs/timestamps remain stable on retries. Successful records move into `delivered/` for raw evidence; invalid/auth/conflicting requests move into `quarantine/` with a fault message. Transient failures retry. All these files contain competition data: restrict access and include them in retention/backup planning. Delivered/quarantined archives are not automatically pruned in this prototype and require monitoring for disk growth. Pending records are bounded; TCP applies backpressure and UDP overload is counted/logged. Data that cannot be journaled is explicitly reported, not claimed durable. Configure the outbox on a local filesystem with atomic rename/fsync support.

FreePlay routes PSSEL ahead of its replay dispatcher, authenticates the adapter, validates the event/binding, and sends writes to a separate SQLite worker. It creates `pssel_events` idempotently in **the existing `fpConf.db`** without changing IVR/video tables. Duplicate event IDs with identical canonical content return 200; new committed events return 201; conflicting content/receipt identity returns 409. The outbox only releases records after a matching durable acknowledgement. Event times remain decimal epoch-microsecond strings; precision of that representation does not establish microsecond action timing.

Intake/history/status API routes on the ingestion port require `Authorization: Bearer <token>`. The browser SSE route uses the separate short-lived ticket described below:

- `POST /api/ivr/v1/pssel/events`: normalized intake.
- `GET /api/ivr/v1/pssel/events?ring=1&limit=100`: persisted history; filters `match`, `round`, `sourceMatchId`, `matchEpisodeId`; pagination `cursor`/`nextCursor`.
- `GET /api/ivr/v1/pssel/status`: persisted event count, writer queue, errors and service-lifetime intake counters. This is ingestion status; adapter delivery errors are in its console and durable outbox, not aggregated here yet.

History cursors in this prototype are decimal durable SQLite cursors. Keep filters unchanged while paging. Source-local receipt sequence records arrival order, not a vendor-provided order. Multiple bounded HTTP requests can be in flight, so durable cursor order is acceptance order and must not be mistaken for causal source ordering. The future UI must use event receipt identities/context to reconcile observations.

## Tests and current limits

```sh
cd src/pssel
npm test
```

`test/` includes both capture fixtures, parser/schema tests, real loopback TCP/UDP/HTTP integration, split Unicode and TCP burst/backpressure tests, source mismatch/unregistered handling, SQLite restart persistence, retry/deduplication/conflict cases, bounded outbox/quarantine tests, and a small concurrent-intake latency measurement. Fixtures are copies of the user-provided Daedo logs; supporting videos are not redistributed. Network tests require permission to bind localhost ports. Temporary databases/outboxes are isolated under the OS temporary directory.

The local load test reports **durable intake acknowledgement** latency. It does not establish the proposed under-100-ms browser latency under tournament video load. The separate writer avoids PSSEL SQLite lock waits on the video ingestion loop, but existing video work can still delay HTTP processing.

This is a backend prototype. PHP registration, runtime binding refresh, automatic action correlations, inferred SUP/PTG/PUN classifications, and complete golden-point/result-revision behavior remain follow-ups. WT injury/IVR parsing is schema-tested, not verified against actual Daedo emissions. With PSS Events off, the IVR workflow stays manual. In the opt-in review mode described below, trusted new round events drive the existing round/timeline controls. AUR placement, review creation, and decisions remain operator-controlled. See [architecture](../../docs/pssel-architecture.md), [protocol](../../docs/pssel-protocol.md), and [messages](../../docs/pssel-messages.md) for the broader design.

## IVR review mode and score overlay

The review navbar defaults to **PSS Events off**. Its switch between Reports and Help enables a read-only PSS match-information mode. The UI warns if the ring has no current PSS source binding; the prototype still uses `fpConf.pssel.bindings` as registration. An enabled server and readable shared `fpConf.db` are required. No service token is sent to browser JavaScript.

The Match button refreshes a read-only dialog from persisted PSS metadata. Match number, phase and division (age plus the supplied gender/weight category) also appear next to the ring in the navbar. IVR-owned officials and quotas are retained when round controls save a match. If the reviewer joins after a verified round start, that observed boundary can seed the IVR record; a result-only snapshot does not invent a start.

New live `round.started` / `round.ended` events use Start / Stop Round actions, and `round.paused` / `round.resumed` use Pause Timeline / Go Live. The controls remain manually usable. Historical hydration, duplicate deliveries and recovered events older than mode activation do not replay button presses. A running formal review protects its current match/timeline from background transitions; the latest PSS lifecycle is reconciled after it finishes.

**Score Overlay (O)** toggles scores, gam-jeom counts and match time in MCV and SCV. It appears at the bottom of Match Information in MCV and the side panel in SCV. SCV fullscreen moves it outside the video zoom/pan transform onto the video container; O or the fullscreen Score Overlay button cycles bottom, top, off. Normal-view visibility and fullscreen placement are separate settings.

`public/review/api/pssel.php` now supplies a read-only, ring-filtered, paginated projection from the event database, replacing its mock output. Automatic UI polling is disabled. Enabling PSS Events loads an initial snapshot, and the Match button explicitly refreshes it. While PSS Events is enabled, Node SSE pushes new events into the existing timeline-control and overlay projection. The connection closes when the mode is disabled. Overlay values use event receipt time and the playback cursor; the clock interpolates only while its recorded running state permits it, and seeking/reverse/paused playback reconstructs historical state. Missing values stay unknown, and data from mismatched rings is withheld. SSE removes the polling delay; the proposed sub-100-ms browser latency target still requires tournament-load qualification. The ingestion restart applies the additional event-receipt/episode indexes used by this feed.

## SSE setup, recovery, and future transports

Restart ingestion and reload the review page after deploying the SSE files. The existing `fpConf.pssel.enabled` and nonempty shared token enable the stream; no additional package is required. Enable **PSS Events on** to connect. The UI first obtains a five-minute ring/origin-scoped ticket from `/review/api/pssel-stream.php`, then connects directly to Node at `/api/ivr/v1/pssel/stream`. It subscribes before fetching its snapshot to avoid a gap. The adapter token stays server-side and cannot be substituted by a browser ticket for intake writes.

The default HTTP stream address is the same ingestion host/base as replay (normally port 9000). For a same-origin proxy, set `psselStreamUrl` in `public/review/config/prototype.php`, for example `/review-events`. An Apache configuration can forward that path:

```apache
ProxyPass        "/review-events" "http://127.0.0.1:9000/api/ivr/v1/pssel/stream" timeout=600
ProxyPassReverse "/review-events" "http://127.0.0.1:9000/api/ivr/v1/pssel/stream"
```

Enable the required Apache proxy modules, disable response buffering/compression for the stream route, and preserve query strings. With separate Docker containers, replace loopback with the ingestion service address. HTTPS review pages require a compatible HTTPS stream/proxy. If TLS terminates before PHP, set `fpConf.pssel.publicReviewOrigin` to the exact public origin, e.g. `https://freeplay.example:3137` (no trailing slash), unless the web server already gives PHP the correct HTTPS/Host information. Redact ticket query strings from access logs. PHP currently applies the same controlled-LAN access policy as the review page, not a new per-user authorization system.

A new event is published after source/binding and stored-identity validation, before its SQLite write commits; persistence runs on the worker. The HTTP acknowledgement remains durable. `pssel-persisted` confirms commit separately and includes the normalized observation for recovery. Camera recording start/stop messages and heartbeats update availability/status and the approximate server clock on the same active stream. Recording-stop notifications preserve access to retained historical footage.

The browser reconnects with renewed tickets and its last live cursor. Missed retained messages are marked as recovery; the UI performs one history catch-up after reconnect without replaying old control actions. A Node restart or expired replay retention explicitly requests a full resynchronization. Snapshot, live and recovered copies merge by event ID; original receipt times remain the playback position. Initial snapshots, explicit Match refreshes and connection recovery use HTTP; there is no recurring UI database polling. Ticket expiry/connection failures use bounded reconnect backoff.

Optional `fpConf.pssel.stream` limits are `retention` (default 4096 messages), `maxClients` (100), `maxBufferedBytes` (1048576 per client), and `heartbeatMs` (15000). Overloaded clients disconnect rather than allowing unbounded queues. The ring stream excludes unregistered/global diagnostics; the network-wide diagnostics subscription remains proposed.

The distribution module `src/pssel/stream.js` exposes normalized publication/replay independently of browser scoring logic. A future WebSocket transport can reuse event IDs, ring subscriptions and recovery semantics. The existing camera WebSocket protocol is unchanged.
