# PSSEL source and service protocol

**Status:** Prototype integration contract, version 1; implemented scope and planned extensions are identified below.
**Date:** 2026-12-28.

**Implemented prototype:** [Setup and scope](../src/pssel/README.md). TCP/UDP reception, `fordaedo-gen3-fop` normalization, durable outbox, authenticated intake, asynchronous SQLite persistence, history and intake status now exist. Bindings currently come from configuration. The opt-in IVR mode now includes read-only match details, round/timeline control integration, and a playback-synchronized score overlay via an initial read-only database snapshot and explicit Match-button refresh. Automatic UI polling remains disabled; the Node SSE stream now supplies live events, camera recording notifications, server-time anchors, durable confirmations and cursor recovery. PHP registration, automatic action correlations, and derived decision classifications remain proposed. The detailed design below includes these future capabilities; it is not a claim that they all ship in the prototype.
**Related documents:** [Architecture and deployment](pssel-architecture.md) · [Normalized messages](pssel-messages.md).

## 1. References and precedence

Source definitions follow the supplied World Taekwondo *Competition Kyorugi UDP Protocol*, V2.6.1, August 2026 (21 pages), reconciled with the latest `pssel-daedo-fop-messages.md` and C1/C2 captures. WT page references below use printed page numbers. The WT document defines the schema; captures establish observed Daedo behavior, not exhaustive support. These documents summarize integration requirements without reproducing the supplied PDF. Video observations are attributed to the analysis, not independently timed packet receipts.

The operator confirms two corrections/overrides: this installation used **TCP** (`nc -l 6000`) despite the WT UDP profile and capture label; technical head bonus is **+3**, total **6**, rather than the +2 illustrated on WT p. 19. Technical body bonus is +2, total 4. C2 corroborates both bonuses. Captured hit levels are accurate; the earlier simulator-setting discrepancy was a configuration mistake.

C1 has 480 records, including a WT BYEBYE announcement; C2 has 536. All 1,016 capture-envelope byte counts match UTF-8 payloads. All 33 captured three-character keys have WT meanings. WT adds five keys absent from the captures (`ij1`, `ij2`, `ch0`, `ch1`, `ch2`) and defines HELLO/BYEBYE literals: 38 keys and the two literal forms across 22 named streams. Test WT-only streams before relying on Daedo emission.

## 2. Transport and framing

### 2.1 Native WT UDP profile

WT pp. 5–7 specifies LAN-subnet UDP broadcasts with self-contained semicolon-delimited datagrams. A datagram can contain several groups. Preserve source IP/port, exact datagram bytes, and complete-receipt time. Do not join fragments across datagrams, use CRLF as a mandatory UDP delimiter, or assume delivery/order. Accept trimmed payloads ending at the final semicolon; Daedo captures additionally carry CRLF.

### 2.2 Deployment TCP and capture profiles

The operator-confirmed deployment uses raw TCP port 6000, a vendor-configurable deviation from WT's UDP specification. The provided logs are **capture NDJSON**, not proof that JSON was sent by the PSS application. For example:

```json
{"MessageType":"UDP","data":{"encoding":"utf8","payload":"hl2;99;\r\n","bytes":9}}
```

The native content is `hl2;99;` plus the captured line ending. `MessageType`, `encoding`, and `bytes` belong to the capture wrapper; the label does not choose a socket transport. Verify actual TCP bytes before commissioning. Explicit input profiles are:

| Profile | Record boundary | Validation |
| --- | --- | --- |
| Native TCP text | CRLF-terminated semicolon payloads, **only after sender framing is verified** | Buffer split/coalesced reads and split UTF-8; retain partial trailing records. A bare semicolon is insufficient to distinguish a complete multi-group TCP record. |
| Capture/wrapper NDJSON | One complete JSON line, LF or CRLF | Decode wrapper, validate UTF-8 payload and byte count. Used for fixture replay; use in production only if verified on the actual sender connection. |
| Optional native UDP | One received datagram | No JSON wrapper required; datagram is self-contained, CRLF optional. |

No automatic midstream profile switching. Preserve original transport and raw bytes even when an internal capture wrapper is synthesized. Receipt time is when the full selected-profile record is available, before parsing/queuing. The initial bounds are 64 KiB per input record and 1 MiB per normalized HTTP request; these are proposed integration limits, not WT limits.

