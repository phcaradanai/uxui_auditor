# Living Inspection Studio — architecture and event contract

**Status:** Phase 1 vertical slice. One page, one viewport, one component, one property.
Everything below describes what exists, not what is planned.

See [`PRODUCT_BIBLE.md`](../PRODUCT_BIBLE.md) for the product direction, invariants and
non-goals, and [`IMPLEMENTATION_REPORT_PHASE1.md`](../IMPLEMENTATION_REPORT_PHASE1.md) for
what was verified in this phase.

---

## 1. Why this shape

The M1 engine was a single-shot CLI. An immersive interface needs to *observe* it without
becoming its source of truth. That leads to one non-negotiable structural decision:

> **The engine emits an event log. The interface is a projection of that log.**

If the interface could compute, infer or interpolate results, it could lie. Because it can
only render what the engine recorded, it cannot. Every honesty property in this document
follows from that decision.

```
┌──────────────────────────────────────────────────────────────────────────┐
│  studio/public (browser)      projection: page image, boxes, annotations │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ SSE (read-only)              HTTP (read-only artifacts)
┌───────────────┴──────────────────────────────────────────────────────────┐
│  studio/server.mjs            tails events.jsonl · serves manifest/report │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ append-only JSONL
┌───────────────┴──────────────────────────────────────────────────────────┐
│  dist/cli.js  (CHILD PROCESS)  audit engine: match → measure → evidence   │
│                                 writes events.jsonl + report + manifest   │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ Playwright 1.56.1 / Chromium 141
┌───────────────┴──────────────────────────────────────────────────────────┐
│  fixtures/*.html served locally on 127.0.0.1:4173                          │
└──────────────────────────────────────────────────────────────────────────┘
```

**Process isolation is the back-pressure answer (invariant I7).** The engine runs as a
separate OS process. A slow, frozen or disconnected browser cannot block it, because nothing
the client does is on the engine's path. The server additionally drops any SSE client whose
socket buffer exceeds 1 MB; that client can reconnect and replay from the log.

---

## 2. Run directory

Every audit writes into `runs/<runId>/`:

```
runs/<runId>/
├─ config.json                 the exact config the engine was given
├─ events.jsonl                append-only, one JSON object per line
├─ manifest.json               integrity record: role + bytes + sha256 for every artifact
├─ report.json                 schema v1, unchanged from M1
├─ report.html                 offline static report, unchanged from M1
├─ screenshots/<findingId>.png the highlighted finding crop
└─ target/page.png             full-page browser-rendered snapshot of the audited page
```

`target/page.png` is the Studio's stage: real Chromium pixels, captured at the audit
viewport with animations disabled and the caret hidden. Overlays are placed with the
document geometry the engine reported in `element.measured`, so the picture and the
measurement cannot drift apart.

`manifest.json` is written by the **engine** at the end of the run and covers every file
above. `verifyRun()` re-hashes the directory and reports:

- `missing artifact: <path>`
- `artifact hash mismatch: <path>`
- `undeclared artifact: <path>`
- `event count mismatch: …` and `event sequence gap at line n`
- `unstable event id at line n`
- a missing manifest at all → *"manifest.json is missing or unreadable; the run is incomplete"*

The interface surfaces these problems rather than hiding them.

---

## 3. Event contract (v1)

### 3.1 Envelope

```jsonc
{
  "schemaVersion": "1",
  "id": "8f0c…:7",          // stable, derived: `${runId}:${seq}` — never from wall-clock
  "runId": "8f0c…",
  "seq": 7,                  // 1-based, gap-free, monotonic: the ordering authority
  "type": "element.measured",
  "operationId": "op:element:0",
  "phase": "completed",      // started | completed | instant
  "at": "2026-12-11T07:59:11.402Z",   // observation time; metadata only
  "pageId": "page-0",
  "viewportId": "1280x800@1",
  "payload": { }
}
```

**Start/completion separation.** `phase: "started"` marks an operation that has begun;
`phase: "completed"` marks its end. The interface derives "currently executing" as the last
started operation with no matching completion — so it can never mistake the most recent
finished event for the work in progress. Instant observations use `phase: "instant"`.

