# Current IVR review workflow

This document describes the implemented review UI and API as of November 11, 2026. It consolidates the original workflow and the implemented workflow updates. The code is the authority for current behavior.

The timeline shows Request Marks (RM) and Action Under Review (AUR) markers. The response clock uses the recorded Review Start Time (RST). Review windows, fixed 5/10-second durations, overlap/move confirmations, window navigation, and outside-window AUR warnings have been removed. There is no automatic 20-second eligibility rule.

## 1. Starting the review system and entering match details

1. Open the review page for the appropriate ring and check the match and round.
2. Use **Match** in the Review Request card to change match details when necessary.
3. Use **Start Round** in the playback toolbar to record a round start immediately, without confirmation. An information toast confirms the start, and **Stop Round** replaces the button. Stop Round records the end time, freezes the timeline and pauses playback without confirmation; an information toast confirms the stop. The selected round number is unchanged, and Start Round becomes available again. Choose the next round explicitly in Match Information.

The bottom timeline labels show elapsed minutes:seconds from the timeline start at 10-second intervals. The timeline start normally comes from the match/round recording start; its source is shown in the timeline heading. Marker tooltips and the heading retain absolute time.

## 2. Creating a review request

1. When the referee announces the request to the IVR operator, click **Chung** or **Hong**, or press **C** or **H**.
2. The button press captures server-clock time as RM and pauses playback immediately. The server starts the review, records RST, and starts the response clock. The paused cursor moves to 10 seconds before RM or to round start if the request comes during the first 10 seconds. The timeline scrolls to the playback cursor and pauses growth when the request is made. The displayed range stays fixed during the active review, including during playback. Growth resumes after you save a decision or delete the active review. Camera recording and ingestion continue independently of review playback. The timeline background is light blue for an active Chung review and light red for an active Hong review.

The saved RM is a dark blue line for Chung or dark red for Hong. Request names are R001, R002, and so on in database creation order across rings. Deleting a request does not reuse its number.

Drag a Review Marker along the timeline to correct its request time. Each move persists immediately without changing the formal review start time, result, or AUR. Notes retain a single `Repositioned from: x, y, z` line, with previous positions ordered newest to oldest and formatted in the configured server timezone. Concurrent moves based on an outdated marker position are rejected; refresh before retrying.


## 3. Working with the Review Queue

Each ring can have one active formal review. Finish or delete the active review before starting another. Opening an older pending request from the queue or its RM starts its review. Selecting a completed request opens it for inspection or annotation.

### Seeking, deselection, and live playback

- While a request is selected and no formal review is active, seeking, frame stepping, or playing forward is limited to RM. Playback reaching RM stops there. This limit also applies when displaying a completed request.
- Clicking an empty timeline position at or before RM seeks there and retains selection.
- With no formal review active, clicking an empty timeline position after RM deselects the request and seeks to that time, subject to footage availability. An unfinished selected request returns to Pending.
- During formal review, click within the displayed timeline to seek to available footage while the review clock and lock remain active.
- **Go Live** (**L**) clears selection and resumes live playback when no formal review is active. During an active review it instead pauses at RM, preserving the active review.
- **Pause Timeline** (**P**), immediately to the left of Go Live, freezes the
  displayed timeline range and pauses playback without stopping camera ingestion.
  The timeline can be scrolled horizontally while explicitly paused or while a
  round is stopped; it no longer snaps back to the right edge. **Go Live** restores
  timeline growth and right-edge following, subject to the existing active-review
  lock. Going live after Stop Round resumes monitoring without restarting the
  official round or removing its saved stop time.

Previous/Next Review navigation uses RM instead of window boundaries. With no request displayed, it finds the nearest earlier/later request relative to the cursor. With a request displayed, it navigates all requests for the current match and round in RM order. Navigation to another review is blocked during formal review.

Use **Delete Request** to remove a request before recording a decision.

**Delete Request** requires confirmation and removes the request and its markers. The UI offers deletion for unfinished requests, including an active review; deleting an active review releases its lock and allows timeline growth to resume. Finalized requests have no delete button in the UI.