### 2.3 Token parser

Consume known positional arities and nested structure tokens before looking for the next field. A three-character value can be a NOC or other argument, not a key. The final semicolon terminates the final token, not an extra empty argument. Trim exterior whitespace without destroying interior names/comments. WT specifies no semicolon escaping. Optional values require schema-aware lookahead; malformed/ambiguous groups retain raw evidence and generate diagnostics. Unknown fields must not invalidate other sources.

## 3. Source field contract

Athlete 1 is Blue/Chung; athlete 2 is Red/Hong. Composite groups include their structure tokens; counts below refer to actual values, not those token names. WT pp. 8–16 defines:

| Group / tokens | Required and optional arguments | Meaning / validation |
| --- | --- | --- |
| HELLO / BYEBYE | Literal `UDP Port {port} connected;` / `UDP Port {port} disconnected;` | Source socket announcements, WT p. 8. Recognize separately from short keys; do not assert match completion or actual TCP closure. BYEBYE observed C1 L480; HELLO not captured. |
| ATHLETES: `at1`, `at2` | Three values per athlete: TV short name, TV long name, NOC | Six values in paired group. WT limits names to 10/19 characters and NOC to three letters. Preserve Daedo mixed-case names and two-letter `CA` with optional format diagnostics. |
| MATCH: `mch` | Fifteen required values; table below | Match metadata. |
| PRELOAD / READY: `pre`, `rdy` | Zero required, one optional free-text comment | Loaded/ready, not running. Accept bare forms as well as `fightLoaded`/`fightReady`. |
| ROUND: `rnd` | One integer 1–4 | 4 is golden point; only 1–3 captured. Duplicate selection does not restart a round. |
| CLOCK / BREAK: `clk`, `brk` | m:ss; optional one of `start`, `stop`, `stopEnd` | Match/rest clock. Status omission preserves known running state. Clock correction and forced terminal zero do not identify a decision reason. |
| INJURY: `ij1`, `ij2` | m:ss; optional one of `start`, `stop`, `stopEnd` | Independent per-athlete KYESHI clock; WT-only evidence. The three statuses are alternatives, not three arguments. |
| POINTS: `pt1`, `pt2` | One integer: 1 punch, 2 body, 3 head | Base point event; accepted-IVR re-broadcast may also emit it. Technical bonuses can appear only in snapshots. |
| HIT LEVEL: `hl1`, `hl2` | One integer 1–100 | Athlete-specific PSS reading, even when no point is earned; units unspecified. Not a technique/channel identifier. |
| SCORE: `sc1`, `sc2` | One absolute integer total each; paired | Current-period score, including resets/corrections/bonuses. |
| SCORES: `s11`, `s21`, `s12`, `s22`, `s13`, `s23` | Six absolute integer totals in that order | Athlete/round matrix; future zeros do not establish played rounds. No `s14`/`s24` defined despite golden-point support. |
| WARNINGS: `wg1`, `wg2` | One absolute gam-jeom count each; paired | Penalized athlete's count. Opponent score consequence already appears in score snapshots. |
| SUPERIORITY: `sup` | One integer: 0 none, 1 Blue, 2 Red | Provisional tie advantage; actual updates can lag or occur at unequal scores. Algorithm unspecified. |
| WINNER ROUNDS: `wrd`, nested `rd1`, `rd2`, `rd3` | Three winner values: 0 no winner/unplayed, 1 Blue, 2 Red | All three slots are specified; no fourth winner slot defined. |
| ROUND STATISTICS: `rst`, nested `st1`, `st2` | Round plus six counters per athlete: 13 values | Body, head, punch, turning, spinning, gam-jeom. Daedo ordinary/technical counters are already mutually exclusive; do not subtract technical counts again. |
| ROUND RESULT: `rsr` | No arguments | Operator-confirmed round result, not merely an unidentified summary boundary; no reason code argument. |
| IVR: `ch0`, `ch1`, `ch2` | Zero required, one optional integer | Initiator referee/Blue coach/Red coach. Absent=request, 0=accepted, 1=rejected, -1=finished. No wire request ID, issue, quota, beneficiary for referee, or AUR time. WT-only evidence. |
| WIN: `win` | `blue` or `red` | Winner side; no tie token specified. |
| WINNER: `wmh` | Winner TV long name; optional classification text | Incremental/updateable result. PTF/PTG/RSC/GDP/DSQ/WDR are examples, not exhaustive. Preserve classification as text, including unknown formats. |

