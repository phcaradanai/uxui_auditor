# Phase 4.1.5 — High-fidelity evidence and visual counterfactual

**Architecture decision record, written before the production integration.**
Status at writing: pilot measured (`scripts/pilot-hires-415.mjs`, `evidence/phase4.1.5/pilot/`),
preflight closed (`evidence/phase4.1.5/preflight/`). This document fixes the contract the
implementation must satisfy; the implementation report records what was actually built and measured.

---

## 1. What is being added

Two capabilities, and no change to what already exists:

1. **Supplemental high-resolution evidence.** Sharper raster captures of the *same recorded page
   state* — used only as inspection detail, never as a replacement for the canonical evidence.
2. **Genuine visual counterfactual evidence.** The before and after pixels of the isolated
   counterfactual experiment the engine already runs numerically, so the reader can see what the
   experiment actually produced.

The canonical evidence stays canonical: `viewports/<id>/page.png`, the per-finding
`screenshots/<id>.png` with its highlight, their `sha256`, the findings, the causes and the report
schema v4 are untouched. A run captured with the default CLI flags produces the same bytes as
before.

---

## 2. Decision D-24 — supplemental evidence is an additive sidecar, not a report migration

**Report v1–v4 schemas are closed** (`additionalProperties: false`) and a v1 config must keep
producing a byte-identical report. Adding high-resolution fields to `report.json` would either break
those schemas or force a version bump for a non-breaking addition.

Therefore:

* New artifacts live under `supplemental/` in the run directory.
* `supplemental.json` at the run root is the **only index** of them (schemaVersion `'1'`, kind
  `'supplemental-evidence'`). It links to canonical artifacts by `viewportId`, `findingId` and
  `causeId` — never by mutating them.
* `report.json`, `events.jsonl` and the canonical screenshots are byte-identical to a run without
  supplemental evidence.
* `manifest.json` (existing integrity record) already hashes every file in the run directory, so
  supplemental artifacts are covered by the existing manifest verification without a schema change.
  `roleFor()` gains explicit roles:
  `supplemental-manifest`, `supplemental-page`, `supplemental-counterfactual`.
* `verifyRun()` gains referential checks when `supplemental.json` exists: its `runId` must match, and
  every artifact it lists must be declared in the manifest and exist on disk.

**Old recordings remain readable.** A run without `supplemental.json` is the canonical 4.1.4
recording: canonical 1× evidence and the numeric counterfactual. The client treats a missing sidecar
as "no supplemental evidence", never as an error.

---

## 3. Decision D-25 — the capture technique: CDP clip scale in the canonical DPR-1 context

Measured by the pilot on the workshop page at 375×812 (`evidence/phase4.1.5/pilot/technique-evaluation.json`):

| Candidate | Raster | State equivalent? | Verdict |
| --- | --- | --- | --- |
| canonical, DPR 1, `scale: 'css'` | 375×1956 | — | the reference |
| **CDP `Page.captureScreenshot` with `clip.scale = 2`, same DPR-1 page** | **750×3912** | **yes** — identical `devicePixelRatio`, resolution media queries, geometry of every element, 23 computed properties per element, fonts, images, canvases, scrollbars, text | **chosen** |
| `deviceScaleFactor: 2` context (+ DPR-2 pilot from 4.1.3) | 750×3912 at `scale:'device'` | **no** — `devicePixelRatio` 2, `(min-resolution: 2dppx)` flips | rejected as interchangeable evidence |
| `scale: 'device'` at DPR 1 | 375×1956 | yes | control: no gain |

The behavioural probe (a page with a `(min-resolution: 2dppx)` rule, a `2x` srcset candidate and a
DPR-sized canvas) confirms the risk is real: the DPR-2 context changes layout (`margin-left`,
`width`), `srcset` selection and canvas backing dimensions; the CDP clip capture leaves all of them
untouched.

**Detail gain is real, not interpolation.** On the button-label crop at 2×:

| Metric | CDP 2× | bicubic upscale of canonical |
| --- | --- | --- |
| strongest luminance edge | 255.99 | 128.55 |
| 99th-percentile edge | 154.70 | 88.12 |
| mean luminance difference to the bicubic upscale | 2.477 (out of 255) | — |

Box-downsampling the 2× capture reproduces the canonical capture (mean difference 0.93/255), and the
state probe is identical before and after the capture — same page, same layout, twice the raster
density.

**Rule.** A supplemental artifact may only be used for inspection when its recorded state signature
matches the canonical state of the same viewport. `compatibility.evidenceUse` is
`interchangeable-geometry` when equivalent, `detail-only` when it is a true capture of a different
state (never used by the Studio), and `rejected` when the probe failed. The Studio refuses any
artifact whose `compatibility.equivalent` is not `true`.

---

## 4. Supplemental artifact model

`supplemental.json`:

```jsonc
{
  "schemaVersion": "1",
  "kind": "supplemental-evidence",
  "runId": "…",
  "createdAt": "…",
  "generator": { "toolVersion": "0.6.1", "playwright": "1.56.1", "chromium": "…", "node": "…" },
  "capture": {
    "method": "cdp-page-capture-screenshot-clip",
    "density": 2,
    "densityUnit": "rasterPxPerCssPx",
    "cssToRaster": "rasterPx = (cssPx - originCss) * density",
    "canonicalDensity": 1,
    "canonicalReplaced": false
  },
  "pages": [{
    "id": "sup_page_mobile",
    "role": "page-snapshot-2x",
    "path": "supplemental/pages/mobile@2x.png",
    "sha256": "…", "bytes": 0,
    "runId": "…", "viewportId": "mobile",
    "css": { "viewport": {"width":375,"height":812}, "document": {"width":375,"height":1956} },
    "raster": { "width": 750, "height": 3912 },
    "density": 2,
    "capture": {
      "mode": "full-page",
      "boundsCss": {"x":0,"y":0,"width":375,"height":1956},
      "scroll": {"x":0,"y":0},
      "originCss": {"x":0,"y":0},
      "mapping": {"scaleX":2,"scaleY":2,"rasterToCss":"css = raster / 2"}
    },
    "environment": { "devicePixelRatio": 1, "chromium": "…", "reducedMotion": "reduce",
                     "colorScheme": "light", "locale": "en-US", "timezoneId": "UTC" },
    "state": { "geometryHash": "…", "textHash": "…", "elements": 0, "media": {…}, "fonts": "loaded",
               "images": [], "canvases": [], "scrollbar": 0 },
    "canonical": { "path": "viewports/mobile/page.png", "sha256": "…", "raster": {"width":375,"height":1956} },
    "compatibility": {
      "equivalent": true,
      "basis": "same-page-state-probe",
      "evidenceUse": "interchangeable-geometry",
      "checks": ["dpr","media","geometry","computed","fonts","images","canvases","scrollbars","text","documentSize"]
    }
  }],
  "counterfactuals": [ /* … section 6 … */ ]
}
```

Every field the brief requires is present: artifact identity, checksum, source recording, viewport,
CSS viewport and document dimensions, raster dimensions, effective capture density, capture mode and
bounds, scroll position, capture origin, CSS-to-raster mapping, capture environment and relevant page
state, and the relationship to the canonical artifact.

---

## 5. Decision D-26 — resolution-aware camera

The camera continues to work in **CSS pixels**; nothing about the raster density changes a measured
value, an overlay position or a selection. The page layer is laid out at CSS document size and the
camera scales it once. A 2× asset changes only which bitmap the browser paints into that layer:

* `rasterPx = cssPx × density` for the asset; the layout box of the image stays `document.css`.
* Overlays are positioned in window CSS coordinates from `camera.projectRect(element.rect)` — they
  never read the raster size.

**Useful magnification.** Let `d` be the source density of the asset being shown (raster px per CSS
px: 1 for canonical, 2 for supplemental), `D` the Studio display's `devicePixelRatio`, and `z` the
CSS-pixel zoom. A raster pixel is painted across `z · D / d` device pixels, so `z = d / D` is the
zoom at which one raster pixel is exactly one device pixel. Guided presentation caps its zoom at