### 3.2 Catalog

| Type | Phase | Emitted when |
| --- | --- | --- |
| `run.started` | started | before the browser launches; carries `plan`, `configSha256`, toolchain |
| `browser.ready` | instant | Chromium launched; carries the exact browser version |
| `page.started` | started | before navigation |
| `page.ready` | instant | after `load` + `document.fonts.ready`; carries `waitedMs` |
| `page.captured` | instant | full-page snapshot written; carries `path`, `sha256`, `documentSize` |
| `element.matched` | instant | a selector was resolved and proven unique; carries `index`/`total` |
| `element.measure.started` | started | measurement of one element begins |
| `element.measured` | completed | geometry read; carries `actual`, `documentRect`, `documentSize` |
| `element.skipped` | completed | the element is not rendered; carries `reason` |
| `check.evaluated` | instant | comparison against the confirmed rule; carries `status`, `expected`, `delta` |
| `evidence.capture.started` | started | screenshot capture begins |
| `evidence.captured` | completed | carries `path`, `sha256`, `highlightRect` |
| `finding.recorded` | instant | the stable finding identity is assigned |
| `page.completed` | completed | the page audit finished |
| `run.completed` | completed | the run finished; carries `summary`, `complete`, `exitCode` |
| `error.raised` | instant | a failure with a machine-readable `code` |
| `run.failed` | completed | terminal failure; the run has no report |

Operation pairing: `op:run` (`run.started` → `run.completed`/`run.failed`),
`op:page` (`page.started` → `page.completed`), `op:element:<i>`
(`element.measure.started` → `element.measured`/`element.skipped`),
`op:evidence:<i>` (`evidence.capture.started` → `evidence.captured`).

A golden test asserts this pairing: **no operation may resolve more than once.** That check
caught a real modelling bug during development (`page.ready` was originally emitted as a
second completion of `op:page`).

---

## 4. Determinism guarantees

1. **Evidence hashes are unchanged by the Studio.** The reference run yields finding
   `f_167ef3ea78d9` and screenshot
   `395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d` whether it is started
   by the CLI with no observer, by the CLI with `--record --capture-page`, or by the Studio
   UI. Tests assert this on all three paths.
2. **Normalised reports are byte-identical across runs.** `tests/golden.test.mjs` runs the
   audit twice and compares both to each other and to
   `tests/golden/m1-normalized.json`. Volatile fields excluded: `run.id`,
   `run.startedAt`, `run.durationMs`, `run.nodeVersion`, `run.toolVersion`.
   The first three are the original M1 contract; the last two are environment/release
   metadata that legitimately vary.
3. **The event sequence is frozen.** `tests/golden/events.json` records type + phase for
   every event of the reference run.
4. **Pixel determinism belongs to the browser, not to Node.** `tests/environment.test.mjs`
   asserts Playwright 1.56.1 and Chromium `141.0.7390.37`, and that the running Node is
   inside `engines.node`. Exact pixel equality is a guarantee **under that reference
   environment only** — a note that matters for arbitrary dynamic websites.

---

## 5. Replay

`events.jsonl` is sufficient to reconstruct everything the interface shows:

- findings and their values (`element.measured` + `check.evaluated` + `finding.recorded`)
- evidence (`evidence.captured` × the PNG on disk, verified by hash)
- the page surface (`page.captured` × `target/page.png`)
- progress and stage states (derived from which events have been applied)

`tests/replay.test.mjs` replays a recorded run with **no browser and no network** and asserts
that the reconstructed findings equal `report.json` field by field, and that every referenced
artifact hashes to the value in the log.

The client's replay mode is the same projection applied progressively: it walks the event
list, renders each state, and never re-measures anything. Replay is labelled `REPLAY` in the
header, in the mode badge, and in the document title bar; live execution is labelled `LIVE`
with a pulsing indicator. The two can never be confused.

---

## 6. Interface structure