### 3.1 MATCH positional arguments

| Position | Meaning | Captured example |
| ---: | --- | --- |
| 1 | Match number, preserve as string | `101`, `102` |
| 2 | Stage/phase | `Quarterfinals` |
| 3 | Weight category | `W -52kg` |
| 4 | Mat/court number | `1` |
| 5–8 | Blue background/text, Red background/text HEX colors | `#0000FF`, `#FFFFFF`, `#FF0000`, `#FFFFFF` |
| 9 | GUID / unique match identifier; preserve opaque representation | `57aadad8971349e5ad67d5c3b4384b2d` |
| 10 | Age category/division | `Juniors` |
| 11 | Configured number of periods | `3` |
| 12 | Period duration m:ss | `1:30` |
| 13 | Clock direction `cntDown` or `cntUp` | `cntDown` |
| 14 | Body PSS hit-level threshold | `17` |
| 15 | Head PSS hit-level threshold | `5` |

No rest duration, injury duration, punch threshold, point-gap limit, gam-jeom limit, or IVR quota is supplied by these 15 positions. Do not infer those settings from hit thresholds. Source GUIDs distinguish C2's two Match 102 instances; verify Daedo reload persistence and installation scope before treating them as a global application key.

### 3.2 Scoring and result reconciliation

Base `pt` codes have specified technique meanings; actual scores come from absolute snapshots. Apply current technical bonuses +2 body / +3 head, yielding totals 4/6. WT p. 19's +2 head illustration is erroneous, not an alternative current rule. WT p. 21's gam-jeom examples also contain inconsistent athlete score slots; use the field definitions and real snapshots. Do not import those example inconsistencies into calculations.

