# Proposed PSSEL architecture

**Status:** Prototype design, version 1; implemented components and planned extensions are identified below.
**Date:** 2026-12-28.

**Implemented prototype:** [Setup and scope](../src/pssel/README.md). TCP/UDP reception, `daedo-gen3-fop` normalization, durable outbox, authenticated intake, asynchronous SQLite persistence, history and intake status now exist. Bindings currently come from configuration. The opt-in IVR mode now includes read-only match details, round/timeline control integration, and a playback-synchronized score overlay via an initial read-only database snapshot and explicit Match-button refresh. Automatic UI polling remains disabled; the Node SSE stream now supplies live events, camera recording notifications, server-time anchors, durable confirmations and cursor recovery. PHP registration, automatic action correlations, and derived decision classifications remain proposed. The detailed design below includes these future capabilities; it is not a claim that they all ship in the prototype.
**Related contracts:** [Source and service protocol](pssel-protocol.md) · [Normalized messages](pssel-messages.md).

This document owns the deployment topology, component responsibilities, persistence design, registration workflow, browser integration, and performance requirements. The protocol document owns wire framing, source schemas, service routes and delivery contracts; the message document owns normalized event semantics. The implementation note above identifies the shipped subset; remaining architecture goals below are proposed.

## 1. Purpose and implementation boundary

PSSEL is a separate process that receives scoring-system messages, identifies their ring and match context, and forwards normalized events to FreePlay. FreePlay stores the events and supplies live updates and historical events to IVR browsers. Events are advisory; they do not modify the authoritative PSS score or automatically create review requests or AURs.

The proposed design has three cooperating server components on the same physical host:

| Component | Listener | Responsibility |
| --- | --- | --- |
| PSSEL health | HTTP 6001 (loopback default) | Lightweight receiver/listener and outbox health; see [receiver health endpoint](../src/pssel/README.md#receiver-health-endpoint). |
| PSSEL adapter | TCP 6000 | Receive Windows PSS connections, frame and parse messages, timestamp receipts, maintain per-source context, and queue delivery. |
| FreePlay ingestion server | HTTP/WebSocket 9000, or `fpConf.port` | Existing video ingestion/replay plus proposed PSSEL event intake, persistence coordination, history queries, and live notifications. |
| FreePlay IVR Review server | HTTP 3137 in the Docker deployment, or the configured native web port, commonly 80 | Serve registration, Network Management, IVR, and report pages; store PSS registrations and read persisted events. |

The Windows PSS computer is distinct from the Chromebook running IVR. Existing reviewer discovery in `network-laptops.json` must not assign PSS sources to rings.

Current code has camera WebSockets and HTTP APIs on the Node listener, and the new backend intake in `src/pssel-service.js`, routed ahead of replay by `src/freeplay.js`. The PSSEL adapter server is `src/pssel/server.js`; persistence runs in `src/pssel-worker.js` with the additive `deploy/db/pssel.sql` schema. The PHP `public/review/api/pssel.php` now reads persisted events and match metadata without exposing service credentials; the browser offers an opt-in mode and playback-synchronized overlay. Registration and aggregate adapter status below remain the next architecture stage; the current prototype uses versioned configuration bindings and durable intake acknowledgements.


## 2. Registration and ring ownership

### 2.1 Registration before scoring

1. The PSS operator opens the proposed `/admin/network/pssel.php` page on the **Windows PSS computer**, using the IVR Review server's normal port.
2. The operator selects a ring. The proposed PHP endpoint `/admin/network/pssel-api.php` receives a same-origin registration POST.
3. IVR-RS obtains the browser's actual connection address from the web server. The browser does not submit a trusted source IP. Trusted reverse-proxy configuration must preserve the original client address; arbitrary forwarding headers are not accepted as identity.
4. IVR-RS transactionally stores a PSS source identity, normalized IP address, assigned ring, and mapping version in the shared FreePlay SQLite database.
5. The page confirms the assigned ring and IP. The operator may close the browser and run the full-screen PSS application. Registration does not depend on a browser session staying open.
6. The adapter looks up the connection's peer IP in that registry. On every complete incoming record, it checks the current mapping version through a short indexed read, so registration also takes effect for already-connected sources. Cached mappings may be used only with an equivalent version-refresh mechanism that does not silently retain an obsolete assignment.

The registration request, response, and error contract is specified in [the protocol](pssel-protocol.md#4-freeplay-service-contracts).

This prototype needs no extra HTTP listener on port 6000 and no control message sent to the vendor application. Port 6000 remains raw TCP. A separate PHP-to-adapter reload notification is optional; it is not required for correctness.

### 2.2 Source assignment rules

- Normalize IPv4-mapped IPv6 addresses consistently in PHP and Node. IP is the association available in this prototype, not proof of device identity.
- Maintain a distinct registry for PSS computers. A reviewer Chromebook visiting a ring must not overwrite it.
- One current PSS source assignment per IP and one active source per ring are allowed initially. Conflicting registration returns HTTP 409 and requires explicit operator resolution; it must not silently replace another computer.
- Reassignment increments the mapping version and retains the previous binding for historical receipts and delayed delivery. Events keep the binding in effect when captured; queued events are not rewritten to the new ring.
- A mapping change clears the connection's derived match/round context. Subsequent records need fresh context before normal match-specific markers are emitted.
- An unregistered source is captured and reported to Network Management. Its events are not guessed into a ring. After registration, new records use the new binding; previously unassigned records remain unassigned unless explicitly reconciled.
- DHCP reservations are recommended operationally. If an address changes, the PSS operator registers again. The server must be able to distinguish the actual PSS peer IP; multiple computers hidden behind one proxy/NAT address cannot be reliably distinguished by this scheme.

### 2.3 Court and match-number cross-checks

WT defines `mch` argument 4 as the court number. Keep it as `reportedCourt` and compare it with the registered ring. Registration remains the deployment routing authority; court metadata and the numeric match-prefix convention are independent checks, not silent reassignment mechanisms. Emit `court_ring_mismatch` or `ring_match_mismatch`, retain the received data, and show persistent warnings in the assigned ring's IVR and Network Management. An unparseable court is a format diagnostic, not permission to guess a ring. A nonnumeric match number is permitted; its prefix convention cannot be checked.

For numeric match numbers, all but the final two digits identify the convention's ring (`101` → Ring 1, `1202` → Ring 12). A mismatch sets `contextStatus:"ring_mismatch"`; affected observations remain available for inspection but do not enter the ordinary trusted marker list until explicitly reconciled. Resolution is audited and never rewrites prior capture bindings.

## 3. Runtime data flow

```mermaid
flowchart LR
    PSS[Windows PSS app] -->|TCP 6000| Adapter[PSSEL adapter]
    Operator[PSS operator browser] -->|Register ring| PHP[FreePlay IVR Review server]
    PHP -->|Versioned source binding| DB[(FreePlay SQLite)]
    DB -->|Read source registry| Adapter
    Adapter --> Journal[(Adapter journal and outbox)]
    Adapter -->|Authenticated normalized HTTP events| Node[FreePlay ingestion server]
    Node -->|Asynchronous persistence| DB
    Node -->|SSE and history| IVR[IVR Chromebook]
    PHP -->|Serve pages| IVR
    Cameras[Cameras] -->|Existing video protocol| Node
```

The adapter isolates parsing and source state from camera ingestion. It captures complete source records with host receipt timestamps, preserves raw bytes, normalizes against the WT schema, and forwards events without waiting for later correlation. TCP input framing must be explicitly commissioned; capture-file JSON is not assumed to be vendor wire framing. See [transport profiles](pssel-protocol.md#2-transport-and-framing).

### 3.1 Adapter-to-ingestion delivery

The adapter posts each normalized event to:

```http
POST http://freeplay-ingestion:9000/api/ivr/v1/pssel/events
Content-Type: application/json
Authorization: Bearer <configured-adapter-token>
```

The route, payload, response, and retry rules are specified in the companion document. `freeplay-ingestion` represents the configured service address: native installations can use loopback; separate Docker containers use their service-network address, not each container's own `localhost`.

The Node dispatcher must route PSSEL requests before the existing broad `/api/ivr/v1/` replay-service dispatch. The existing camera hello protocol and binary FPV1 handler stay on their existing connections. Raw PSS JSON is never submitted as camera-control traffic.

The adapter assigns stable event IDs once and retains delivery state in its own outbox. It retries transient failures with those same IDs and original timestamps. FreePlay validates source bindings, persists each event once, and returns a durable acknowledgement. Identical upstream messages are distinct observations unless an actual upstream identity proves otherwise.

### 3.2 FreePlay-to-browser delivery

The Node SSE route is implemented with a bounded in-memory replay buffer and per-client write limits. PHP issues a five-minute HMAC-signed ticket scoped to ring and page origin using the existing adapter token as the signing secret; the secret never leaves the server. Camera notifications use the same active review stream. The browser connects before reading its database snapshot, buffers overlapping events, and merges by event ID. Reconnection restores current state without replaying recovered round-control actions. The event hub exposes a transport-independent publication interface for a future WebSocket transport.

Routes, authentication, history/SSE envelopes, and cursor rules are specified in [the protocol](pssel-protocol.md#4-freeplay-service-contracts).

PHP serves the pages and issues browser stream tickets; registration UI remains proposed. Live updates use persistent **SSE from Node**, not repeated PHP polling or a PHP request held open for every reviewer. The web server may reverse-proxy the Node PSSEL routes under a same-origin path, for example `/pssel/api/ivr/v1/pssel/stream?ring=1`, without executing PHP for that stream. This proxy route is proposed deployment work, not an existing endpoint.

Direct cross-origin EventSource connections require an explicitly allowed review origin, including its port. HTTPS pages require a compatible secure endpoint or same-origin proxy. The adapter's bearer token is never embedded in browser JavaScript or query strings. Browser read access and privileged network diagnostics use the deployment's access policy; write intake is restricted to the trusted adapter.

The browser subscribes, buffers live updates, fetches durable history with matching filters, merges by event ID, and then applies buffered updates. It uses SSE cursor resumption on reconnection through `Last-Event-ID`; a newly created stream can supply the same opaque live cursor as `after` in the query. A stale cursor causes a documented history resynchronization, not silent event loss. Network Management additionally loads current unresolved diagnostics from status so a warning remains visible after page refresh.

## 4. Persistence and acknowledgement boundaries

These are proposed backend responsibilities, not existing tables:

| Backend | Data and writer |
| --- | --- |
| Shared FreePlay SQLite, `fpConf.db` | `pssel_sources` and versioned `pssel_source_bindings`, written by PHP registration; read by adapter and ingestion. |
| Adapter-owned durable outbox/raw journal | Original envelopes or malformed bytes, capture/receipt identities, peer addresses, timestamps, derived messages, and pending delivery state. Written only by the adapter. |
| Shared FreePlay SQLite, `fpConf.db` | Proposed `pssel_records`, `pssel_events`, `pssel_match_instances`, and diagnostic state, written through FreePlay's PSSEL persistence layer. Events reference their source record, instance/episode, and binding version. |
| Browser memory | Current ring's clock/score state, timeline markers, and unresolved warnings. History is restored from persisted data. |

No PSSEL state is stored in PHP sessions. The existing management worker database remains separate; it is not the PSSEL event journal. Adapter processes do not write camera/GOP tables. PHP registration does not modify historical events or infer match ownership from the current browser session.

A schema migration is required for the proposed tables. Each event has a unique event ID; records have unique capture/sequence identities. Events may have a nullable link to an existing `ivr_matches` row only when match, round, ring, and PSS instance association are unambiguous. Matching the visible number alone is insufficient; a confirmed current instance or explicit reconciliation is required for reused numbers. Source metadata must not move a match to another ring or create an `ivr_matches` row solely to satisfy an event foreign key. The initial integration leaves existing match/round lifecycle, requests, AURs, and results under the current FreePlay workflow.

### Live delivery versus durable acceptance

To meet the live target, Node may publish a validated event **before** its database commit, marking it `persisted:false`. The durable writer must not block the event loop while committing or waiting on database locks. A call to `write()` alone does not establish timely network delivery if synchronous database or video work subsequently blocks that loop.

- The adapter retains its outbox entry until HTTP 201/200 confirms durable storage.
- After commit, FreePlay emits `pssel-persisted`, identifying the event and its durable history cursor.
- If storage fails, the request receives a transient failure, status indicates degradation, and the adapter retries. Previously delivered live events are marked pending persistence, not falsely described as durable.
- Node tracks IDs already published so retries do not repeatedly create markers. Browsers also merge by event ID, including after Node restarts.
- Outbox recovery preserves original receipt times. It must not timestamp old events as newly occurring.
- Bounded queues and explicit overload reporting are mandatory. Any lost capture records or durability gaps must be counted and exposed. The design cannot promise recovery of bytes that were never received or journaled before a process/host failure.

The implementation must document whether initial raw-journal writes are crash-durable at publication time. The live-delivery latency target does not imply that every message has reached stable storage within 100 ms.

## 5. State processing and application boundaries

### 5.1 Match instances and initial result snapshots

C2 L1–17 describes a preceding Match 102 instance (`e2e48f8b814c4b869f65b0f0edf841aa`) with a Chung 2–0 result, without an observed live start. A new load at L18–20 uses the same match number and athletes but another ID (`410f51bb403f40249bb9181dd5599fa8`); that instance subsequently ends Chung 2–1. Preserve these as distinct PSS instances/episodes. Store the initial result as a snapshot observation rather than a live match that supposedly started/ended at receipt time. Do not merge the earlier scores, winners, statistics, or result into the later instance or overwrite one `ivr_matches` row with both results.

The adapter tracks at least source identity, opaque `sourceMatchId`, and load episode. WT defines the identifier as a GUID; preserve its opaque representation and qualify Daedo persistence across reloads and installations. History and live subscriptions must preserve instance identity; a visible-number filter can return multiple instances and must not implicitly combine them. History accepts `sourceMatchId` and `matchEpisodeId` filters as specified in the protocol.

### 5.2 Score state, upgrades, and corrections

- `pt1/pt2` describes a base award. C2 technical body awards first add 2 base points, then another 2 through snapshots only. Its technical head example first adds 3, then another 3 through snapshots only. The current operator-confirmed technical bonuses are +2 body and +3 head (totals 4/6), correcting WT p. 19. Reconcile actual snapshots rather than hard-coding their sum.
- Current-score and round-matrix snapshots reconcile one canonical per-round score state. Their two representations of the same change must not create two adjustments. Initial or repeated snapshots create no fabricated scoring action.
- Publish base awards and snapshots immediately. A subsequent unexplained delta can emit `score.adjusted` with its amount, evidence, and unconfirmed cause. Correlation can later identify a possible technical upgrade without inventing a second kick or altering the original event's receipt timestamp.
- C2 R3 reduces Hong's score 9→7 without negative `pt2` or a dedicated correction token. Retain the original award observation and the later adjustment. Do not assert which earlier action was removed solely from those packets. Final technique statistics describe credited counts after correction, not the total number of raw point messages.
- Penalties still reconcile through `wg` and score snapshots. C2 confirms Hong counts 1 through 5 and opponent-point changes without `pt`; do not double-count them as sensor awards.

### 5.3 Clock termination, shortened rests, and round-local state

`clk;0:00;stopEnd;` occurs on natural expiry and on C2's independently observed early PTG/PUN endings. Preserve both reported terminal zero and the last previously observed live/paused clock (0:11 and 0:18 in those examples). Zero does not prove that the full duration elapsed, and the clock message supplies no official decision reason. Derive a reason separately at result confirmation only when the evidence and applicable competition settings support it.

`brk;0:03;stop;` stops both C2 breaks early without `brk;...;stopEnd;`. Emit `break.stopped`; end the break when subsequent round selection/start establishes the transition, or when an explicit break `stopEnd` arrives. A stopped rest alone does not start a round or establish a pause-versus-final-end distinction.

Zero score/penalty snapshots can precede `rnd` during round setup. While loading or in an inter-round transition, stage these as pending-round baselines; do not erase the completed round's totals or label them negative corrections. Associate them with the new round when selection is known, retaining original receipt identity/time. Repeated round selections must not reset already active state.

### 5.4 Results and superiority

C2 confirms `sup`: 1 favors Chung on equal points, 2 favors Hong, and 0 indicates no displayed tie advantage in the observed states. It is provisional and can lag score changes. Retain its own record/timestamp; invalidate applicability when the underlying score state changes, and require a fresh applicable update rather than carrying stale advantage across unequal scores into a later tie. The tie-break algorithm remains unconfirmed.

Statistics positions 4/5 are now technical body/head counts. The six positions are ordinary body, ordinary head, punch, technical body, technical head, and gam-jeom; ordinary and technical categories are mutually exclusive in the captured finalized counts.

Use `wrd` for transmitted round winners, including tied final points. The analysis's video observes SUP, PTG, and PUN round decisions, but none of these codes is explicitly transmitted in the corresponding round messages. Keep the wire reason null; emit a separate inferred SUP/PTG/PUN classification with provenance when the confirmed state satisfies the conditions in the message contract. Missing or conflicting inputs remain ambiguous. Both `win;red;` and `win;blue;` are observed. Match-level PTF from `wmh` must not be copied into every round's reason.

## 6. Timing and the under-100-ms target

The acceptance target is **99% of complete, valid, registered-source messages applied to the foreground IVR browser's relevant state or timeline within 100 ms of adapter receipt**, under the intended tournament recording/replay load. Clock updates apply to clock state; they do not require a new marker for each second. Known problems still generate timely diagnostics. Invalid/unregistered records and recovery traffic are reported separately with counts and latency, rather than hidden as successful live delivery.

Measurement points:

| Point | Meaning |
| --- | --- |
| T0 | Complete record in the selected input profile becomes available at the adapter, before normalization/queueing. |
| T1 | Ingestion receives and validates the event. |
| T2 | Event is published to the live transport. |
| T3 | Browser applies state/DOM updates and reaches the next animation-frame observation. |

Measure T0→T1, T1→T2, and estimated T0→T3, plus durable-ack delay, median, p95, p99, maximum, queue depths, reconnects, and losses. Browser/server clock offset and uncertainty must be recorded. An animation-frame observation is an approximation of presentation; precise visible-paint qualification requires browser tracing or another presentation measurement.

Source-action→T0 remains unknown: the sender supplies no wall-clock timestamp in either capture and cannot be modified. Whole-second PSS countdown values cannot provide frame-accurate video time. TCP may occasionally delay messages during loss/retransmission; no hard deadline is asserted.

The adapter and ingestion share a host clock. Use receipt epoch timestamps for approximate video correlation and retain countdowns as labels/context. Use `fpConf.timezone` for human-readable display, not for changing epoch values. Decimal microsecond strings avoid JSON precision loss, but precision of the timestamp representation does not imply a microsecond-accurate source clock.

Publish point/hit events without waiting for correlated snapshots. Later correlation creates a separate enrichment event. Existing synchronous ingestion SQLite/file operations can still stall Node; the separate adapter alone does not establish the latency target. Qualification must include those stalls and full camera/replay load. Avoid applying the existing multi-second SQLite busy timeout on the live event dispatch path.

## 7. Operational and implementation requirements

- Add explicit PSSEL configuration under `fpConf.pssel`: enabled flag, explicit input profile, TCP port (default 6000), ingestion URL, adapter token, outbox path, competition-rule settings/provenance, and queue/record-size limits. Core listener, binding, delivery and stream keys are implemented; competition-rule inference settings remain proposed.
- Run the adapter as an independent supervised process/service or container. Mount only the shared database needed for registry reads and its own writable outbox. Share the correct host-facing ports and preserve client IP visibility.
- Report listening state, active TCP sources, source-to-ring assignments, latest match/round, unresolved mismatches, delivery backlog, and persistence health on Network Management.
- Keep a source's raw stream order and independent state even while forwarding concurrently across rings. Per-source ordering and bounded concurrent delivery must prevent a stalled durable acknowledgement from blocking all newer live events.
- Initial registration must protect against cross-origin writes, derive IP server-side, and require explicit resolution of assignment conflicts. Administrative reassignment uses FreePlay's configured administrative access policy.
- Adapter intake must authenticate the trusted service. Connection scope or exact proxy/network policy must be configured for Docker; “same physical host” alone does not make every connection loopback.

### 7.1 Browser projection

The existing browser controller expects `event.id`, floating-point `event.time`, and legacy marker types such as `score` and `penalty`. It cannot consume these normalized messages unchanged. The prototype must add a browser projection or update those modules:

| Normalized type | Initial IVR treatment |
| --- | --- |
| `round.started`, `round.ended` | Round boundary markers, mapped to existing `match_start`/`match_stop` marker styles with round-specific labels. |
| `round.paused`, `round.resumed` | `pause` / `resume` markers. |
| `points.awarded` | Base-award observation with side/amount; create a physical-action marker only when appropriate. Review-associated/replayed awards are labeled as such, not new kicks. |
| `score.adjusted` | Adjustment/correction annotation and related action details; use snapshots for actual score state. Do not create a second kick marker. |
| `penalty.snapshot` with reliable positive count change | `penalty` marker; baseline/reset/correction snapshots only update state. |
| Break start/stop/end | Separate rest state with nonzero stops preserved; does not change FreePlay round lifecycle automatically. |
| Clock, score matrix/current score, metadata, hit level, statistics, superiority, result | Update ring/match state or diagnostic details. Do not manufacture a scoring marker from a repeated state packet. |
| `event.correlated` | Enrich existing related observations without moving their timestamps. |
| `source.diagnostic` | Persistent warning/status display, with mismatch/unregistered context handled as specified above. |
| Injury and external IVR events | Independent timer/review state; advisory observations only. |
| `round.resultConfirmed`, `round.decisionInferred` | Confirmed result and separately labeled inferred reason, including evidence and uncertainty. |
| `source.announced` | Source announcement status, separate from actual socket connectivity and round state. |

Projection sets browser marker `id = eventId` and `time = Number(receivedAtEpochUs)/1e6`; exact decimal strings remain available for persistence and diagnostics. Global or mismatched events do not enter the normal trusted scoring-marker list. Source context, side, labels, and original event types remain accessible.

Do not anchor the browser's current clock from an old event's receipt timestamp. Use the current response/publication server timestamp for clock anchoring, and preserve original receipt time for marker placement. The existing fallback from notification event time needs to be bypassed for historical/recovered events without a current server anchor.

### 7.2 WT-only streams and qualification

Implement injury clocks independently of match/rest clocks. Model external IVR requests and decisions as advisory observations, with local correlation identity because WT supplies no request ID. They must not automatically create, decide, or delete FreePlay review requests or move operator AURs. Accepted-IVR score re-broadcasts may include `pt*`; they are not necessarily newly landed techniques. Keep closure separate from outcome and retain uncertainty when packets/context are missing.

Start with passive TCP reception. WT UDP broadcast reception can be a separately enabled input profile if needed; it preserves datagram boundaries and source endpoints. Active refresh is disabled until Daedo framing, destination port, and re-broadcast behavior have been verified. No HTTP listener is added to TCP 6000, and the vendor sender is unchanged.

Commission the TCP byte format using a direct socket capture: if it emits semicolon records terminated by CRLF, select that profile; if a sender-side wrapper actually emits NDJSON, select the wrapper profile. Replay of supplied NDJSON logs is a separate test input. Never infer a production framing mode from the logger's `MessageType` or silently auto-detect it midstream.

## 8. Acceptance and rollout

1. Replay C1's 480 and C2's 536 capture records through the explicit NDJSON replay profile. Test native TCP framing separately with split/combined reads, split UTF-8, and disconnects mid-record; test UDP boundaries/loss/reordering if that optional profile is enabled. Retain all 1,016 records, including the WT BYEBYE announcement; `MessageType: UDP` never selects UDP transport.
2. Verify accurate hit levels: C1 Chung/Hong 99; C2 Chung 99 and Hong 31. Do not correct them to the operator's earlier recalled settings.
3. Register multiple Windows PSS peers, including registration after TCP connection, and verify isolation from each other and the Chromebook registry. Exercise numbering mismatches and explicit reassignment without silent cross-ring updates.
4. Keep both C2 Match 102 IDs and the initial 2–0 snapshot separate from the subsequent live 2–1 instance. Do not synthesize a live start from the initial result burst.
5. Preserve the two C1 Hong awards at round-3 clock `0:08`. Deduplicate only delivery retries, not identical source payloads.
6. Verify C2 technical +2/+3 snapshot-only bonuses, the 9→7 correction, both athletes' penalties, canonical reconciliation of matrix/current snapshots, and all six finalized statistics positions. Do not manufacture extra sensor awards.
7. Verify `sup=2`, stale-indicator suppression, tied-score winners, early round `stopEnd`, and both nonzero break stops. Keep the transmitted reason null; derive SUP/PTG/PUN with explicit inference provenance when finalized state and applicable rules support it. Accept both red/blue match winners and distinguish match PTF from round reasons.
8. Test pending-round resets before `rnd`, start versus resume, short/complete rests, and incomplete context on reconnect. Separately qualify live one/two-round endings, non-PTF match outcomes, and result revisions; an initial 2–0 result snapshot is not a recorded live two-round execution.
9. Retry through endpoint failures/restarts and verify one durable event, stable receipt time, history/SSE reconciliation, and observable overload/persistence failures.
10. Measure foreground/browser-state latency under full video/replay load while correlation and persistence run asynchronously. Keep the under-100-ms live target and separate durable-ack/recovery measurements.

## 9. Current implementation references

- `src/freeplay.js`: Node listener, camera state, SQLite access, and HTTP dispatch.
- `src/replay-service.js`: existing versioned routes; PSSEL routing must be introduced explicitly.
- `public/admin/data/common.php`: current configuration, administrative access, and separate management storage.
- `public/admin/network/`: existing reviewer-laptop discovery and network UI; PSS registration must be distinct.
- `public/review/api/pssel.php`: current mock API to replace or adapt.
- `public/review/assets/js/notification-controller.js`, `server-clock.js`, `pssel-controller.js`, and `timeline-controller.js`: existing browser hooks requiring normalized-event integration.
- `deploy/db/schema.sql`: existing ingestion/IVR schema; proposed PSSEL persistence needs a migration.
