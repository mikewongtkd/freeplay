# PSSEL server prototype

A general TCP/UDP listener with source-isolated adapters, a durable raw-record outbox, and authenticated delivery to FreePlay's ingestion server. The first adapter is `adapter/fordaedo-gen3-fop.js`, extending `adapter/base.js`. It recognizes the WT semicolon message family; that family is not a unique Daedo hardware fingerprint. Adapter identification uses the first recognized complete record, and remains fixed for the source/capture. Equal adapter identification scores are rejected unless an adapter is explicitly configured.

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
    "adapter": "fordaedo-gen3-fop",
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

API routes on the ingestion port (all currently require `Authorization: Bearer <token>`):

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

This is a backend prototype. PHP registration, runtime binding refresh, SSE/live publication, IVR display/projection, automatic action correlations, inferred SUP/PTG/PUN classifications, and complete golden-point/result-revision behavior remain follow-ups. WT injury/IVR parsing is schema-tested, not verified against actual Daedo emissions. No automatic match/round transitions, AUR placement, review creation, or decisions are introduced. See [architecture](../../docs/pssel-architecture.md), [protocol](../../docs/pssel-protocol.md), and [messages](../../docs/pssel-messages.md) for the broader design.