| Region | Purpose | Honesty rule |
| --- | --- | --- |
| Header | mode badge, replay, details | the badge reflects the run's actual state |
| Left panel | fixtures, recorded runs | only real fixtures and real run directories |
| Stage | the audited page, boxes, measurement bracket, expected line, delta chip | every pixel of the page comes from `target/page.png`; every box comes from `element.measured` |
| Inspector | expected vs measured, status, evidence, geometry | values are event payloads verbatim; missing data renders as `—` |
| Execution strip | Load · Match · Measure · Evaluate · Evidence · Complete | segment states derived from events; `Evidence` reads *skipped* when nothing failed |
| Progress | `n / m steps` or an honest indeterminate state | denominator appears only when the element total is known (`element.matched.total`) |
| Timeline | one tick per event, playhead, transport | clicking a tick seeks and focuses the event's element |
| Details | raw event payload, artifact hashes, verification problems | progressive disclosure; hidden by default |

### Motion

Motion communicates spatial and temporal relationships, never activity that is not
happening:

- camera pan/zoom to the element the engine just measured (620 ms ease-out);
- highlight boxes and the dimension bracket appear with the observation that produced them;
- the playhead advances only as events are applied;
- `prefers-reduced-motion: reduce` removes all of it — the instrument stays fully usable.

There is no scanning animation, no looping shimmer on the stage, and no timer that advances
progress. The only indeterminate animation is the progress bar before the workload is known,
which is the honest representation of "we do not know the total yet".

### Execution speed vs presentation speed

The engine is never slowed. A fixture audit takes a few hundred milliseconds, so a live run
is genuinely fast and the interface follows it as fast as it can. Understanding it usually
requires playback, which is explicit, labelled, and can be paused, stepped and sped up.

---

## 7. Failure handling

| Situation | Behaviour |
| --- | --- |
| Page load fails (e.g. 404) | `error.raised` (`load_failed`) + `run.failed`; no report; the Studio shows the failure in the strip and the stage note |
| Ambiguous selector | `error.raised` (`selector_ambiguous`) + `run.failed`; exit 2 |
| Engine process dies mid-run | no `run.completed`, no manifest → status `interrupted`, banner explains that the recording ends where the engine stopped |
| SSE client disconnects | server keeps tailing; client reconnects with `Last-Event-ID` and receives only missed events |
| Duplicate events | client ignores any `seq <= lastSeq` |
| Event gap | client detects `seq > lastSeq + 1`, refetches the missing range from `/api/runs/:id/events?after=` |
| Slow client | server drops it above 1 MB of buffered socket data; audit is unaffected |
| Tampered evidence | manifest verification reports hash mismatch / missing / undeclared artifacts |

---

## 8. HTTP surface

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | liveness + version + fixture origin |
| `GET /api/fixtures` | the six fixtures with labels and URLs |
| `GET /api/runs` | recorded runs, newest first |
| `POST /api/runs` `{fixture}` | starts a real audit; returns `runId` |
| `GET /api/runs/:id/stream` | SSE: `hello`, then events, then `end` |
| `GET /api/runs/:id/events?after=n` | event log as JSON (gap recovery, replay) |
| `GET /api/runs/:id/status` | state, exit code, verification problems |
| `GET /api/runs/:id/manifest` | artifact manifest |
| `GET /api/runs/:id/report` | `report.json` |
| `GET /api/runs/:id/files/<path>` | artifact bytes, path-traversal guarded |
| `GET /api/runs/:id/log` | engine stdout/stderr for the current process |

---

## 9. Where future capabilities plug in

Nothing in this slice prevents the next phases; each has a defined seam:

| Future capability | Seam |
| --- | --- |
| Multi-page | `run.started.plan.pages[]` already exists; add `pageId` context per page |
| Multi-viewport | `viewportId` is already on every event; the plan already declares viewports |
| More components / properties | rules come from a catalog; `element.measured` already carries `property` |
| Root cause | a new event family (`cause.attributed`) emitted by an analysis layer between L2 and L4 |
| Fixes | a new event family plus `fixes.json`; the Studio adds a corrections region |
| Baselines | compare two recorded runs by finding id |

The Studio currently renders one page × one viewport because that is what the engine audits;
the contract does not need to change to support more.
