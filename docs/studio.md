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

---

## 13. Phase 3 � universal inspection (components and properties)

### 13.1 Property registry (`src/properties.ts`)

Every measurable property is defined once:

| Field | Meaning |
| --- | --- |
| `id` | `height`, `padding-left`, `border-top-left-radius`, `color`, � (22 supported) |
| `source` | `rendered` (getBoundingClientRect) or `computed` (getComputedStyle) |
| `unit` | `px`, `number` (font-weight) or `color` (`#rrggbb`) |
| `description` / `limitations` | what the value is, and what it cannot tell you � shown in the Studio |
| `read(snapshot)` | pure extraction from a single browser snapshot |
| comparison | pixel/number by absolute delta; colour by largest channel distance |

Properties cannot be judged without a rule; the registry only makes them *measurable*.

### 13.2 Rule catalog (`catalog/*.json`)

```jsonc
{
  "schemaVersion": "1",
  "system": "northwind-workshop",
  "status": "confirmed",              // required; "draft" is a configuration error
  "confirmedBy": "product-owner",
  "confirmedAt": "2026-12-11",
  "exclusions": [{ "match": "[aria-disabled='true']", "reason": "disabled control" }],
  "components": [{
    "id": "button", "name": "Button", "match": "button.btn",
    "rules": [
      { "id": "button.height", "property": "height", "expected": 40, "unit": "px", "tolerance": 0 },
      { "id": "button.lg.height", "property": "height", "expected": 48, "unit": "px", "tolerance": 0, "sizes": ["lg"] },
      { "id": "button.primary.background", "property": "background-color", "expected": "#2563eb", "unit": "color", "tolerance": 0, "variants": ["primary"] },
      { "id": "button.primary.mobile.height", "property": "height", "expected": 44, "unit": "px", "tolerance": 0, "variants": ["primary"], "viewports": ["mobile"] }
    ]
  }]
}
```

Resolution: filter by viewport ? variant ? size, then **the most specific rule wins per
property** (size beats variant beats base). The page declares its own variant and size with
`data-variant` and `data-size`; nothing is inferred from class names.

A config may pin the catalog with `"catalog": { "path": "�", "sha256": "�" }`. A mismatch
aborts before any artifact is written (exit 2).

### 13.3 Config and report v3

Config v3 = `{ schemaVersion: "3", target, viewports, catalog }` � no inline components.

Report v3 adds: `run.catalog`, `summary.{components, unsupported, ambiguous, excluded}`,
`viewports[].matched/excluded`, `coverage`, and per-check
`{ componentId, component, variant, size, elementKey, identity, ruleId, property, unit, source }`.

**Statuses:** `pass`, `fail`, `skipped` (not rendered), `unsupported` (not measurable, e.g.
`line-height: normal` or a transparent background), `ambiguous` (a failing value on an
element whose identity is ambiguous � recorded, never claimed as a defect). Excluded elements
are listed in `coverage.excluded`, never as checks. Execution errors stay per viewport.

### 13.4 Coverage

`coverage.statement` is a sentence written by the engine, for example:

> 3 viewports of one page. 9 components matched against 38 confirmed rules. 96 elements
> inspected. 3 excluded by the catalog. 175 supported properties have no confirmed rule and
> were NOT inspected.

`coverage.components[]` lists, per component, its ruled properties with counts per status
and the `unruled` properties � the explicit statement of what was not looked at.

### 13.5 Coverage of the event contract

Phase 3 reuses the v2 event types with richer payloads (`element.matched` carries
`componentId`/`variant`/`size`; `element.measured` carries `property`/`unit`/`source`), and
adds `element.excluded`. The envelope becomes `schemaVersion: "3"` for catalog runs. A v1 or
v2 recording still replays unchanged.

### 13.6 Property visualisations

| Property family | Visualisation |
| --- | --- |
| width / height | dimension bracket with caps and a value label |
| padding / margin | tinted box-model region on the affected side |
| border width | thick edge bar on the affected side |
| border radius | corner arc sized to the measured radius |
| font size / line height / weight | horizontal line guides across the text box |
| colour / background | swatch pair: measured versus expected |

The generic element box remains only as context for the selected element; it is never the
explanation of a property.

---

## 14. Phase 4 � root-cause intelligence

### 14.1 Attribution pipeline

`src/root-cause.ts` (`CauseInspector`) answers *which declaration caused a value* using the
Chromium DevTools Protocol:

1. `DOM.querySelector` resolves the element's node id from its stable selector.
2. `CSS.getMatchedStylesForNode` yields inline styles, matched rules (with per-declaration
   source ranges, specificity, `@layer` chains and `@media` conditions) and inherited styles.
3. Shorthands are expanded (`padding`, `margin`, `border*`, `border-radius`, `font`,
   `background`) and `var()` chains resolved against computed custom properties.
4. Candidates are matched **by value equality** with the computed value � cascade order alone
   is never treated as proof. A declaration that merely resembles the value is rejected.
5. The result classifies as `verified`, `partial`, `ambiguous`, `unsupported` (layout-derived)
   or `unattributed`, and always carries an explanation.

### 14.2 Counterfactual verification

Each cause is re-tested in a **fresh, isolated context**: the winning declaration is replaced
with the confirmed expectation through `CSS.setStyleTexts` (or `element.style` for inline
styles) and the property is re-measured. `counterfactual.confirmed` is true only when the
value moves to the expectation. The audited pages, their snapshots and their evidence are
never touched.

### 14.3 Cause model (report v4)

```jsonc
{
  "id": "c_�",                       // deterministic: kind + declaration position + value
  "kind": "declared | inline-style | embedded-stylesheet | inherited | user-agent | layout-derived",
  "attribution": "verified | partial | ambiguous | unsupported | unattributed",
  "property": "height",
  "explanation": "height is 36px because of �height: 36px;� at /workshop.css:159:20 in layer �components�.",
  "declaration": { "text", "value", "resolvedValue", "important", "origin", "layer", "media",
                   "selector", "specificity", "file", "line", "column", "inline", "embedded", "varChain" },
  "competing": [ /* every candidate, with matches: true|false */ ],
  "counterfactual": { "applied", "before", "after", "expected", "confirmed" },
  "affected": [ { "viewportId", "findingId", "elementKey", "selector", "property", "measured", "expected" } ],
  "viewports": ["mobile", "tablet", "desktop"],
  "media": ["(min-width: 1024px)"]
}
```

Findings are **grouped, never merged**: each keeps its own id and evidence, and
`causes[].affected` links them. Cause ids are deterministic across runs.

### 14.4 Contextual component recognition

A catalog component may declare `identify` rules:

```jsonc
"identify": {
  "variant": [{ "attribute": "data-variant" },
              { "className": "btn-primary", "value": "primary" }],
  "size":    [{ "attribute": "data-size" },
              { "className": "btn-lg", "value": "lg" }]
}
```

Attributes are authoritative and classes/selectors are fallbacks, so an existing application
can be inspected without markup changes. When an attribute and a class disagree the element
is `ambiguous` (`classification-ambiguous`): its checks are recorded but never become
findings.

### 14.5 Diagnosis interface

The inspector answers *why* before *what code*: a plain sentence, then the declaration
position, selector and badges (layer, `!important`, media, specificity, variable chain,
counterfactual), then competing declarations and the affected findings behind disclosure.

**Chapters** group the raw event stream as Run ? Viewport ? Component ? Element ? Finding ?
Cause, with counts, click-to-seek and `�`/`�` transport steps. Every event is preserved; the
raw timeline remains available.

### 14.6 Event additions

`cause.attributed` (one per cause: kind, attribution, explanation, declaration, competing,
affected count, viewports, media) and `cause.counterfactual` (per cause). Playback can step to
them like any other chapter.

### 14.7 The guided journey's contextual inspector

During a guided journey the same right-hand panel shows one surface per beat instead of the full
report: the measured value and its Inspection Lens (measure), the actual/expected/deviation and
the Lens (compare), the recorded CSS cause (diagnose), the recorded counterfactual (verify), and
the completed inspection summary (continue). Observe and acquire keep the panel out of the way.

The panel is a *reserved* layout region, not a floating card: chromeInsets() subtracts it (and
the navigation rail and the beat banner) from the camera's safe box before framing is computed, so
the inspected element is always framed in the band the panel leaves free and the Lens can never
cover it. A property the Lens cannot illustrate still gets the same textual readout, so no beat is
an empty shell, and the expected value is not revealed before the comparison beat.

See [hf02-contextual-inspector.md](hf02-contextual-inspector.md) for the full contract and the
record of which test assertions were re-pointed when the Lens moved into the panel.
## 15. High-fidelity evidence and visual counterfactuals (Phase 4.1.5)

