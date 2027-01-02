# Simulated camera management and annotation

Open `/admin/simulation/index.php` to list the curated matches, descriptions, camera segment counts, annotation counts, annotation links, and confirmed permanent deletion. The annotation endpoint is `/admin/simulation/annotate/index.php?match=match-sim-01`. All implementation files, tests, styles and scripts are contained in this directory. No ingestion, IVR review, or PSS simulation code is changed by this tool.

The player buffers the next segment for each camera about five seconds before its playback boundary (adjusted for playback speed), then reuses that prepared video element at the transition. Cameras finish seeking before playback resumes together; pausing during a transition is not treated as a camera failure. It keeps at most one upcoming segment per camera, cancels irrelevant preparation after seeks, and falls back to ordinary loading if preparation fails. Slow storage or network conditions may still cause a pause. Current segments also request automatic buffering.

The editor shows three synchronized camera views, a recording-relative timeline with 10-second ticks and annotation markers, play/pause, ±5-second seeking, frame stepping and playback speed. Its lower row has a double-width annotation editor and a normal-width selectable annotation viewer with deletion controls. Space toggles playback; Left/Right step frames when focus is outside form controls. The editor's cursor is rounded to tenths; **Use cursor** copies it into the annotation offset. Selecting an existing annotation seeks to it and loads its event type, round, parameters, notes and original legacy data. Seeking independently does not silently retime a selected annotation.

## Files and configuration

The media root is resolved in this order:

1. `fpConf.simulatedMediaRoot` (relative paths resolve against config.json).
2. `<fpConf.dataDir>/simulated` if it exists.
3. The repository's `data/simulated` if present, for local preparation without a `/data` mount.

Use `FREEPLAY_CONFIG` for a mounted config.json, consistent with other administrative PHP pages. Match sources must be immediate child directories. Absolute source names, traversal, symlink match/camera/media paths, and symlink metadata are refused.

The observed layout is used directly:

```
data/simulated/
  match-sim-01/
    match.json
    cam1/00-00-00.mp4
    cam1/00-01-01.mp4
    cam2/00-00-02.mp4
    ...
```

A filename's `HH-MM-SS` is its offset in the curated recording, not a round-relative time. Different rounds occupy different parts of that recording. The annotation `round` records competition context; it does not reset the recording offset. Missing cameras/segments remain visibly unavailable. Rounded overlaps choose the later segment; interior gaps are not filled with unrelated footage. Before a camera's first segment or after its last segment the player holds its first/last frame. Filename alignment has whole-second precision; a tenth-second cursor does not independently establish subsecond synchronization between cameras.

The supplied MP4s use capture-clock presentation timestamps. Their reported format/stream duration can be a large absolute end timestamp, so the media catalog measures duration from actual packet timestamps instead. FFprobe is bounded to 12 seconds and 2 MiB output per file; there is a maximum of 500 segments per camera. File metadata is cached by path, size and modification time. Metadata probing is not a full decode certification; browser errors are shown per camera.

FFmpeg remuxes only requested segments, without transcoding, resetting timestamps for browser seeking. Audio is omitted and all views are muted. Original files are never rewritten during annotation or replay. Generated media and metadata live in `var/`, which is gitignored. The remux/probe cache is pruned to approximately 512 MiB when new media is created; individual remux output is limited to 128 MiB and 30 seconds. Cached video and JSON files use a PHP exit guard so they cannot be downloaded directly through PHP-serving web servers; playback is served through the authenticated, range-capable `media.php` endpoint. Runtime temporary files are guarded too. Cache data is disposable and may be removed while the tool is stopped. Cached versions of a deleted source may remain until cache eviction; they are inaccessible through the media endpoint once the source is deleted.

Install FFmpeg and FFprobe and enable PHP `proc_open`. Standard executable locations are detected; optional `fpConf.simulatedFfmpeg` and `fpConf.simulatedFfprobe` override the executable paths. PHP needs read access to the footage, write access to match directories for atomic match.json replacement, and write access here for `var/`. No SQLite database or management worker is used. Video content stays outside version control; the existing `data/.gitignore` policy is left intact.

## Metadata and annotation storage

The dashboard description comes from the existing `curation` metadata; there is no description input in the editor. Existing tournament, ring, date, timestamp, extension objects and unrelated metadata are preserved. Saving or deleting an annotation modifies `curation.events` in `match.json` using a lock, atomic replacement and a SHA-256 revision check; stale editors receive a conflict rather than overwriting newer changes. The viewer uses black, undecorated text, colored Chung/Hong pills, and explicit point values for awards and gam-jeoms. Event ordering in the viewer is chronological; stable IDs distinguish multiple events at the same offset.