```
guidedMaxScale = clamp(max(1, d / D), 1, 4)
```

— the canonical 1× cap is the `d = 1` case, so an old recording behaves exactly as before; a 2×
supplemental capture on a DPR-1 display allows 2×; on a DPR-2 display it stays at 1× but is sharper.
The cap is never a constant chosen by taste: it is derived from the recorded raster detail, the
display's pixel ratio, and the actual display region (which shapes the framing through
`focusTarget`'s safe-box fraction). Manual zoom and pan remain available beyond the guided cap, as in
4.1.3.

**Artifact switching** is a swap of the `<img>` source after `decode()` resolves: the canonical image
stays visible until the supplemental bitmap is ready, so there is no blank flash and no stale frame.
If the supplemental fails to decode or is not equivalent, the canonical image stays. The camera is
not re-framed by the swap because the CSS geometry is unchanged; a test asserts zero overlay drift.

---

## 6. Visual counterfactual: experiment, alignment, outcomes

The existing experiment is extended, not replaced. `CauseInspector.counterfactual()` keeps its
exact return shape (the report's `CauseCounterfactualV4` stays closed). A second entry point,
`counterfactualWithVisuals()`, runs the same experiment in the same isolated context and also
captures the images. Sequence, in order:

1. establish the original page state in a fresh isolated context (never the audited page);
2. identify the representative element and the winning declaration (already done by attribution);
3. read the original computed value and its document rect; re-read to detect dynamic state;
4. capture the **before** image of the element + 24 px margin at density 2;
5. apply the bounded experimental declaration change in memory;
6. wait for layout/rendering stabilisation (two animation frames, `fonts.ready`, then two stable
   value reads);
7. re-measure the property and the rect;
8. capture the **after** image with the same clip;
9. record the outcome and the metadata below;
10. dispose of the isolated context (the audited page and the source files are untouched).

**Alignment.** Before and after share the viewport, scroll position, document dimensions, density
and clip. The after rect must lie inside the before clip (the 24 px margin absorbs realistic growth);
if it does not, the after image is captured with its own clip and the pair is marked
`aligned: false` — the UI then shows two separately labelled images instead of an aligned divider.

**Outcomes** (`outcome` in the sidecar), never forced into success:

| outcome | when | presentation |
| --- | --- | --- |
| `confirmed` | value moved to the expectation, stable reads, both images aligned | before/after comparison, "numeric + visual verified" |
| `numeric-only` | numeric confirmation, images unavailable | numbers, canonical screenshot, explicit "no visual artifact" |
| `not-achieved` | experiment applied but the value did not reach the expectation | before/after shown, labelled "did not reach the expected value" |
| `inconclusive` | a read was unstable (dynamic state) | numbers + whatever images exist, labelled inconclusive |
| `unavailable` | no declaration / declaration not found / capture failed | numeric explanation only; stated reason |

**Scope honesty.** The entry records `representative: true`, the representative selector/viewport and
`affectedCount`; `verificationScope` is `representative-element-only` with the sentence that the
other findings sharing the cause were grouped, not independently re-tested. The UI states the
affected count and never implies a run-wide experiment.

```jsonc
{
  "causeId": "c_…", "findingId": "f_…", "viewportId": "mobile",
  "selector": "#card-basic", "property": "border-top-left-radius",
  "representative": true, "affectedCount": 9,
  "verificationScope": "representative-element-only",
  "declaration": { "file": "/workshop.css", "line": 90, "column": 5, "selector": ".card",
                   "text": "border-radius: var(--radius-card);", "value": "var(--radius-card)" },
  "experimental": { "property": "border-top-left-radius", "value": "12px", "text": "border-top-left-radius: 12px" },
  "before": { "value": "10px", "numeric": 10, "rectCss": {…}, "stable": true },
  "expected": { "value": "12px", "numeric": 12 },
  "after": { "value": "12px", "numeric": 12, "rectCss": {…}, "stable": true },
  "confirmed": true, "outcome": "confirmed", "reason": null,
  "aligned": true,
  "alignment": { "basis": "identical-clip", "clipCss": {…}, "density": 2,
                 "viewport": {…}, "scroll": {"x":0,"y":0}, "document": {…} },
  "images": {
    "before": { "id": "sup_cf_<cause>_before", "path": "supplemental/counterfactual/<cause>-before.png", "sha256": "…", "bytes": 0, "raster": {…} },
    "after":  { "id": "sup_cf_<cause>_after",  "path": "supplemental/counterfactual/<cause>-after.png",  "sha256": "…", "bytes": 0, "raster": {…} }
  },
  "environment": { "method": "cdp-clip-scale", "devicePixelRatio": 1, "isolated": true, "waitedMs": 0 },
  "knownDifferences": [
    "captured in an isolated context; the audited page and its canonical evidence were not modified",
    "the experimental declaration was applied in memory and disposed with the context"
  ]
}
```

**Disclosure.** Guided journeys reveal the after image only at the `verify` beat. Chronological
replay reveals a cause's visuals only once the playhead has passed the recorded `cause.counterfactual`
event (the existing availability marker — no event log change). A recording without a sidecar falls
back to the numeric counterfactual it has always shown.

**Grouped causes** reuse the one representative experiment and its images for every affected finding;
no new experiment is run per affected element and no image is duplicated.

---

## 7. Configuration (existing conventions)

* Config v4 gets an optional, additive block:
  ```json
  "evidence": { "highResolution": true, "counterfactualVisuals": true }
  ```
  Absent → both off → the run is byte-identical to 4.1.4 (golden tests stay valid).
* CLI flags override/enable: `--hi-res-capture`, `--counterfactual-visuals`.
* The Studio's new runs request both; `STUDIO_EVIDENCE=canonical` switches the Studio back to the
  standard capture for tests and low-cost runs.
* Defaults are chosen from measured cost (benchmark in the evidence package), not asserted.

---

## 8. Files this milestone will touch

| Layer | File | Change |
| --- | --- | --- |
| Engine | `src/supplemental.ts` (new) | state probe, PNG raster size, high-res page capture, sidecar writer, outcome model |
| Engine | `src/evidence.ts` | CDP clip capture helper, high-res page snapshot |
| Engine | `src/root-cause.ts` | `counterfactualWithVisuals()`; `counterfactual()` unchanged |
| Engine | `src/audit-catalog.ts`, `src/audit.ts` | `evidence` options wiring; sidecar assembly |
| Engine | `src/config.ts`, `src/contracts.ts`, `src/cli.ts` | optional `evidence` config + flags |
| Integrity | `src/manifest.ts` | supplemental roles + sidecar referential checks |
| Studio | `studio/server.mjs` | request supplemental capture; `STUDIO_EVIDENCE=canonical` |
| Studio | `studio/public/app.js`, `lib/camera.js`, `lib/presentation.js`, `styles.css`, `index.html` | sidecar load, density-aware camera, verify-beat visual counterfactual, detail badge |
| Fixtures | `fixtures/counterfactual-negative.html`, `fixtures/hires-incompatible.html`, catalogs/configs | controlled negative scenarios |
| Scripts | `scripts/benchmark-phase415.mjs`, `scripts/capture-phase415.mjs`, `scripts/phase415-evidence.py`, `scripts/verify-phase415-runtime.mjs` | benchmarks, evidence, validation |
| Tests | `tests/hires-415.test.mjs`, `tests/counterfactual-415.test.mjs`, `tests/phase415-*.test.mjs` | metadata, mapping, compatibility, outcomes, camera, disclosure, compatibility with old runs |
| Docs | this file, `docs/report.md`, `docs/studio.md` (ASCII append), `CHANGELOG.md`, `PRODUCT_BIBLE.md` | decisions and usage |