New Studio runs record supplemental 2x page evidence and visual counterfactual images alongside
the canonical 1x evidence. The canonical evidence stays the record; see
`docs/evidence-supplemental-4.1.5.md` for the artifact format and `docs/high-fidelity-evidence-4.1.5.md`
for the decisions.

### 15.1 Detail 2x

When the loaded run carries a compatible supplemental page artifact for the active viewport, the
page layer swaps its bitmap to the 2x capture. The layer is still laid out at the recorded CSS
document size and the camera scales it once, so overlays, hit-testing and selection do not move.
The canonical image stays on screen until the 2x bitmap has loaded and decoded, so the swap never
flashes or shows a blank frame. A `Detail 2x` badge in the stage HUD states which raster is shown.
If the bitmap fails to load, or the sidecar is rejected (wrong run, non-equivalent state, raster
not equal to CSS x density, different canonical snapshot), the canonical image stays and the
reason is recorded in the client (not shown as a crash).

### 15.2 Resolution-aware camera

The guided magnification cap is derived from the asset on screen and the display:

    guidedMaxScale = clamp(max(1, sourceDensity / displayDpr), 1, 4)

- canonical 1x evidence (old runs, `STUDIO_EVIDENCE=canonical`): cap 1, as in 4.1.2;
- 2x supplemental evidence on a DPR-1 display: cap 2;
- 2x evidence on a DPR-2 display: cap 1, with sharper pixels;
- manual zoom and pan are not bounded by the guided cap.

The cap is re-derived by every re-framing path (beat, panel toggle, window resize), and
`window.__studio.guidedMaxScale()` reports the current value.

### 15.3 The verify beat: visual counterfactual

At the verify beat of a failing check whose cause has a recorded visual experiment, the contextual
panel shows:

- values: recorded -> experimental result -> expected;
- the declaration that was replaced and the experimental declaration, with the statement that both
  the audited page and its source files were not modified and the correction was not applied;
- an after image stamped `experiment - not applied`, with a caption that says it is an isolated
  experimental result;
- view modes: Original evidence, Experimental result, Side by side, and Divider. The divider is
  offered only when before and after share one clip (`aligned: true`); the slider moves the seam
  and reports the percentage, and is keyboard operable (arrow keys, Home/End).
- the representative scope: the tested element, its viewport, the affected finding count, and that
  the other findings sharing the cause were not independently re-tested;
- an honest outcome line: verified - numeric + visual; did not reach the expected value (with the
  values that actually happened); inconclusive; numeric verification only; or no visual
  counterfactual / unavailable with the reason.

When the geometry outgrew the capture margin (`aligned: false`), no divider is offered and the note
states that the images were captured with separate clips and are not pixel-aligned. A failed
experiment shows identical before/after pixels; the UI does not invent a difference.

The same block appears in the inspector during manual inspection when the visual record is
available. Grouped causes show one experiment, never one per affected finding.

### 15.4 Availability and old recordings

Visual counterfactuals are gated by the recorded `cause.counterfactual.visual` event and 2x pages
by `page.highres.captured`: seeking to a playhead before those events shows the canonical image and
the numeric counterfactual only. An old recording without a sidecar has no 2x asset, no detail
badge, cap 1 and the numeric proof (`.proof`) it has always shown; no experimental images are
fabricated. `GET /api/runs/:id/supplemental` answers 200 with `{"supplemental": null}` for such
runs so they cost a quiet request rather than a 404.

### 15.5 Environment switches and fixtures

- `STUDIO_EVIDENCE=canonical` makes the Studio record canonical evidence only (the server also
  reports `evidence: "canonical"` in `/api/health`).
- Two fixtures demonstrate negative outcomes: `Failed experiment` (a logical `block-size` pins the
  height, so the experiment cannot reach the expectation: `not-achieved` with identical images) and
  `Geometry growth` (the correction outgrows the clip: `aligned: false`, no divider). Both run on a
  single mobile viewport.

### 15.6 Event additions

In a supplemental run `events.jsonl` gains `page.highres.captured` (per viewport: path, sha256,
raster, density, equivalent), `cause.counterfactual.visual` (per cause: outcome, aligned, before and
after paths, representative, viewport) and `supplemental.written` (pages, causes, problems). The
canonical capture events are unchanged; a standard run emits none of these. The Studio uses the
first two as availability markers.
