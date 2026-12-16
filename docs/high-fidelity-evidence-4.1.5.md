# Phase 4.1.5 — High-fidelity evidence and visual counterfactual

**Architecture decision record, written before the production integration.**
Status: implemented and verified (2026-12-16). Pilot measured (`scripts/pilot-hires-415.mjs`,
`evidence/phase4.1.5/pilot/`), preflight closed (`evidence/phase4.1.5/preflight/`). Sections 1–8 fix
the contract the implementation had to satisfy and are kept as written; **section 9 records what
was actually built and measured, including where the implementation departs from the plan.**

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

---

## 9. Implementation record and measured results

### 9.1 What was built

| Layer | File | Actual change |
| --- | --- | --- |
| Engine | `src/supplemental.ts` (new) | page-state probe, state comparison, PNG raster size, CDP clip capture (`Page.captureScreenshot`, `clip.scale = 2`), supplemental page capture and compatibility verdict, sidecar types and writer/reader, outcome classification |
| Engine | `src/root-cause.ts` | shared experiment core with `counterfactualWithVisuals()` (before/after clip capture, stability detection, alignment); `counterfactual()` keeps its exact 4.1.4 return shape |
| Engine | `src/audit-catalog.ts` | `evidence` options, high-res capture after the canonical snapshot, visual experiments and sidecar assembly, `page.highres.captured` / `cause.counterfactual.visual` / `supplemental.written` events, non-silent `counterfactual_visual_failed` recording |
| Engine | `src/audit.ts`, `src/config.ts`, `src/contracts.ts`, `src/cli.ts` | `evidence` config block on schema 4, `--hi-res-capture` / `--counterfactual-visuals` flags, flag-over-config precedence, warn-and-ignore for v1/v2 |
| Integrity | `src/manifest.ts` | `supplemental-manifest` / `supplemental-page` / `supplemental-counterfactual` roles; sidecar schema/kind/runId, artifact existence and sha256, canonical immutability, unreferenced supplemental files, supplemental files without a sidecar |
| Studio server | `studio/server.mjs` | `--hi-res-capture --counterfactual-visuals` for new runs unless `STUDIO_EVIDENCE=canonical`; `/api/health` reports `evidence`; `GET /api/runs/:id/supplemental` (200 with null for old runs); two negative-example fixtures |
| Studio client | `studio/public/lib/camera.js` | `sourceDensity`, `displayDpr`, `usefulMaxScale = clamp(sourceDensity / displayDpr, 1, 4)` |
| Studio client | `studio/public/app.js`, `index.html`, `styles.css` | sidecar fetch and client-side validation; 2× page layer preload/swap with chronological gating and canonical fallback; `Detail 2×` badge; derived `guidedMaxScale()`; verify-beat visual counterfactual (modes, divider, scope, outcome wording); manual-inspection block; `STUDIO_EVIDENCE` reporting |
| Fixtures | `fixtures/counterfactual-negative.html`, `fixtures/counterfactual-growth.html`, `fixtures/hires-incompatible.html` + catalogs and configs | failed experiment (logical `block-size` pins the height), geometry growth beyond the clip, resolution-sensitive page |
| Tests | `tests/hires-415.test.mjs` (8), `tests/counterfactual-415.test.mjs` (7), `tests/phase415-camera.test.mjs` (7), `tests/phase415-verify.test.mjs` (7) | metadata, additive contract, sharpness, mapping, compatibility, tamper rejection, outcome truthfulness, camera cap, zero drift, verify-beat modes/divider/keyboard/reduced motion, old recordings, canonical-only Studio |
| Scripts | `scripts/verify-phase415-runtime.mjs`, `scripts/benchmark-phase415.mjs` + `scripts/bench-mem-hook.mjs`, `scripts/negative-phase415.mjs`, `scripts/capture-phase415.mjs`, `scripts/phase415-evidence.py` | runtime matrix, benchmark, negative controls, capture, independent evidence validation |

**Departures from the plan in sections 1–8** (all recorded here rather than silently):

1. **Capture helpers live in `src/supplemental.ts`; `src/evidence.ts` is unchanged.** Keeping the
   canonical capture/writing path untouched was the safer way to guarantee byte-identical
   canonical artifacts.
2. **`events.jsonl` is not byte-identical in a supplemental run.** The plan said "report.json,
   events.jsonl and canonical screenshots are byte-identical". In fact a supplemental run adds
   `page.highres.captured`, `cause.counterfactual.visual` and `supplemental.written` events (the
   Studio needs recorded availability markers). Canonical screenshots are byte-identical; report
   values and schema are unchanged; a run with the flags off emits none of these events and its
   event log is exactly what 4.1.4 emitted.