Accepted IVR requires re-broadcast of score, period-score, gam-jeom, point and superiority streams (WT p. 15). A `pt` packet during that context need not mean a new physical action. Closure is independent of acceptance; missing decisions remain unknown. Round `rsr` confirms the result; SUP/PTG/PUN are derived from finalized evidence/settings as specified in [normalized messages](pssel-messages.md#410-round-confirmation-and-derived-decision-reasons), not carried as round-level wire codes. Match classification must not overwrite round classification.

### 3.3 Active request keywords

WT pp. 6–7 specifies request keywords, with requests on the broadcast or a dedicated request port. It supplies neither a complete framing example nor a fixed request-port number. These are not FreePlay HTTP routes and do not establish a tested Daedo TCP command interface.

| Stream | Exact keyword(s) |
| --- | --- |
| Clock / break / round | `clock`, `break`, `round` |
| Points / hit level | `points`, `hitLevel` |
| Current / period scores | `score`, `scores` |
| Gam-jeoms | `warnings`, `gamJeom` |
| Metadata / athletes / superiority | `match`, `athletes`, `superiority` |
| Injury / round confirmation / winners by round | `injury`, `roundResult`, `winPeriods` |
| Winner name/classification / winner corner | `winMatch`, `win` |
| IVR | `challenge`, `ivr` |
| Load / ready / announcements / statistics | `preLoad`, `ready`, `hello`, `byeBye`, `roundStatistics` |

Passive reception is the initial design. Qualify request encoding, destination, port, TCP/UDP profile, and re-broadcast correlation before enabling refresh. Never manufacture new action markers from solicited repeated state.

## 4. FreePlay service contracts

Normalized intake, history, ring SSE, and intake status are implemented on the ingestion server. PHP browser stream-ticket authorization is implemented; source registration and the network-wide diagnostic stream remain proposed. Deployment/proxy and component ownership are in [architecture](pssel-architecture.md).

### 4.1 PHP registration

Proposed registration request and response:

```http
POST /admin/network/pssel-api.php
Content-Type: application/json
X-CSRF-Token: <registration-page-token>
```

```json
{"action":"register","ring":1}
```

```json
{
  "ok":true,
  "data":{"sourceId":"pss-source-01","address":"192.168.1.21","ring":1,"mappingVersion":"7"}
}
```

The PHP service derives `address`; a submitted address is not trusted. Re-registering the same address/ring is idempotent and returns its current version. A changed assignment requires explicit resolution and a new version. Invalid rings return 400, assignment conflicts return 409, and failed storage returns 503 without reporting successful registration. Registration is acknowledged only after its SQLite transaction commits.

### 4.2 Ingestion routes

| Method and path | Purpose |
| --- | --- |
| `POST /api/ivr/v1/pssel/events` | Adapter-only normalized intake; bearer token required. |
| `GET /api/ivr/v1/pssel/events?ring=1&match=101&round=2` | Persisted history; ring required, match/round optional. Optional `sourceMatchId`/`matchEpisodeId` partition reused numbers; opaque pagination cursor. |
| `GET /api/ivr/v1/pssel/stream?ring=1` | Ring SSE; optional `after` live cursor or `Last-Event-ID`. |
| `GET /api/ivr/v1/pssel/stream?scope=network` | Authorized Network Management diagnostics, including unregistered sources. |
| `GET /api/ivr/v1/pssel/status` | Connectivity, assignments, queue/persistence health, unresolved diagnostics, latency counters. |

POST carries one complete [normalized envelope](pssel-messages.md#3-common-event-envelope) per request. Unknown major schema versions and invalid known fields are rejected; additive optional v1 fields may be retained. Unknown vendor fields become diagnostic events rather than guessed sporting actions. Browser read access follows deployment policy; the adapter token is never exposed to browsers.

### Browser stream authorization and recovery (implemented)

`GET /review/api/pssel-stream.php?ring=1` follows the existing PHP review-page access policy and returns `{ok:true,data:{ticket,expiresAt}}`. The five-minute ticket is scoped to a ring and the public page origin. It does not authorize POST intake or network-wide diagnostics. The review application currently assumes a controlled LAN; this does not introduce per-user ring permissions where none existed.

`GET /api/ivr/v1/pssel/stream?ring=1&ticket=<ticket>` uses that ticket, rather than the adapter bearer token. The optional `after` query or `Last-Event-ID` header supplies an opaque live cursor. Node checks signature, expiry, ring and supplied Origin, returns `text/event-stream` with exact-origin CORS, and sends `stream-ready`. Heartbeats carry current server epoch time. Expiry produces `stream-auth-expired` and closes the connection; the browser renews the ticket when reconnecting. Do not log ticket query strings.

The live cursor includes a process identity and sequence, separate from SQLite's durable history cursor. Node retains 4,096 recent stream messages by default. An unknown process cursor, expired retention, malformed cursor or future sequence triggers `pssel-resync-required`; the browser fetches persisted history once and merges buffered live messages. Retained messages are marked `recovered:true` and use current publication time while retaining original event receipt time. They restore state without repeating historical Start/Stop/Pause/Go Live actions.

`pssel-persisted` now also includes the complete normalized `event` as a compatible additive field. This restores a pending observation if it fell outside stream retention before its later commit. A persistence failure sends `pssel-persistence-error`; HTTP intake still fails/retries until durable acknowledgement. Ring filtering, replay retention, connection limits and per-client write-buffer bounds apply. Slow clients are disconnected and recover through the same cursor/history mechanism.

The default browser stream URL follows the replay API origin on port 9000. `public/review/config/prototype.php` can set `psselStreamUrl` to a same-origin reverse-proxy URL. The proxy must forward streaming responses without buffering and support sufficiently long connections; it must not route the persistent request through PHP. For TLS termination, configure `fpConf.pssel.publicReviewOrigin` if PHP otherwise sees a different scheme/host from the public page.

### 4.3 Acceptance and retry contract

The intake service validates the envelope, trusted adapter, known event type, source binding/version, ring consistency, and event-specific data. Context may be partial when the type legitimately represents loading or a diagnostic; it must not be silently filled from a different ring or stale match.

Durable first acceptance returns HTTP 201:

```json
{
  "ok":true,
  "apiVersion":"1",
  "data":{
    "eventId":"capture-abc123:445:0",
    "ring":1,
    "duplicate":false,
    "persisted":true,
    "acceptedAtEpochUs":"1798362000135000",
    "cursor":"opaque-durable-cursor"
  }
}
```

An identical already-persisted event returns HTTP 200 with `duplicate:true`, `persisted:true`, and its existing durable identity/cursor. It is not inserted or published again as a new marker. Concurrent retries of an in-flight ID share its pending persistence operation and are acknowledged only after commit. Event equivalence compares normalized field values, not JSON object-property order. Reusing an ID with different event content returns HTTP 409 `event_id_conflict`; enrichment uses a new ID/type.

| HTTP status | Meaning and adapter action |
| --- | --- |
| 200 / 201 | Durable acknowledgement; the outbox entry can be released. |
| 400 | Invalid JSON, envelope, field types, or event-specific data; retain/quarantine with diagnostics. |
| 401 / 403 | Missing/invalid service credentials or unauthorized source use; retain and surface configuration failure. |
| 409 | Event-ID conflict or invalid binding/version association; retain and reconcile; never relabel old captures to make them pass. |
| 413 | Record/request exceeds configured limits; quarantine and diagnose. |
| 429 | Bounded queue is full; honor `Retry-After` and retain the outbox entry. |
| 503 | Persistence or service temporarily unavailable; retain and retry with bounded backoff. |

A connection loss or request timeout before acknowledgement is indeterminate; retry the identical ID/body. The event may already have been published or committed. The adapter must not wait for this one acknowledgement before it can forward every newer event; bounded pipelining is part of the live-latency design.

Error envelope:

```json
{
  "ok":false,
  "error":{
    "code":"event_id_conflict",
    "message":"This event ID already identifies different content."
  }
}
```

### 4.4 History and SSE delivery

History returns stored envelopes, ingestion acceptance metadata, `serverTimeEpochUs` at response creation, and an opaque `nextCursor`. Optional `sourceMatchId` and `matchEpisodeId` filters distinguish repeated visible match numbers; unfiltered instances must remain visibly partitioned, and ambiguous automatic `ivr_matches` association is withheld. Queries with a cursor keep the same filters; event IDs remain the merge key. History only claims persisted data. No match/round record is created as a side effect of a history request.

SSE uses default `message` events so the existing EventSource `onmessage` integration can be adapted. `id:` is an opaque **delivery cursor**, distinct from the normalized event ID. Keepalive comments maintain the connection; a heartbeat message can carry current server time. A replay cursor is scoped to the subscribed ring/network stream.

Example live message (abbreviated event for illustration):

```text
id: opaque-live-cursor
data: {"type":"pssel-event","ring":1,"serverTimestampEpochUs":"1798362000130000","eventTimeEpochUs":"1798362000123456","persisted":false,"event":{"eventId":"capture-abc123:445:0","type":"hit.observed","ring":1,"matchNumber":"101","round":3,"receivedAtEpochUs":"1798362000123456","data":{"side":"hong","hitLevel":99,"units":null}}}

```

Actual `event` contains the complete normalized envelope, not the abbreviated object above. `serverTimestampEpochUs` is the time of publication, including on recovery; `eventTimeEpochUs` always retains the original receipt time.

After persistence:

```text
id: opaque-next-live-cursor
data: {"type":"pssel-persisted","ring":1,"serverTimestampEpochUs":"1798362000135000","eventId":"capture-abc123:445:0","cursor":"opaque-durable-cursor"}

```

The live cursor is for SSE resumption; the durable cursor is for history pagination. Clients do not substitute one for the other. If a requested live cursor is unavailable after restart/retention expiry, a `pssel-resync-required` control message instructs the client to resubscribe, buffer live messages, fetch history, and merge by event ID. Recovered pending events are still retried through the outbox. A persistence confirmation changes delivery status; it does not add a second timeline marker.

## 5. Protocol qualification

Replay both captures and test all WT schemas, optional arguments, grouped fields, literal announcements, range/enumeration errors, and unknown extensions. Qualify native TCP bytes separately from capture replay. If UDP is enabled, test missing/reordered datagrams without fabricating reliable source ordering. Exercise `cntUp` and `rnd;4;` without inventing matrix/winner slots. Test injury and every IVR initiator/status against Daedo before claiming support. Verify stable retry IDs, conflict rejection, history pagination and SSE resumption. Architecture owns deployment/load acceptance; normalized messages owns state/semantic fixtures.