The Review Queue lists all request statuses, including Pending, Selected, Active, Completed, and Resolved without Review. New requests store their match number and round for filtering; older records without these fields are included when their RM is at or after the current timeline start.

**Unselect**, between Previous and Next Review, clears the display selection without moving the cursor. It is disabled when nothing is selected. Unselecting an active review preserves its formal status, response clock, timeline freeze, and lock; the active review remains in Review Summary, and playback remains limited to its RM.

## 4. Find and mark the AUR

1. Inspect footage before RM. Click a camera or press **1**, **2**, or **3** for Single Camera View; press **M** to return to Multi Camera View.
2. Seek using the timeline and backward-seek controls. Use **Space** to play or pause and **Left/Right Arrow** to step frames. Single Camera View also provides zoom, pan, fit, and fullscreen controls.
3. Position the common playback cursor on the action being reviewed.
4. Click **Mark AUR**, or press **A**. The cursor timestamp becomes AUR for the active review, or otherwise for the selected completed review.

An AUR attached to an existing request can be marked for an **Active** or
**Completed** formal review. A pending or selected unfinished request must first
be started; a request resolved without review cannot receive an AUR through this
operation.

### Proactive marking: an orphaned AUR

When no review is selected or active, **Mark AUR** (**A**) can save an
**orphaned AUR** without a Review Marker. This supports proactive use: the operator
anticipates a review and marks the action of interest before receiving the review
request. A caution toast states that a **Review Marker must be placed for the
given AUR**. The timeline labels the marker **AUR · RM required**, without a
connector to an RM. **Back to AUR** (**B**) also works for this pending marker.

There can be at most one orphaned AUR per match number and round in the
database. Markers are loaded for their assigned ring; a match/round belonging to another ring cannot be marked from this ring. Attempting to mark another uses the existing Move/Replace
AUR confirmation dialog (Enter confirms; Esc cancels). It moves the pending AUR
and retains replacement history instead of creating another marker. The server
rejects unconfirmed replacements and stale versions from another tab.

Creating the next review request for the same match and round creates its RM and
automatically attaches the pending AUR, preserving history and removing it from
the orphan list. A request for another match or round does not consume it.
Orphaned markers persist in SQLite across page reloads, browser sessions, and server restarts. Moving and attaching them records durable history; attachment to a new request is transactional.

If AUR already exists, the UI asks for confirmation before replacing it. The server retains the old AUR and its replacement timestamp in AUR history. A completed review's AUR can be replaced without restarting its response clock. No review-window validation or outside-window warning is applied.

When the displayed request has an AUR, a horizontal connector links RM and AUR: light blue at the top of the markers for Chung, or light red at the bottom for Hong. The connector disappears when the request is deselected.

Use **Back to AUR** (**B**) to return the cursor to saved AUR. AUR, RM, and RST are distinct timestamps.

## 5. Report the review result

During an active review, choose one of the result buttons in **Review Decisions**:

- **Accept**
- **Reject**
- **Reject: IVR Issue**

The **Review request** modal opens with the selected decision. Choose the origin, issue type, and reason, then select **Save decision**. Canceling leaves the review active and lets you choose a decision again.

Saving the details and result changes the review to **Completed**, records the decision time, and calculates response duration from RST to the decision time. Playback returns live, clears selection, and pins the timeline to the right edge. The active-review lock is released so another queued request can be selected and started.

Neither AUR nor completed annotation is required to submit a formal result. The response clock is displayed while the review is active and hidden after finalization. Annotation is a separate step.

## 6. Complete the annotation later

Annotation can be deferred until after the immediate review work. It is available for both **Completed** and **Resolved without Review** requests.

1. Return to the finalized request by selecting its RM on the timeline. Finish any active review before selecting a different request. The Review Queue includes unfinished and finalized requests for the current match and round, with status labels.
2. In Review Summary, open **Post-review annotation → Complete IVR Sheet**.
3. Check the match number and round, then fill in the Review Jury, request reason, applicable Opponent’s gam-jeom selection, explanation, and notes.
4. Click **Save annotation**. The annotation can be reopened and updated later.