3. **Availability is gated by the new events** (`page.highres.captured`, per viewport;
   `cause.counterfactual.visual`, per cause), not by the numeric `cause.counterfactual` event that
   the report assembly emits afterwards.
4. **`studio/public/lib/presentation.js` is unchanged.** The visual counterfactual is a verify-beat
   surface, implemented in `app.js` with its own styles; no new renderer family was needed.
5. **The guided cap formula is exactly `clamp(max(1, d / D), 1, 4)`** where `d` is the density of
   the page artifact usable at the current playhead and `D` is the display's device pixel ratio.
6. **`run.analysis.durationMs` was corrected.** It previously stored an epoch timestamp; it is now
   measured from the first root-cause attribution to report assembly. This is the one value change in
   schema-4 reports; it is a bug fix, not a schema change.
7. **`src/config.ts` encoding was repaired** (one non-UTF-8 byte) while adding the `evidence` block.

### 9.2 Measured results

All numbers below are on the development machine (Windows, Node v26.12.1, Playwright 1.56.1,
16 logical CPUs) and were produced by the scripts named; no vision model was used anywhere.

**Engine and tests**

- Baseline before the milestone (`eb123c0`, recorded in the preflight): 154/154 tests, golden and
  manifest checks green; no evidence flags produced any supplemental file.
- New engine tests: `tests/hires-415.test.mjs` 8/8, `tests/counterfactual-415.test.mjs` 7/7.
  They prove: a supplemental run leaves every canonical artifact byte-identical and report values
  unchanged; the 2× page is real raster (max edge 1.4×+ a bicubic upscale; box-downsampled it matches
  the canonical capture); CSS→raster mapping holds for real elements; a DPR-2 capture of a
  resolution-sensitive page is marked `detail-only` while the CDP capture in DPR-1 is equivalent;
  six tampering cases are rejected; the failed experiment yields identical before/after pixels and
  the colour experiment swaps 231 purple pixels for 231 blue pixels; the radius experiment measures
  ≈10.1 px → ≈12.1 px from the pixels.
- New Studio browser tests: `tests/phase415-camera.test.mjs` 7/7, `tests/phase415-verify.test.mjs`
  7/7. They run the real Studio: 2× layer at native size, badge, chronological gating, 0 px overlay
  drift across canonical↔2×, derived cap (2, 1.6, 1, 4, fallback 1), client rejection of four
  tampered sidecars with canonical fallback, canonical-only Studio, legacy recording fallback,
  verify-beat modes and keyboard divider, no experimental image before verify, not-achieved and
  non-aligned honesty, grouped scope text, reduced-motion context.
- Adapted tests: `hf02-taskD` D4/D6 now test the derived cap (2× for the supplemented Studio run on
  a DPR-1 display, 1× when supplemental evidence is absent); `studio.test` reflects 10 fixtures.

**Runtime matrix — `evidence/phase4.1.5/runtime-matrix.json`** (`scripts/verify-phase415-runtime.mjs`,
61 s): **71/71 checks, `checksOk: true`, `sessionOk: true`**, zero page errors, zero console errors,
zero bad responses. At 1366×768, 1536×960, 1600×1000 and 1920×1080: the 2× layer is active with the
`Detail 2×` badge and native raster size; switching canonical↔2× moves no annotation/window; the
verify comparison sits inside the reserved drawer, fits the window, covers no part of the framed
target, and the target remains inside the device window and camera safe box; journey bar and footer
stay inside the window and clear of the stage head; device window stays above the footer; stage
height ≥ 380 px; no horizontal overflow; divider works (`30%` clip and readout) and fits the drawer;
no experimental image appears before verify; guided scale ≤ 2. The legacy recording check at
1366×768 confirms 1× canonical evidence, cap 1 and numeric proof only. The failed-experiment example
at 1536×960 shows `not-achieved` with identical before/after pixels.

**Benchmark — `evidence/phase4.1.5/benchmark.json` / `.md`** (`scripts/benchmark-phase415.mjs`):

| | canonical | supplemental | delta |
| --- | ---: | ---: | ---: |
| audit wall time (mean of 2) | 4.21 s | 6.03 s | +1.82 s (1.43×) |
| peak RSS (mean) | 109.9 MB | 112.3 MB | +2.4 MB |
| run directory | 1.79 MB | 2.36 MB | +0.57 MB (+32%) |
| Studio image decode (mobile page, median) | 7.5 ms | 26.2 ms | +18.7 ms |
| click-to-report load | 895 ms | 808 ms | within noise |
| one 7-beat subject journey (settle) | 881 ms | 918 ms | +37 ms |
| Studio server RSS peak | 74–78 MB | (same server) | — |

