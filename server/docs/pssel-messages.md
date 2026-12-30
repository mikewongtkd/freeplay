# Initial normalized PSSEL messages

**Status:** Prototype FreePlay contract, version 1; implemented scope and planned event types are identified below.
**Date:** 2026-12-28.

**Implemented prototype:** [Setup and scope](../src/pssel/README.md). TCP/UDP reception, `fordaedo-gen3-fop` normalization, durable outbox, authenticated intake, asynchronous SQLite persistence, history and intake status now exist. Bindings currently come from configuration. The opt-in IVR mode now includes read-only match details, round/timeline control integration, and a playback-synchronized score overlay via an initial read-only database snapshot and explicit Match-button refresh. Automatic UI polling remains disabled; the Node SSE stream now supplies live events, camera recording notifications, server-time anchors, durable confirmations and cursor recovery. PHP registration, automatic action correlations, and derived decision classifications remain proposed. The detailed design below includes these future capabilities; it is not a claim that they all ship in the prototype.
**Source and service protocol:** [pssel-protocol.md](pssel-protocol.md).
**Design and backend ownership:** [pssel-architecture.md](pssel-architecture.md).

This document defines what the PSSEL adapter sends to FreePlay, the initial event vocabulary, durable acknowledgements, and browser delivery envelopes. The vendor sender is unchanged. Examples are illustrative normalized messages based on the two supplied simulator captures; their epoch timestamps and source IDs are examples, not timestamps recovered from that capture.

## 1. Source facts and interpretation rules