Request side/origin, formal result, and action time are read-only in the form. Action time uses AUR when present, otherwise RM. Match number and round are initially populated from current page context, so check them when returning to an older request.

The annotation reason dropdown uses the same origin/type-specific lists as the decision form, based on the selected review. Other requires text details, and “Gam-jeom for the opponent” shows the same four-option dropdown. Saved details are restored on reopening. Historical reasons not in the current lists remain available so they are not silently replaced.

Existing annotation values populate the jury, reason, Gam-jeom, explanation, and notes fields. Without a saved annotation reason, the form uses the request's first issue; without a saved jury, it defaults to “Prototype Operator.” Unsaved working notes can supply the initial notes value.

The annotation dialog shows the review request name, match number, and round as read-only fields. Request time and Action time are editable time inputs in the configured server timezone. Saving updates the corresponding database markers while preserving their existing local calendar dates. An empty Action time means no AUR; entering a time creates or moves it, and clearing it removes it. Changing Request time retains the previous position in the repositioning history.

Saving annotation does not restart the response clock or change the formal result. It merges submitted annotation fields into the request and records an update timestamp. The annotation reason is stored separately from the original request reason shown in Review Summary.

### Limitation on returning at a later date

The interactive review API stores requests, AURs and their movement history, decisions, annotations, and audit events in SQLite. Reopening the same ring and match/round restores saved requests, including completed reviews available for annotation. Writes serialize across operators; only one formal review may be active per ring. Clients refresh to see changes made by other operators.

The Reviews report reads these same records and offers **Edit IVR Report** for finalized requests, using the same IVR annotation modal as the review app; saved reasons, jury, explanation, and notes are stored in `ivr_review_annotations` and shown in the report, and **Review**. The Review link opens the request and places the playback cursor at its AUR, or its Review Marker if no AUR exists, without starting formal review. Direct links support `index.php?request=r001` (case insensitive), optionally scoped by `ring`, `match`, and `round`; the server resolves the request’s context when omitted. A full public request ID is also accepted. Unknown or ambiguous names show a warning and do not select a request. There is still no dedicated later-date recovery/import workflow for archived databases: the review app must point to the writable database containing the records, and playback depends on the corresponding videos remaining available.

Existing PHP session records are not automatically imported. Retain any needed historical session data before retiring that deployment. Deleting an open request cancels it and removes it from the interactive queue. Cancelled and Resolved without Review requests can be permanently deleted using **Delete Request** in the Reviews report; resolved requests can also be deleted from the review app. Permanent deletion removes the request, its decision, annotation, audit events, and attached orphan history, and clears links from other requests. The former prototype reset action is disabled for persistent records.

## Implementation references

- `public/review/views/match-information.php`, `review-queue.php`, and `review-decisions.php`: request controls, queue, results, and annotation entry point.
- `public/review/includes/modals.php`: request creation, confirmations, match details, and IVR Sheet forms.
- `public/review/views/playback-controls.php`: playback, AUR, live, and match/round controls.
- `public/review/assets/js/app.js`: UI actions, request timestamp capture, modal handling, timeline clicks, media synchronization, summary rendering, and annotation form handling.
- `public/review/assets/js/review-controller.js`: request selection/queuing, formal review transitions, AUR, results, and annotation operations.
- `public/review/assets/js/request-reasons.js`: origin/type reason options, conditional detail fields, and reason formatting.
- `public/review/assets/js/state.js`: displayed, selected, and active review identities.
- `public/review/assets/js/playback-controller.js`: RM playback limits, live return, and live timeline updates.
- `public/review/assets/js/timeline-controller.js`: RM and AUR markers, connectors, elapsed-time ticks, and timeline positions.
- `public/review/assets/js/keyboard-controller.js`: keyboard shortcuts.
- `public/review/assets/js/server-clock.js`: server-clock anchoring and elapsed client time.
- `public/review/api/review.php`: review states, request creation/deselection, AUR history, decisions, and annotation validation.
- `public/review/includes/api-common.php`: SQLite initialization and selected/active review identities.
- `public/review/includes/review-store.php`: transactional review persistence, orphan adoption, and audit history.
- `public/review/includes/review-schema.php`: idempotent additive orphan-table initialization for existing databases.
- `public/review/report.php`: database-backed review report and request links.
- `deploy/db/schema.sql`: database schema shared by the interactive review API and reports.