The 1.82 s extra audit time breaks down into ≈0.73 s for the three 2× page captures (mobile 177 ms,
tablet 277 ms, desktop 277 ms) and ≈1.7 s spanning the seven visual experiments (the intervals
overlap report assembly only in part; the rest of the delta is sidecar assembly and variation). The
0.57 MB extra is 453 KiB of 2× pages, 89 KiB of counterfactual images and 29 KiB of sidecar. Page heap
delta after three repeated journeys was noisy (1.4 MB vs 2.5 MB, GC uncontrolled) and is reported for
transparency, not as a claim.

**Negative controls — `evidence/phase4.1.5/negative/`** (`scripts/negative-phase415.mjs`): six
tampering cases (sidecar foreign run, edited 2× image, unreferenced supplemental file, missing
counterfactual image, canonical snapshot replaced with the 2× file, supplemental files without a
sidecar) all rejected by `verifyRun`; a `(min-resolution: 2dppx)` page measures 36 px at DPR 1 and
52 px at DPR 2 (geometry hash, media query and DPR all differ), the CDP capture in DPR 1 is
equivalent and a capture declared against the DPR-2 state is `detail-only`; the failed experiment has
mean pixel diff 0; the growth experiment's before/after rasters are 416×168 and 416×496 with
`aligned: false`; colour counts 231→0 purple and 0→231 blue.

**Capture — `evidence/phase4.1.5/{timeline.json,capture-manifest.json,video/,beats/,artifacts/}`**
(`scripts/capture-phase415.mjs`, 1600×1000, DPR 1): one continuous recording (10.2 MB) of 65 beat
captures across five journeys — a five-subject continuous run (35 beats), the card-radius verify
with all four views plus divider at 30% and 50% (11), the footer-link colour verify (2), the failed
experiment (9), the geometry growth (8) — with zero console errors. Full copies of the three runs
are included under `artifacts/` so the validator re-reads the sidecar, report and PNGs independently.

**Independent evidence validation — `evidence/phase4.1.5/artifact-validation.{json,md}`**
(`scripts/phase415-evidence.py`): the recording is decoded with ffmpeg at 2 fps and every timeline
beat is matched to the frames around its recorded second; the copied artifacts are re-hashed and
re-measured; comparisons at identical display scales, coordinate mapping, contact sheets and
counterfactual pixel checks are written under `evidence/phase4.1.5/`.

**Independent evidence validation — `evidence/phase4.1.5/artifact-validation.{json,md}`**
(`scripts/phase415-evidence.py`, run against `evidence/phase4.1.5`, no vision model): **319/319
checks passed.**

- **Video ↔ timeline.** The 10.2 MB recording decodes to 212 frames at 2 fps (105.8 s). All **65/65**
  beat screenshots match a frame within the ±3 s window (agreement min 0.9802, median 0.985, max
  0.991 on the 4.1.4 luma convention; a stricter max-RGB-channel variant gives 0.947–0.980). The
  measured clock offset is −1.12 s median, **max |offset| 1.69 s**, so the timeline demonstrably
  describes this recording.
- **Coverage.** The continuous run captured 5 subjects × 7 beats (35 entries, every beat kind
  present per subject, all at `imageDensity: "2"` with the `Detail 2×` badge); the card-radius verify
  has all five views (side, after, before, divider 30%, divider 50%, divider visible with split and
  slider value); the colour verify, the `not-achieved` failed experiment and the `aligned: false`
  growth experiment are all present with the expected values, mode sets and no divider for the
  non-aligned pair.
- **Artifacts.** For all three runs: sidecar schema/kind/runId, every referenced image present with
  a matching sha256 and the recorded raster, 2× pages exactly `CSS × 2`, canonical pages exactly the
  CSS document, and box-downsampled 2× vs canonical mean |Δ| = **0.72/255** (page 1× display
  comparison, 375×240 CSS region).
- **Detail gain at identical 2× display scale** (button label, 602×72 display px): native 2× max
  gradient **255.99** / p99 **154.7** vs bicubic upscale of the canonical capture **136.75 / 91.71**;
  luminance levels 164 vs 43 at 1×.
- **Coordinate mapping.** Four real element regions (`#card-basic` radius, `#basic-cta` height,
  `#footer-link` colour, `#email` radius at desktop): best offset **(0, 0)** for all four with
  margin 1.84/2.24/2.43/0.22 over the second-best offset; content mean |Δ| 1.09/1.29/6.67/0.01.