A saved annotation looks like:

```json
{
  "id": "A<generated identifier>",
  "type": "points.awarded",
  "round": 1,
  "offset_ms": 133500,
  "data": {"side": "chung", "points": 3},
  "notes": "Head kick",
  "updated_at": "<UTC ISO timestamp>"
}
```

Offsets are integer milliseconds from recording zero, displayed/editable to tenths, and serve as the PSS clock time for later event translation. There is no independent PSS clock input. New annotations retain the current round, clear the event, parameters and notes, and use the current cursor offset. “Please select one” is not a valid event or parameter choice. Round accepts 1–4 because WT defines a golden-point period. Legacy records such as `timestamp`, `event`, `contestant`, and `value` are interpreted for display and remain unchanged until edited. On explicit editing, the original record is preserved under `legacy`, and canonical fields are written alongside unrelated extensions. The legacy gam-jeom `value` is ambiguous; its original value is preserved and the editor asks the operator to verify count versus increment. Unknown legacy events can be replaced or deleted explicitly. Existing `match.json` files were not rewritten while developing or inspecting this tool.

## Event choices and evidence

`events.php` defines the normalized semantic annotation choices and parameter validation. They follow the supplied Daedo analysis §6.1: match load/ready; round selection/start/pause/resume/end; break and injury clocks; point awards; hit levels; absolute score changes; gam-jeoms; superiority; IVR requests/decisions/closure; round statistics/results/confirmation; match result; and source connection/disconnection. Explicit clock-update, penalty-correction and statistics choices allow curation of the corresponding state-bearing streams. These are curation records, not outgoing PSSEL envelopes or fabricated vendor messages. A future transport/export integration must translate them to its approved contract; this tool does not contact the PSSEL TCP/HTTP service or transmit scoring traffic.

Evidence reviewed:

- `log01.txt`: 480 capture-wrapper records.
- `log02.txt`: 536 capture-wrapper records.
- `pssel-daedo-fop-messages.md`, including the normalized-event recommendations, composite field descriptions and correction evidence.
- `WT_Competition_Kyorugi_UDP_Protocol_V2.6.1.pdf`, especially the field dictionary and procedure examples.

The outer capture wrapper says UDP, but the supplied capture was TCP. Base point values remain punch=1, body=2, head=3; TECH body is a score-only +2 bonus and TECH head is a score-only **+3** bonus (six total). Score changes are absolute and may decrease, so the editor does not automatically add points or infer techniques. Hit levels are athlete-specific 1–100 values, with no assumed physical unit or body/head channel. Penalties must not be duplicated as punch awards. Superiority is provisional; clock termination alone establishes no decision reason. Injury and IVR fields are WT-specified but absent from the two Daedo logs, and are labeled accordingly. The tool makes no automatic inference of winners, AUR positions or raw message timing.

## Authentication and deletion

The console uses `fpConf.adminPass` with PHP `password_verify`; if the setting is blank/absent it follows the existing password-free administration policy. Its session cookie is restricted to `/admin/simulation/`, HTTP-only, SameSite Strict, and secure under HTTPS. All mutations require CSRF verification. API and media endpoints also enforce authentication.

Deleting an annotation requires confirmation. Deleting a match requires typing its exact directory name and explicitly confirms removal of **all video files and match.json** in that directory. The backend validates every descendant before removing anything and refuses symlinks. Directory deletion is irreversible and cannot be made transactional on the filesystem; a permissions/I/O failure may leave a partially deleted source, which is reported. Other matches, live recordings and databases are never targeted.

## Validation

Run:

```sh
node --test public/admin/simulation/tests/*.test.js
```

Tests create temporary fixture media/configuration only. They cover event validation, legacy preservation, path/symlink safety, revision conflicts, atomic saves, annotation CRUD, authentication/CSRF, byte ranges, capture-clock remuxing, source immutability, boundaries/gaps, bounded preloading, cancellation/failure fallback, and confirmed match deletion. API tests open a local PHP server. Set `FREEPLAY_PHP`, `SIMULATION_FFMPEG` and `SIMULATION_FFPROBE` if the utilities are elsewhere.

A separate headless Chrome check on the supplied footage verified all three camera views, cross-segment seeks, playback, dynamic hit-level fields, and the two-to-one panel layout. `match-sim-01` correctly reports its missing third camera. PSS event transmission and integration with the simulated-camera training lifecycle remain deferred.