## Timeline URL ranges

`/review/index.php` accepts `start` and `end` as finite, nonnegative Unix timestamps in seconds, including fractional seconds. Either may be omitted to retain that bound from the normal timeline. If the resulting start is after the end, the bounds are swapped. For example: `index.php?ring=1&start=1795824060&end=1795824120`.

Use `match=101&rest=1` to view the interval from the recorded end of round 1 to the recorded start of round 2. If round 2 is absent or has not started, the interval ends at the current server time when the page opens. `rest=2` similarly covers the break after round 2. Rest requires an explicit `match` parameter; it is ignored without one. When paired with a match it takes precedence over explicit `start`/`end`, uses the preceding round as the match context, and determines the ring when `ring` is omitted. A missing preceding round/end or invalid range produces a warning and leaves the normal timeline in place.

URL ranges open paused at their start and retain their bounds during clock updates and seeking. If `request` is also supplied, that request remains selected and its requested cursor position is clamped into the URL range. Review markers outside the range do not expand it. Go Live, changing the match/round, or starting/stopping a round restores normal timeline behavior. These parameters change playback presentation, not recorded match or review data.

## Match report grouping

The Matches page groups all rounds under one match number, sorted by ring and natural match-number order. Ring, Division, Stage, Chung, and Hong appear once above the round table, along with one **Edit Match** button. The match header shows round 1’s start date and time. Each round has its own status, recording start/end times, and camera-icon **Round x** link. When round x+1 also exists, a **Rest x** link opens the interval between those rounds using `match` and `rest=x`. The match-level editor hides the Round field and omits the round number from its title. Action buttons remain hidden in print.

Shared fields shown on a match card come from its most recently updated round until the next match edit. Saving **Edit Match** on this page applies Ring, Division, Stage, Chung, and Hong across all rounds with that match number. Each round keeps its own status and recording boundaries. The existing match editor still provides the selected round’s officials and quotas; those fields are not propagated to other rounds.

Unused Scheduled rounds show a **Delete** button beside their status on the Matches page. Deletion removes that round from the database and refreshes the card and its Round/Rest links. The server rejects deletion if the round has started, has recording boundaries, or has any review request, orphaned action, or action history. Other rounds and competitor records are retained.

After the last existing round’s **Round x** link, a camera-icon **Between** link opens the interval from that round’s recorded end to the earliest later match start on the same ring. Matches with no actual start are not considered. If no later match has started, **After** opens the interval through the server time when the review page opens (`end=now`). The button is disabled until the last round has a recorded end. These links use timestamps rather than match-number ordering and are hidden in print with the other round actions.

The review app’s **Reports → Match / IVR** links open a separate tab with the current `ring` and `newTab=1`. The end-of-round IVR report dialog also opens its report with `newTab=1`. Match and IVR reports show an upper-right **Close** button only when `newTab` is truthy (empty, `0`, `false`, `off`, and `no` are false). Filtering and clearing filters preserve new-tab mode; directly opened reports without the flag do not show Close.

The IVR report editor includes two **Issues Found** selectors using the request reason options for that review’s origin and issue type. They load from the first and second entries of `ivr_review_requests.issues_json`. Both selectors start with **None**, selected when their corresponding entry is absent. None entries are omitted when saving; selecting None in both stores an empty `issues_json` array, displayed as **None** in Issues Found. This records that no issues were found while preserving the coach’s original request reason. Other and opponent gam-jeom selections use the same detail fields as Reason. Issues are saved independently of the request reason and the annotation reason.

**Reason pending** remains a valid request reason but is excluded from Issues Found. Existing pending placeholders appear as None in the issue selectors and are omitted when the annotation is saved.
