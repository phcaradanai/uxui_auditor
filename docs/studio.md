# Living Inspection Studio — architecture and event contract

**Status:** Phase 2. Responsive inspection across configurable viewports, one page, one
component, one property. Everything below describes what exists.

See [`PRODUCT_BIBLE.md`](../PRODUCT_BIBLE.md) for direction, invariants and non-goals, and
[`IMPLEMENTATION_REPORT_PHASE2.md`](../IMPLEMENTATION_REPORT_PHASE2.md) for what was verified.

---

## 1. Why this shape

The engine emits an event log; the interface is a projection of that log. If the interface
could compute, infer or interpolate results, it could lie. Because it can only render what
the engine recorded, it cannot. Every honesty property below follows from that decision.

```
┌──────────────────────────────────────────────────────────────────────────┐
│  studio/public (browser)   projection: viewport frames, boxes, annotations│
└───────────────▲──────────────────────────────────────────────────────────┘
                │ SSE (read-only)              HTTP (read-only artifacts)
┌───────────────┴──────────────────────────────────────────────────────────┐
│  studio/server.mjs            tails events.jsonl · serves manifest/report │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ append-only JSONL
┌───────────────┴──────────────────────────────────────────────────────────┐
│  dist/cli.js  (CHILD PROCESS)  plan → per viewport: open, match, measure, │
│                                compare, capture evidence                 │
└───────────────▲──────────────────────────────────────────────────────────┘
                │ Playwright 1.56.1 / Chromium 141, one context per viewport
┌───────────────┴──────────────────────────────────────────────────────────┐
│  fixtures/*.html served locally on 127.0.0.1:4173                          │
└──────────────────────────────────────────────────────────────────────────┘
```

The engine runs as a separate OS process. A slow, frozen or disconnected browser cannot block
it; the server drops any SSE client whose socket buffer exceeds 1 MB.

---

## 2. Configuration

### v2 (responsive)

```jsonc
{
  "schemaVersion": "2",
  "target": { "url": "http://127.0.0.1:4173/responsive-checkout.html" },
  "viewports": [
    { "id": "mobile",  "label": "Mobile",  "width": 375,  "height": 812,  "deviceScaleFactor": 1 },
    { "id": "tablet",  "label": "Tablet",  "width": 768,  "height": 1024, "deviceScaleFactor": 1 },
    { "id": "desktop", "label": "Desktop", "width": 1280, "height": 800,  "deviceScaleFactor": 1 }
  ],
  "components": [{
    "id": "input.regular", "component": "Input", "size": "regular",
    "match": "input.text-input",
    "rules": [{
      "id": "input.regular.height", "property": "height", "expected": 40,
      "unit": "px", "tolerance": 0, "source": "user-confirmed",
      "viewports": ["tablet"]            // optional scope; absent = every viewport
    }]
  }]
}
```

Validation: 1–6 viewports, unique lowercase ids, width 320–1920, height 480–1440,
`deviceScaleFactor` must be 1, every rule scope must name a declared viewport, unknown fields
are rejected with a field path.

### v1 (frozen)

Unchanged. It is migrated on parse to a single-entry `viewports` list (`id: "default"`), and
because `schemaVersion` is retained, a v1 configuration still produces a **byte-identical v1
report** — proven by the golden test.

**Migration policy:** report and event versions follow the configuration version. There is no
silent shape change; a consumer can always tell which contract it is reading.

---

## 3. Run directory

```
runs/<runId>/
├─ config.json
├─ events.jsonl
├─ manifest.json
├─ report.json                    schema 1 or 2, matching the config
├─ report.html
├─ viewports/<viewportId>/page.png            full-page snapshot at that width
└─ viewports/<viewportId>/screenshots/<findingId>.png
```

For v1 configurations the legacy paths (`target/page.png`, `screenshots/…`) are used
unchanged.

Artifact paths are viewport-scoped on purpose: a file that cannot be attributed to a viewport
cannot be trusted as evidence.

---

## 4. Event contract (v2)

The envelope is unchanged from Phase 1:

```jsonc
{
  "schemaVersion": "2",
  "id": "<runId>:<seq>",     // stable, never derived from wall-clock
  "runId": "…", "seq": 7,    // gap-free, 1-based: the ordering authority
  "type": "element.measured",
  "operationId": "op:element:mobile:0",
  "phase": "completed",       // started | completed | instant
  "at": "…",                  // observation time; metadata only
  "pageId": "page-0",
  "viewportId": "mobile",
  "payload": { }
}
```

**Start/completion separation.** `started` marks an operation that has begun; `completed`
marks its end. The interface derives "currently executing" from the last started operation
without a matching completion. A golden test asserts no operation resolves twice.

### Catalog

| Type | Phase | Notes |
| --- | --- | --- |
| `run.started` | started | plan: url, viewports, components, rules; toolchain |
| `browser.ready` | instant | exact Chromium version |
| `viewport.started` | started | viewport id, label, size |
| `page.started` / `page.ready` / `page.captured` | started / instant / instant | navigation and snapshot for that viewport |
| `element.matched` | instant | selector, index, total, **elementKey**, **identity** |
| `element.measure.started` | started | per element per rule |
| `element.measured` | completed | actual, delta, status, elementRect, documentRect, elementKey |
| `element.skipped` | completed | reason (`display-none`, `visibility-hidden`, `zero-size`) |
| `check.evaluated` | instant | status, expected, tolerance, delta |
| `evidence.capture.started` / `evidence.captured` | started / completed | findingId, selector, path, sha256, highlightRect |
| `finding.recorded` | instant | id, selector, actual, expected, delta, viewportId, elementKey |
| `viewport.completed` | completed | status ok/error, counts, errorCode |
| `error.raised` | instant | code, message, scope, viewportId |
| `run.completed` | completed | summary, complete, exitCode, durationMs |

Operation ids: `op:run`, `op:viewport:<id>`, `op:page`, `op:element:<viewport>:<index>`,
`op:evidence:<viewport>:<index>`.

---

## 5. Cross-viewport element identity

`src/identity.ts` derives a key for every matched element:

| Precedence | Key | `identity.kind` | `stable` |
| --- | --- | --- | --- |
| 1 | `id:<id>` | `id` | true |
| 2 | `testid:<value>` | `testid` | true |
| 3 | `name:<value>` | `name` | true |
| 4 | `aria-label:<value>` | `aria-label` | true |
| 5 | `structural:<selector>` | `structural` | false |

Two matched elements in the same viewport with the same key are both marked
`ambiguous: true` and are **never merged**. An element present at one width and absent at
another appears as `skipped` (not rendered) or as missing correspondence in the inspector —
the Studio never infers a pair from position or appearance.

---

## 6. Report v2

```jsonc
{
  "schemaVersion": "2",
  "run": { "id", "startedAt", "durationMs", "complete", "toolchain…", "configSha256" },
  "summary": { "viewports", "checked", "passed", "failed", "skipped", "errors" },
  "viewports": [{
    "id", "label", "width", "height", "deviceScaleFactor",
    "status": "ok" | "error", "errorCode"?, "errorMessage"?, "url",
    "snapshot": { "path", "sha256", "documentSize" },
    "checks": [ … ]
  }],
  "checks": [ … ],     // flattened, each with viewportId + elementKey + identity
  "findings": [ … ]
}
```

Schema: [`schemas/report-v2.schema.json`](../schemas/report-v2.schema.json). JSON Schema
cannot express referential integrity, so `verifyRun()` additionally checks that every check
belongs to its declared viewport, that every finding exists in `checks`, that snapshot and
evidence paths are in the manifest **and** under `viewports/<their viewport>/`, and that an
incomplete run actually reports an error.

---

## 7. Determinism and reference environment

1. Evidence hashes are unchanged by the Studio: `f_167ef3ea78d9` and `395473b2…` for the
   reference fixture, whether run by the CLI, by the CLI with recording, or through the UI.
2. Normalised reports are byte-identical across runs; volatile fields excluded:
   `run.id`, `run.startedAt`, `run.durationMs`, `run.nodeVersion`, `run.toolVersion`.