- **Counterfactual pixel facts.** Radius corner fit **10.125 → 12.125 CSS px** (declared 10 → 12,
  fit error 0.14/0.42 of the sampled area); colour **231 purple → 0** and **0 blue → 231** in the
  same 503 changed pixels; height 12 550 changed px (10.7 %); padding 10 937 (3.3 %); width 755
  (4.5 %); `#email` 73 changed px, **100 % inside the top-left 20×20 CSS px corner box** (the
  expected localisation for a 2 px radius change whose clip is 1070×176); failed experiment
  **mean |Δ| = 0** with `not-achieved`; growth rasters **416×168 → 416×496** with `aligned: false`.
  Every sidecar value equals the report's counterfactual value.
- **Deliverables written by the validator**: `comparisons/page-1x-display.png`,
  `comparisons/detail-2x-display.png`, `comparisons/divider-pair.png`,
  `comparisons/coordinate-mapping.json`, `contact-sheet-beats.png` (65 labelled beats) and
  `contact-sheet-counterfactual.png` (all 10 before/after cases).

**Full regression — `evidence/phase4.1.5/full-regression.txt`**: the complete `npm test` output for
the final tree (the suite grew from 154 to 183 tests: the 29 new ones in the four `*415*` files,
with `hf02-taskD` and `studio.test` adapted). The inherited gates (`render-integrity`,
`verify-hf02-runtime`, `verify-phase414-runtime`, `phase414-evidence`, `hf02-evidence`) were run at
the baseline commit and are recorded under `evidence/phase4.1.5/preflight/gates/`; the post-change
runtime promises are re-proved by the runtime matrix and the independent validator above.

### 9.3 Honest limitations

- **No vision model.** Nothing in this milestone judges a picture by looking at it. "Sharper",
  "genuine change", "pixel-aligned" and "identical" are arithmetic statements about pixels, and the
  matching of video frames to beat screenshots uses pixel agreement, not semantic understanding.
- **Headless DPR 1 for capture and runtime checks.** The DPR-2 display branch of the magnification
  rule is verified against the camera contract (`usefulMaxScale` with `displayDpr = 2`, 1.25, 1)
  and in unit-level state comparison, but no physical DPR-2 display was driven.
- **Representative-only experiments.** A grouped cause's experiment verifies one representative
  element; the other affected findings are grouped, not independently re-tested. The UI and the
  sidecar state the count and scope rather than implying broader verification.
- **Client-side checks are defence in depth, not the integrity root.** The browser re-validates
  runId, compatibility, raster/CSS ratio and the canonical snapshot hash; full artifact checksums are
  enforced by `verifyRun()` / the manifest on disk. The Studio trusts its own server's run directory.
- **Benchmark scope.** Audit cost was measured on the workshop fixture only; timings are wall-clock
  on one machine and include Chromium launch in neither mean (they exclude it only in the warm-up).
  Page heap deltas are dominated by GC timing and are not used as a claim.
- **`detail-only` captures are never used by the Studio**, but the engine still records them when a
  caller explicitly probes a different state; they are honest evidence of incompatibility rather than
  rejected files.
- **The failed and growth examples use purpose-built fixtures** (`fixtures/counterfactual-negative.html`,
  `fixtures/counterfactual-growth.html`). They exercise real engine paths (attribution, experiment,
  capture, classification), not synthetic sidecars.

### 9.4 Defaults chosen from the measurement

- **CLI and config: off.** A library or CI run pays nothing and writes no extra files unless asked;
  report/canonical output is unchanged.
- **Studio: on.** The measured cost is ≈+1.8 s and +0.57 MB per workshop run, +2.4 MB RSS, a 26 ms
  image decode, and no measurable change in load or beat timing on this machine, in exchange for 2×
  inspection detail and the visual counterfactual record. `STUDIO_EVIDENCE=canonical` is the
  documented opt-out and is exercised by tests.

### 9.5 Reproducing the evidence

```powershell
npm run build
node scripts/verify-phase415-preflight.mjs        # pre-conditions and baseline gates
node scripts/verify-phase415-runtime.mjs          # 71-check runtime matrix (own Studio port 4486)
node scripts/benchmark-phase415.mjs               # audit + Studio benchmark (own Studio port 4485)
node scripts/negative-phase415.mjs                # negative controls (port 4173 free)
node scripts/capture-phase415.mjs                 # video/beats/artifacts (own Studio port 4474)
& "C:\Users\phcar\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" scripts/phase415-evidence.py
node scripts/verify-phase415-claims.mjs           # documented numbers vs evidence JSON (86 claims)
node scripts/checkpoint-phase415.mjs              # evidence/phase4.1.5/checkpoint.json
npm test                                          # full regression
```

Port 4173 is a global singleton; run these one at a time. The full command list and evidence map are
in [evidence-supplemental-4.1.5.md](evidence-supplemental-4.1.5.md).