WT V2.6.1 supplies the source schema. The [protocol reference](pssel-protocol.md#3-source-field-contract) distinguishes specified meanings from C1/C2 implementation evidence. There are 1,016 capture records, including C1's WT BYEBYE announcement. Capture JSON is not native WT framing; production transport is operator-confirmed TCP, with input framing explicitly verified as described in the protocol. Neither capture provides source timestamps.

- Athlete 1 is Blue/Chung; athlete 2 is Red/Hong. `mch` argument 4 is court, 9 is GUID, 14/15 are body/head hit thresholds. Registration supplies the authoritative FreePlay ring; court is a cross-check.
- Hit levels are specified integers 1–100, accurate as recorded: C1 99 on both sides; C2 Chung 99/Hong 31. The earlier configuration mistake is resolved. Units remain unspecified, not the readings or range.
- Base `pt` values specify 1=punch, 2=body, 3=head. Current technical bonuses are +2 body and **+3 head**, totals 4/6. WT p. 19's +2 head illustration is incorrect. Bonuses/corrections may be snapshot-only; accepted IVR can re-broadcast `pt`.
- Current and period scores are absolute state; gam-jeom counts belong to the penalized athlete. Do not add their scoring consequences twice.
- `sup` is specified 0=none, 1=Chung, 2=Hong. It remains provisional, can lag score changes, and does not specify a tie-break algorithm.
- `rsr` confirms the round result. Keep transmitted reason null, but derive SUP/PTG/PUN with explicit provenance when finalized evidence and competition settings support it. Match PTF is independent.
- C2's two Match 102 GUIDs identify separate instances: an initial 2–0 result snapshot and a subsequent live 2–1 match. Never merge their histories by displayed number.
- Injury and IVR keys are specified by WT but absent from both captures; their examples below are schema examples, not proof of Daedo emission.

## 2. Contract scope

The adapter submits one normalized event per `POST /api/ivr/v1/pssel/events`. Authentication, request limits, durable acknowledgement/error envelopes, history and SSE cursor rules are specified in [the protocol](pssel-protocol.md#4-freeplay-service-contracts). Runtime ordering, outbox implementation, persistence ownership, and browser projection are specified in [architecture](pssel-architecture.md). This document defines the envelope and event data shapes.

## 3. Common event envelope

```json
{
  "schemaVersion": 1,
  "eventId": "capture-abc123:445:0",
  "sourceId": "pss-source-01",
  "sourceAddress": "192.168.1.21",
  "mappingVersion": "7",
  "captureId": "capture-abc123",
  "connectionId": "connection-xyz789",
  "recordSequence": "445",
  "eventIndex": 0,
  "ring": 1,
  "matchNumber": "101",
  "round": 3,
  "matchEpisodeId": "capture-abc123:load-1",
  "sourceMatchId": "57aadad8971349e5ad67d5c3b4384b2d",
  "contextStatus": "complete",
  "observationMode": "live",
  "type": "hit.observed",
  "receivedAtEpochUs": "1798362000123456",
  "sourceTimestampEpochUs": null,
  "clock": {
    "kind": "round",
    "display": "0:08",
    "remainingSeconds": 8,
    "running": true,
    "fromRecordSequence": "444"
  },
  "data": {
    "side": "hong",
    "hitLevel": 99,
    "units": null
  },
  "raw": {
    "recordId": "capture-abc123:445",
    "envelope": {
      "MessageType": "UDP",
      "data": {
        "encoding": "utf8",
        "payload": "hl2;99;\r\n",
        "bytes": 9
      }
    }
  }
}
```

### 3.1 Field requirements

| Field | Type and meaning |
| --- | --- |
| `schemaVersion` | Integer `1`. |
| `eventId` | Nonempty opaque string, globally unique across captures/restarts; stable on retries. |
| `sourceId` | Stable identity assigned by PSS registration, separate from reviewer identity and IP. Nullable for unregistered-source or source-less operational diagnostics. |
| `sourceAddress` | Server-observed source IP (TCP peer, or UDP sender for that optional profile), normalized consistently with registration. It is provenance, not a trusted browser-supplied address. |
| `mappingVersion` | Decimal string identifying the stored source-to-ring binding used at capture time. Nullable for unregistered-source or source-less operational diagnostics. |
| `captureId` | Unique capture/session identity allocated by the adapter; retained for outbox recovery. A new connection/capture does not reuse another capture's receipt sequence. |
| `connectionId` | Opaque TCP connection identity; null for connectionless UDP. |
| `recordSequence` | Positive decimal string in source arrival order within a capture. Increment for every complete input-profile record, including malformed records. Nullable for adapter-generated operational diagnostics with no source record. |
| `eventIndex` | Nonnegative integer distinguishing multiple normalized events from one record. Most supplied records produce one event with index 0. |
| `ring` | Integer from 1 through configured maximum (currently 14), from registration. Nullable only for global/unregistered diagnostics. |
| `matchNumber` | Original nonempty string or null while unknown. Keep leading zeros and nonnumeric identifiers; never coerce to an integer. |
| `round` | Positive integer or null while unknown. Do not hard-code a three-round lifecycle or pre-create rounds from metadata. |
| `matchEpisodeId` | Adapter-local identity for the current match-load episode, or null until established. Separates repeated uses of a visible match number. |
| `sourceMatchId` | Opaque `mch` argument 9, or null. C2 confirms distinct values for two instances sharing visible Match 102. Preserve verbatim; WT defines it as a GUID; actual Daedo reload persistence and installation scope still require qualification. |
| `observationMode` | `live`, `snapshot`, or `unknown`: observed live activity, load/result-state replay without an observed live start, or insufficient context. Receipt time never proves the underlying sporting action happened then. |
| `contextStatus` | `complete`, `partial`, `ring_mismatch`, or `unregistered`. Complete means the source binding, match, and round are known; event-specific requirements still apply. |
| `type` | One of the event types in section 4. |
| `receivedAtEpochUs` | Positive decimal string: host epoch microseconds at complete-record receipt. Operational diagnostics use their creation time. Never replace it with retry or commit time. |
| `sourceTimestampEpochUs` | Decimal epoch-microsecond string only when an actual upstream timestamp is supplied and understood; otherwise null. Null for both captures. |
| `clock` | Last observed round/rest clock context, or null. It is a snapshot with its own originating record, not a precise occurrence timestamp for this action. |
| `data` | Event-specific JSON object. Unknown numerical fields stay explicitly raw. |
| `raw` | Source record ID and capture envelope values. Native input uses a synthesized envelope with transport/profile provenance; it must not imply the vendor emitted JSON. Null for operational diagnostics without source input. A malformed input record may use `{recordId, envelope:null}`; its original bytes remain in the adapter journal. The adapter journal additionally preserves byte-exact input records/malformed bytes. See the protocol for capture versus native framing. |

Native records include `raw.transport` (`tcp` or `udp`) and `raw.inputProfile` (`tcp_text`, `wrapper_ndjson`, or `udp_datagram`); optional `raw.sourcePort` records the observed peer port. Capture replay preserves the original envelope and identifies its replay profile; it does not claim the capture wrapper was native wire data.

All nullable fields above must be explicitly null when unknown. Numerical event values must be finite and validated as appropriate integers; epoch timestamps and sequences use decimal strings. Microsecond representation does not imply microsecond clock resolution. Human-readable dates use `fpConf.timezone`; stored epochs do not depend on display timezone.

The adapter can generate event IDs from capture ID, record sequence, and event index, as in the example, or use another stable opaque scheme. This identity deduplicates adapter delivery retries. It must not collapse distinct vendor records merely because their payloads or displayed clocks match.

### 3.2 Context before and during match loading

`pre;fightLoaded;` opens a new loading episode and clears old match/round state. `match.loading` can therefore have null match and round. Athlete identities received before `mch` are associated with that loading episode; later `match.context` supplies metadata. A changed `mch` without `pre` also establishes a new episode when its identity/context indicates a new match.

A new `rnd` supplies round context; repeated identical `rnd` messages do not reset scores or imply a restart. Sources joining mid-match use partial context until adequate fresh state arrives. A missing `pt` observation is not synthesized from an initial score snapshot.

C2 first loads Match 102 with source ID `e2e48f8b814c4b869f65b0f0edf841aa` and reports a Chung 2–0 result without a live start. A second load uses `410f51bb403f40249bb9181dd5599fa8` and later finishes Chung 2–1. Keep source/opaque-ID/load-episode identity separate from the visible number. The first result has `observationMode:"snapshot"`; it does not create receipt-time round/match boundaries or merge its scores into the second instance. `live` requires observed activity/lifecycle evidence in the current episode; uncertain reconnects use `unknown` rather than inventing a start.

Score and penalty resets can arrive before the next `rnd`. During a break/load transition, publish those as pending-round state (`round:null`, `contextStatus:"partial"`, score `scope:"pending_round"` as needed), not as decreases to the finished round. Once selection is known, promote them into the new round's baseline using a derived snapshot/correlation referencing the original records. Preserve original event identities/times; do not backfill a false correction to the previous round.

Match numbers and ring bindings are retained as received/registered. `ring_mismatch` events are captured and diagnosed, but ordinary trusted scoring markers and `ivr_matches` linkage remain withheld until reconciliation. Registration revisions are historical: delivery of an old queued event must validate against its captured binding, not be reassigned using today's current ring.

## 4. Initial event vocabulary

Every row inherits the common envelope. The data shapes are the initial v1 normalized fields; fields unavailable in an incremental message are omitted inside `data`, not guessed. Source provenance remains in `raw`.

| Normalized `type` | Source | Initial `data` and semantics |
| --- | --- | --- |
| `match.loading` | `pre` | `{ "state": "loaded" }`; opens/reset loading context, not a round start. |
| `match.context` | `at1/at2`, `mch` | Incremental athlete or metadata fields described in 4.1. Multiple context events may enrich one episode. |
| `match.ready` | `rdy` | `{ "state": "ready" }`; ready is distinct from running. |
| `round.selected` | `rnd` | `{ "round": 2, "changed": true }`; set round, with `changed:false` on duplicate selection. |
| `round.started` | `clk;...;start;` | `{ "remainingSeconds": 90, "display": "1:30" }`; only when context establishes an initial start. |
| `round.resumed` | `clk;...;start;` after known pause | Same clock fields; does not replace the initial start boundary. |
| `round.paused` | `clk;...;stop;` | Clock fields; no inferred final result. |
| `round.ended` | `clk;...;stopEnd;` | Reported terminal clock plus last observed live/paused clock and `reason:null`; see 4.8. Zero can be forced by early termination and does not prove natural expiry. |
| `round.clock` | `clk` tick/initial state, or start with uncertain lifecycle | `{ "remainingSeconds": 8, "display": "0:08", "running": true, "wireStatus": null }`; `running` may be null if unknown, and explicit `wireStatus` is preserved when present. |
| `break.started` | `brk;...;start;` | `{ "remainingSeconds": 30, "display": "0:30" }`. |
| `break.clock` | `brk` tick | Clock fields and running state. Do not change the active round number. |
| `break.stopped` | `brk;...;stop;` | Clock fields including the nonzero remaining time and `wireStatus:"stop"`; no immediate assertion of pause versus final end. |
| `break.ended` | Explicit break `stopEnd`, or a later confirmed round start | Clock fields and `evidence:"wire_stop_end"` or `"next_round_started"`. Does not itself start a round; see 4.8. |
| `points.awarded` | `pt1/pt2` | `{ "side":"hong", "points":2, "technique":"body", "actionStatus":"unverified" }`; base award observation. Technique is punch/body/head for 1/2/3. IVR re-broadcast may repeat an award; not proof of a new physical action. |
| `hit.observed` | `hl1/hl2` | `{ "side": "hong", "hitLevel": 99, "units": null }`; publish independently of a point award. |
| `score.snapshot` | `sc1/sc2` or `s11`…`s23` | Absolute current-round or round-matrix scores, with explicit scope; see 4.2. |
| `score.adjusted` | Derived from a reconciled score snapshot | Signed absolute-score change not accounted for by a known base award; cause remains unconfirmed unless independently established. See 4.2. |
| `penalty.snapshot` | `wg1/wg2` | Counts and, when a reliable prior baseline exists, changes; see 4.3. |
| `superiority.snapshot` | `sup` | `{ "rawValue": 2, "side": "hong", "applicable": true }`; 1=Chung, 2=Hong, 0=no displayed tie advantage. Application requires fresh equal-score context; see 4.9. |
| `round.result` | `wrd` with `rdN` | `{ "winnersByRound": [{"round":1,"winnerSide":"hong","reason":null},{"round":2,"winnerSide":null,"reason":null}] }`; wire values 1/2 map to Chung/Hong, 0 remains unassigned. Preserve unrecognized values as diagnostics. |
| `round.statistics` | `rst` with `st1/st2` | Completed round, original six counters and all six named categories per athlete; see 4.4. |
| `round.resultConfirmed` | `rsr` | `{ "marker":"rsr", "confirmed":true }`; operator validation of round result. Associate with known round/instance; no reason argument. |
| `round.decisionInferred` | Derived on confirmed finalized result | Provenance-bearing SUP/PTG/PUN or unknown classification; see 4.10. |
| `match.result` | `win`, `wmh` | Incremental result fields: `winnerSide`, `winnerDisplayName`, `resultText`; see 4.5. |
| `event.correlated` | Adapter inference after related records | Explicit relationship between existing event IDs, with inferred confidence; see 4.6. |
| `injury.started`, `injury.clock`, `injury.stopped`, `injury.ended` | `ij1/ij2` | Side-specific KYESHI clock and status; see 4.11. WT-only evidence. |
| `ivr.requested`, `ivr.accepted`, `ivr.rejected`, `ivr.finished` | `ch0/ch1/ch2` | External review initiator and status, with local correlation identity; see 4.12. WT-only evidence. |
| `source.announced` | WT HELLO/BYEBYE literals | `{ "state":"disconnected", "announcedPort":6000 }`; source announcement, not proof of actual TCP close or match end. |
| `source.diagnostic` | Invalid/unknown data, source status, mapping mismatch, operational fault | Structured diagnostic described in 4.7; never interpreted as a sporting action. |

Repeated state packets may produce separately identified state observations, but the browser updates existing state rather than creating a new scoring marker for each repetition. Only `points.awarded` denotes an explicit base-award packet. `score.adjusted` describes subsequent score-state change, not a second technique. Canonical displayed scores come from reconciled snapshots, not by summing every award, penalty, adjustment, and snapshot together.

### 4.1 Match and athlete metadata

An `at1/at2` record can produce:

```json
{
  "athletes": {
    "chung": {"shortName":"Julie CHEN","displayName":"Julie CHEN","team":"CA"},
    "hong": {"shortName":"A. GUTIER.","displayName":"A. GUTIERREZ","team":"CA"}
  }
}
```

Team identifiers are preserved as supplied. WT specifies three-letter NOCs; the observed two-letter `CA` is tolerated as a Daedo format deviation, optionally diagnosed. They are not expanded into invented nationalities or legal names.

A `mch` record can produce:

```json
{
  "stage": "Quarterfinals",
  "division": "Juniors",
  "weightClass": "W -52kg",
  "maximumRounds": 3,
  "roundDurationSeconds": 90,
  "clockMode": "countdown",
  "colors": {
    "chung": {"primary":"#0000FF","foreground":"#FFFFFF"},
    "hong": {"primary":"#FF0000","foreground":"#FFFFFF"}
  },
  "reportedCourt": 1,
  "bodyHitThreshold": 17,
  "headHitThreshold": 5
}
```

`matchNumber` and `sourceMatchId` belong in the envelope. `maximumRounds:3` represents the configured period count, not evidence that all three rounds happened or that round 3 should be inserted in FreePlay. Colors describe the supplied metadata; the source field-to-athlete mapping is not inferred anew from arbitrary color strings.

### 4.2 Absolute score snapshots

Current-round `sc1/sc2`:

```json
{"scope":"current_round","scores":{"chung":3,"hong":4}}
```

All-round matrix:

```json
{
  "scope":"round_matrix",
  "rounds":[
    {"round":1,"chung":3,"hong":4},
    {"round":2,"chung":7,"hong":6},
    {"round":3,"chung":5,"hong":6}
  ]
}
```

Future-round zeros in a matrix do not establish that those rounds were played. Current and matrix snapshots reconcile one canonical state per instance/round. A repeated representation of the same totals produces no second score delta. Initial/pending-round baselines are not corrections.

C2 proves that snapshots can add technical bonuses without another `pt`, or decrease points without negative `pt`. An initial `pt1;2;` can move Chung from 2→4, followed by a snapshot-only 4→6 technical body bonus. A technical head example sends base `pt2;3;`, then snapshots add another 3 for a six-point action in this configuration. The head bonus is +3 under the current rules, correcting WT p. 19. Do not assume every unexplained increase is technical or replace absolute snapshots with a calculated score.

A derived `score.adjusted` can describe the C2 Hong 9→7 change:

```json
{
  "round":3,
  "side":"hong",
  "previous":9,
  "current":7,
  "delta":-2,
  "cause":"unattributed",
  "evidenceEventIds":["capture-c2:456:0"],
  "relatedAwardEventId":null
}
```

Maintain pending base-award evidence so a snapshot confirming a just-published `pt` does not also emit a duplicate unattributed adjustment. Reconcile the matrix/current pair once. Emit residual changes only with a reliable prior baseline; ambiguous association stays explicit. Penalty evidence and possible technical upgrades may later be linked by `event.correlated`, without counting another scoring technique.

The original credited-looking point observation remains historical evidence even after removal. A decrease does not identify exactly which prior action was canceled. Do not delete the original event, automatically mark a specific kick reversed, or assume the sum of `pt` events still equals the score. Final statistics can reconcile credited categories, not establish an exact correction timestamp/action link that was never transmitted. Retain every original snapshot even when its duplicate totals do not change derived state.

### 4.3 Penalties and changes

```json
{
  "counts":{"chung":1,"hong":0},
  "changes":[{"side":"chung","previous":0,"current":1,"delta":1,"kind":"increase"}],
  "baselineKnown":true
}
```

With no known prior round-local count, use `baselineKnown:false` and `changes:[]`. A decrease is a reset/correction observation; do not label it another penalty award. Explicit round transition resets derived counters, while subsequent snapshots establish the new baseline. In the supplied round-1 penalty sequence, Hong's extra point is already present in the score snapshots; it must not be added again.

### 4.4 Round statistics

C2 round 2 (`rst` at L348):

```json
{
  "round":2,
  "chung":{"rawCounts":[1,0,0,1,0,0],"bodyKicks":1,"headKicks":0,"punches":0,"technicalBodyKicks":1,"technicalHeadKicks":0,"gamJeoms":0},
  "hong":{"rawCounts":[3,2,0,1,1,0],"bodyKicks":3,"headKicks":2,"punches":0,"technicalBodyKicks":1,"technicalHeadKicks":1,"gamJeoms":0}
}
```

The positions are resolved as 1=ordinary body, 2=ordinary head, 3=punch, 4=technical body, 5=technical head, 6=gam-jeom. Ordinary body/head counters exclude their technical counterparts in these finalized statistics, so a technical upgrade must not count the same kick in both categories. Retain the six original counters alongside named fields.

For the captured configuration, `2*bodyKicks + 3*headKicks + punches + 4*technicalBodyKicks + 6*technicalHeadKicks + opponentGamJeoms` reconstructs all six live completed rounds across C1/C2. This reflects the current operator-confirmed rules and validates the fixtures; it is not a replacement for snapshots or a reason to ignore alternative competition settings. C2's removed Hong body kick is excluded from the final credited body count even though its earlier `pt2;2;` remains in the journal. These are finalized credited counts, not the count of all raw award packets ever received.

### 4.5 Incremental match results

`win;red;`:

```json
{"winnerSide":"hong"}
```

The later `wmh;A. GUTIERREZ;1-2 PTF;`:

```json
{"winnerDisplayName":"A. GUTIERREZ","resultText":"1-2 PTF"}
```

C2 additionally confirms `win;blue;` → `{"winnerSide":"chung"}` and `wmh;Catelyn TRAN;2-1 PTF;` → winner display name/result text. The initial separate C2 instance reports `2-0 PTF`; keep that snapshot distinct from its later 2–1 match.

`win` and `wmh` are distinct events enriching one identified instance. Preserve the original result text. An optional parsed summary for observed formats can expose Chung/Hong round wins and match-level PTF with provenance; unknown formats remain raw. Do not require three played rounds or interpret result-snapshot receipt as the time an unseen match actually ended. Live one/two-round execution and non-PTF match result formats still need qualification.

Round winners come from `wrd`, even at equal points. Its `reason` remains null because no round-level decision code is transmitted. On `rsr`, derive a separate decision classification under 4.10 when the finalized state and applicable rules support it. Keep inference provenance and never copy match-level PTF into each round. Do not conflate sporting results with IVR decisions.

### 4.6 Correlation after immediate delivery

```json
{
  "eventIds":["capture-abc123:445:0","capture-abc123:446:0"],
  "relationship":"possible_hit_award",
  "confidence":"inferred",
  "basis":"same source, match, round and side; adjacent records"
}
```

The original hit and point events retain their IDs and receipt timestamps. The correlation is a new event, not a mutation of the original accepted event body. Bound the correlation window and keep ambiguity explicit; adjacency in one capture does not prove a universal causal relationship. No correlated update delays initial point/hit publication or retroactively invents an exact action timestamp. Additional initial relationships are `possible_technical_upgrade` and `possible_score_correction`; their amounts come from observed deltas, while the causal label/action association remains inferred unless independently verified.

### 4.7 Diagnostics and mismatch notifications

Example `source.diagnostic` data when a computer registered to Ring 1 loads match `1202`:

```json
{
  "code":"ring_match_mismatch",
  "severity":"warning",
  "scope":"ring",
  "registeredRing":1,
  "numberingRing":12,
  "matchNumber":"1202",
  "message":"PSS computer registered to Ring 1 received Match 1202, whose number indicates Ring 12.",
  "resolved":false
}
```

The envelope retains registered `ring:1`, the source binding/version, and `contextStatus:"ring_mismatch"`. Both Ring 1's IVR page and Network Management show a persistent warning. Do not move the source or match to Ring 12 automatically.

An unregistered-source diagnostic uses null `sourceId`, `mappingVersion`, and `ring`, `contextStatus:"unregistered"`, and `data.scope:"network"`. It is accepted only from the trusted adapter and shown in Network Management, not guessed into an IVR ring. The same exception allows operational diagnostics with no source record (`recordSequence:null`, `raw:null`).

Initial diagnostic codes include `unregistered_source`, `ring_match_mismatch`, `court_ring_mismatch`, `context_incomplete`, `invalid_json`, `invalid_encoding`, `payload_length_mismatch`, `unknown_field`, `unexpected_arguments`, `upstream_status`, `delivery_backlog`, and `persistence_failed`. Preserve offending fields/raw bytes in the journal; UI text must be escaped.

The final `UDP Port 6000 disconnected;` is WT BYEBYE and becomes `source.announced` with disconnected state and port 6000, retaining the original text. It does not prove that the TCP socket closed, that the current round ended, or that the match was completed. A real connection closure is separately observed by the adapter.

### 4.8 Terminal clocks and shortened breaks

An early round ending in C2 emits `clk;0:00;stopEnd;` even though the preceding observed clock was nonzero. A `round.ended` example preserves both:

```json
{
  "wireStatus":"stopEnd",
  "reportedRemainingSeconds":0,
  "reportedDisplay":"0:00",
  "lastObservedRemainingSeconds":18,
  "lastObservedDisplay":"0:18",
  "lastObservedClockRecordSequence":"526",
  "reason":null
}
```

This describes the received termination and preceding observation. Neither a forced zero nor the last nonzero value alone proves natural expiry, early end, or an official PTG/PUN/SUP reason. A source receipt gap can also hide intervening clock progress. Keep confirmed clock data separate from any inferred termination explanation.

C2 L209/L378 sends `brk;0:03;stop;`, followed by next-round setup/start without break `stopEnd`. Emit `break.stopped` with `remainingSeconds:3` and `wireStatus:"stop"`. If the subsequent round starts, emit a derived `break.ended` with `evidence:"next_round_started"` and retain the stopped break's last clock. That derived event references the transition record, has its own event index/ID, and does not rewrite the earlier stop. Do not invent an elapsed 30-second break or a break zero that was never reported.

### 4.9 Provisional superiority

For `sup`, raw 1 maps to Chung and raw 2 to Hong. Raw 0 maps to `side:null` for no displayed tie advantage in the observed states. Retain raw value and receipt time; unknown values become diagnostic evidence rather than guessed sides.

`applicable:true` requires known equal current scores and an indicator received for that current score state. Use false when a known state is unequal or an older indicator is invalidated, and null when context is insufficient. A genuine canonical score change invalidates previous applicability; duplicate matrix/current representations of unchanged scores do not. Do not revive the old indicator when a later tie appears without a fresh applicable `sup` update. This handles C2's delayed updates after penalties and point removal.

A provisional tied-score advantage does not decide a round. In C2, both an 11–11 SUP round and a 12–12 PUN round select Chung; `wrd` supplies the actual winner. The wire reason is absent; a separate derived decision distinguishes these cases using 4.10.

### 4.10 Round confirmation and derived decision reasons

`rsr` is WT's operator-validation signal (p. 12), normalized as `round.resultConfirmed`, replacing the earlier proposed `round.summary` interpretation. It confirms the contextually identified round; if that context is missing, preserve a partial event without fabricating a round or winner. Incomplete result snapshots can still arrive without an observed live start or confirmation.

After confirmation, reconcile `wrd`, current/matrix scores, finalized `rst` gam-jeoms, terminal scoring/penalty transitions, applicable `sup`, clock history, and externally configured competition rules. Point-gap and gam-jeom limits are **not** `mch` thresholds. Derive:

| Classification | Required supporting conditions |
| --- | --- |
| PUN | Losing athlete reaches the applicable gam-jeom limit, opponent is confirmed winner, and terminal transition supports punitive termination; points may be tied. |
| PTG | Confirmed winner reaches the applicable point-gap condition where that rule applies, with terminal scoring/clock context supporting that trigger. |
| SUP | Confirmed tied-score winner at normal completion, no punitive or other termination trigger; applicable superiority agrees when available. |
| Unknown / ambiguous | Missing configuration/state, conflicting conditions, uncertain completion, or plausible alternative termination. |

Exclude PUN before classifying a tied result as SUP. If penalty and point-gap conditions coincide, use actual trigger evidence and applicable rules; no universal precedence is established by the captures. Do not infer natural expiry from forced zero alone. C2 examples are SUP at 11–11, PTG at Hong 22–6 with last clock 0:11, and PUN at 12–12 after Hong's fifth penalty with last clock 0:18. C1 settings showed gap 15 and limit 5; the C2 gap configuration was not independently captured. A fixture can supply those settings explicitly; production must obtain them from verified competition configuration.

Example `round.decisionInferred` data (with limit 5 configured):

```json
{
  "round":3,
  "winnerSide":"chung",
  "reason":"PUN",
  "reasonSource":"inferred",
  "confidence":"high",
  "evidenceEventIds":["capture-c2:529:0","capture-c2:531:0","capture-c2:533:0","capture-c2:534:0"],
  "basis":{"scores":{"chung":12,"hong":12},"gamJeoms":{"chung":0,"hong":5},"gamJeomLimit":5,"settingsSource":"competition-configuration"}
}
```

The raw winner event retains `reason:null`. A later inference/revision gets a new event ID and an optional `supersedesEventId`, preserving original observations and inference history. Unknown uses `reason:null`, `confidence:"unknown"` and a missing/conflicting-input explanation. An independently supplied explicit classification must retain its own provenance rather than being relabeled as inferred or transmitted by this schema.

### 4.11 Injury clocks (WT specified; Daedo untested)

For `ij1` use `side:"chung"`; for `ij2`, `"hong"`. No status → `injury.clock`; start/stop/stopEnd → `injury.started`/`injury.stopped`/`injury.ended`. Data includes `side`, `display`, `clockSeconds`, `running` (nullable when unknown), and `wireStatus` (nullable when absent). Example for WT `ij1;0:55;stop;`:

```json
{"side":"chung","display":"0:55","clockSeconds":55,"running":false,"wireStatus":"stop"}
```

Keep each injury clock separate from match/rest clocks. Injury expiry supplies neither a round winner nor a decision reason; injury stop does not guarantee match-clock resume.

### 4.12 External IVR observations (WT specified; Daedo untested)

Initiator `ch0` → `origin:"referee", side:null`; `ch1` → coach/Chung; `ch2` → coach/Hong. Absent argument=requested, 0=accepted, 1=rejected, -1=finished. Normalize to the corresponding `ivr.*` type. Zero must not be treated as false/rejected. `side` denotes initiating coach, not a referee request's scoring beneficiary.

```json
{"origin":"coach","side":"chung","wireStatus":0,"outcome":"accepted","externalReviewId":"capture-wt:review-1","correlationStatus":"matched"}
```

`externalReviewId` is adapter-local, never a WT-supplied or FreePlay review-request ID. Allocate on an unambiguous request, correlate later observations by source/instance/initiator/context, and leave null with `correlationStatus:"unmatched"` or `"ambiguous"` when association is uncertain. Repeated request state is not automatically a new application review. On finished, preserve an observed outcome or null if none was received; closure alone does not imply a decision.

Accepted IVR can re-broadcast `pt` and other scoring streams. Correlate using `event.correlated` relationship `possible_ivr_update`, reconcile absolute state, and mark related awards `actionStatus:"review_associated"` when established. Otherwise retain `"unverified"`; a confidently identified live physical award may use `"live_action"`. Re-broadcast must not produce a false second physical-technique marker. Do not deduplicate all identical `pt` records, since real repeated actions can be identical too.

These observations do not automatically create or decide FreePlay requests, supply requested issues, establish AUR time, or identify referee beneficiary/quota. Application integration remains as described in [architecture](pssel-architecture.md#71-browser-projection).

### 4.13 Clock direction and golden point

`mch` supports countdown and count-up. For compatibility, existing countdown examples use `remainingSeconds`; add `clockSeconds` and `direction:"countdown"` or `"countup"` to clock data/context. In count-up mode `remainingSeconds` is null; never interpret elapsed display as remaining time. Unknown direction uses null. Preserve displayed m:ss and raw status. The same semantics apply to terminal/last-observed clock fields: remaining-time values are null in count-up mode, with clock-second values retained. Injury/rest clocks are independent timer contexts.

`rnd;4;` is specified as golden point but untested here. Preserve round 4 and current score without manufacturing `s14`, `s24`, or `rd4` fields absent from WT's three-slot groups. Do not pre-create FreePlay rounds from this metadata.

## 5. Initial validation cases

- Replay all 1,016 records; validate byte counts and recognize the one C1 WT BYEBYE announcement. The deployment used confirmed TCP despite UDP labels; fixture replay remains distinct from verified native framing.
- Preserve accurate hit levels: C1 99 on both sides, C2 Chung 99/Hong 31. Validate specified range 1–100; preserve accurate values and resolved body/head thresholds without inventing units.
- Keep C2's two Match 102 source IDs, initial 2–0 snapshot, and later live 2–1 result separate. Result-only snapshots do not fabricate observed live boundaries.
- Retain both C1 Hong awards at round-3 `0:08`; deduplicate retry IDs, not repeated source payloads.
- Publish base `pt` immediately; represent C2 snapshot-only +2/+3 upgrades and the 9→7 reduction through canonical score state/adjustments, without double-counting matrix/current updates, penalties, or technique observations.
- Resolve all six statistics counters and reconstruct the six live captured rounds as a fixture check, including the removed kick's finalized credited count.
- Confirm Hong `sup=2`, preserve raw superiority timestamps, invalidate stale applicability across score changes, and do not decide winners from provisional advantage.
- Preserve forced terminal zero separately from preceding 0:11/0:18 clock observations. Do not infer natural expiry or official decision codes from it.
- Process both `brk;0:03;stop;` transitions without requiring a later break `stopEnd`; stage score/penalty resets before `rnd` as next-round baselines.
- Accept red/blue winners and tied-point round results from `wrd`, keep transmitted reasons null and derive supported SUP/PTG/PUN with inference provenance, and never copy match PTF into SUP/PTG/PUN rounds.
- Keep ring registration authoritative and emit visible mismatches. Preserve binding versions and instance identity through outbox retries, SSE resumption, and history merging.
- Keep immediate delivery and the under-100-ms live target independent of later correlation/durable acknowledgement. Transport status and unknown fields remain diagnostic evidence, not automatic match/round workflow commands.
- Exercise WT-only injury/IVR schemas, bare and commented preload/ready, optional winner classification, HELLO/BYEBYE, count-up and golden-point context. Distinguish schema tests from verified Daedo support.
- Verify `rsr` confirmation, settings-dependent decision inference and revisions; missing/conflicting evidence remains unknown. External IVR closure without decision preserves unknown outcome; accepted re-broadcast does not create false physical actions.