3. The event sequence for the reference run is frozen in `tests/golden/events.json`.
4. Pixel constants are asserted on the reference platform (Windows); on other platforms the
   structure is asserted and pixel constants are skipped, because rendering differs by OS.

---

## 8. Replay

`events.jsonl` plus the run directory is sufficient to reconstruct everything: findings and
values, evidence (verified by hash), every viewport snapshot, per-viewport progress, and the
order in which it happened. `tests/replay.test.mjs` proves this without a browser;
`tests/studio.test.mjs` proves it **through the interface with the audited site unreachable**.

Playback is labelled `REPLAY` in the badge and caption, cannot be started while a run is
live, and returns to `RECORDED` when it finishes.

---

## 9. Interface structure

| Region | Purpose | Honesty rule |
| --- | --- | --- |
| Header | mode badge, **Focus / Compare**, replay, details | the badge reflects the real run state |
| Left | fixture, **viewport configuration**, findings, recorded runs | only real fixtures, real viewports, real findings |
| Stage | device frame(s) showing captured snapshots with element overlays and annotations | pixels come from captured PNGs; boxes come from `element.measured` |
| Inspector | the selected element **across all viewports**, consistency verdict, evidence | values are event payloads; absence renders as "not matched", never as a guess |
| Footer | per-viewport progress chips, overall progress, timeline, transport | progress is completed work over planned work |

### Viewports and comparison

- **Focus mode** shows one viewport at a time. Switching viewports resizes the frame with a
  coordinated transition and keeps the selected element selected — the camera animation moves
  to that element's position in the new snapshot.
- **Compare mode** shows every captured viewport side by side, each scaled to fill its own
  cell, with the selected element highlighted in each frame where it exists.
- Transitions only ever cross-fade **two real captured frames**. No imagery is interpolated;
  the frame animation is chrome, the images are evidence.
- `prefers-reduced-motion` removes every transition while keeping the layout identical.

### Execution vs presentation

The engine is never slowed. A three-viewport fixture audit takes a few hundred milliseconds,
so live mode is genuinely fast and the interface follows as fast as it can. Following it at a
human pace is what playback is for.

---

## 10. Failure handling

| Situation | Behaviour |
| --- | --- |
| One viewport fails (load, capture, selector) | that viewport is marked `error` with a code; other viewports keep their checks; `run.complete = false`; exit code 2; the report and manifest are still written |
| v1 configuration error | legacy behaviour: no report, exit 2 |
| Engine process dies mid-run | no `run.completed`, no manifest → status `interrupted` |
| SSE client disconnects | server keeps tailing; client reconnects with `Last-Event-ID` |
| Duplicate events | client ignores `seq <= lastSeq` |
| Event gap | client refetches the missing range from `/api/runs/:id/events?after=` |
| Slow client | dropped above 1 MB of buffered data |
| Tampered or misplaced artifacts | manifest verification reports hash mismatch, missing/undeclared files, and cross-viewport misplacement |

---

## 11. HTTP surface

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | liveness, version, fixture origin |
| `GET /api/fixtures` | fixtures **and viewport presets** |
| `GET /api/runs` | recorded runs with viewport counts |
| `POST /api/runs` `{fixture, viewports:[{id,label,width,height}]}` | starts a real multi-viewport audit |
| `GET /api/runs/:id/stream` | SSE: `hello`, events, `end` |
| `GET /api/runs/:id/events?after=n` | event log (gap recovery, replay) |
| `GET /api/runs/:id/status` | state, exit code, verification problems |
| `GET /api/runs/:id/manifest` \| `report` \| `log` | run metadata |
| `GET /api/runs/:id/files/<path>` | artifact bytes, path-traversal guarded |

---

## 12. Where future capabilities plug in

| Future capability | Seam |
| --- | --- |
| Multi-page | `plan.pages[]` alongside `plan.viewports[]`; `pageId` already exists on events |
| More components / properties | rules from a catalog; `element.measured` already carries `property` |
| Root cause | a new event family (`cause.attributed`) emitted between L2 and L4 |
| Fixes | a new event family plus `fixes.json`; the Studio adds a corrections region |
| Baselines | compare two recorded runs by element key + viewport |
