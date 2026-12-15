# Phase 4.1 — Implementation report

**Status: ENGINEERING VERIFIED · VISUAL EVIDENCE CAPTURED · HUMAN PRODUCT ACCEPTANCE PENDING**

Date: 2026-12-15 · Version 0.6.0 · 69 automated tests passing.

---

## 1. What changed in the experience

The Studio is now a stage-first inspection instrument. The inspected page occupies **82 % of
the workspace width** (baseline: 59 %), the diagnosis panel floats over it instead of
competing with it, and a camera lets you move from the whole rendered page to a single CSS
declaration's effect without losing where you are.

| Before (Phase 4) | After (Phase 4.1) |
| --- | --- |
| 7 stacked panel sections, all visible | 2 rail tabs: **Run** and **Inspect** (components + findings + chapters) |
| Stage 59 % of workspace width | Stage **82 %**; diagnosis panel floats over it |
| 1 668 interactive controls, 1 451 below 24 px | **228 controls, 149 below 24 px** (132 are scrubber ticks) |
| Static fitted snapshot | Camera: fit, focus, zoom (0.5–6× fit), pan, reset, per viewport |
| Overlays hard-positioned on the image | Overlays projected through the camera; verified to 1 px at any zoom |
| One cause block with everything at once | Measure → rule → cross-viewport → cause → proof → evidence, staged |
| Proof shown without scope | Proof names the representative element and states that one test stood for N findings |
| 1 439 raw events to scrub | 6 inspection steps (observe, focus, measure, compare, diagnose, verify) + chapters |
| Event count in the top bar | Execution progress in viewports; playback position in the director |
| 720 scrubber ticks for 1 439 events | **132 sampled ticks** in one readable strip |

## 2. Milestones

| Milestone | Status | What exists |
| --- | --- | --- |
| M01 experience audit | Complete | `docs/ux-baseline-4.1.md`, 6 baseline screenshots, measurements |
| M02 inspection stage | Complete | new shell, design system, stage dominance test |
| M03 camera | Complete | `lib/camera.js`, HUD + keys, 2 tests, recordings |
| M04 measurement system | Complete | overlay families re-anchored, expected-geometry ghost, anchoring test |
| M05 diagnosis journey | Complete | staged panel, competing declarations, affected findings, evidence test |
| M06 counterfactual | Complete | proof block with representative-element scope, honesty test |
| M07 director | Complete | `lib/inspection.js`, steps, chapters, transport, determinism test |
| M08 acceptance | Complete, sign-off pending | 12 screenshots, 4 recordings, 69 tests |

## 3. Architecture

```
studio/public/
  index.html          stage-first shell
  styles.css          design system (surfaces, one signal colour, motion tokens)
  app.js              model projection + rendering + playback (evidence read-only)
  lib/camera.js       page ↔ window projection, fit/focus/zoom/pan, motion
  lib/inspection.js   steps, chapters, pure lookups
```

The camera and the director are pure presentation. Neither can create, alter or infer
evidence: every number, selector, file:line, cause and counterfactual on screen is copied from
the run's events or its `report.json`. `docs/inspection-presentation.md` states the contract.

## 4. Verification

### Automated (69 tests, all passing)

| Suite | Tests | What it proves |
| --- | --- | --- |
| `cli`, `config`, `measurement`, `selector`, `evidence`, `report`, `environment` | 21 | Engine unchanged |
| `golden`, `manifest`, `replay`, `responsive`, `report-v2` | 15 | v1–v3 compatibility, evidence integrity |
| `properties`, `catalog`, `workshop` | 9 | Measurement semantics and catalog behaviour |
| `report-v2`… `root-cause`, `studio` | 18 | Root cause, recognition, Studio contracts |
| **`studio-4.1`** | **6** | Stage dominance, overlay anchoring under zoom, camera interruption, deterministic seeking, evidence fidelity, reduced motion |

The six new tests assert the redesign's promises rather than its pixels:

1. **Stage dominance** — the stage is ≥ 72 % of the workspace and does not resize when the
   diagnosis panel opens.
2. **Anchoring** — the selected element's annotation box matches `camera.projectRect` to
   within 1 px at fit *and* after two zoom steps.
3. **Camera** — focusing centres the element (or pins it to the nearest edge), zoom is relative
   to the fitted page, an interrupting target settles exactly, fit returns to the whole page.
4. **Determinism** — seeking back to an event restores the identical selection, property,
   viewport, position and displayed cause.
5. **Evidence fidelity** — every rendered comparison value appears in the report; the proof
   shows the recorded before/after; the representative-element caveat is present; the shown
   `file:line` is the recorded one.
6. **Reduced motion** — the camera resolves instantly (not shortened) under
   `prefers-reduced-motion`.

### Regression

- `npm test` → **69/69**.
- Golden regression unchanged: `f_167ef3ea78d9`, evidence `395473b2…`.
- v1, v2, v3 recordings and reports still render; report v4 causes unchanged.
- Phase 3 Studio contracts preserved (`.finding-row`, `.vp-table` with `38.00 px`,
  consistency verdicts, `#progress-label` = `3 / 3 viewports`, offline replay, REPLAY label).

## 5. Acceptance checklist

| # | Scenario | Evidence | Result |
| --- | --- | --- | --- |
| A | Passing inspection | `evidence/phase4.1/08-passing-component.png` | Captured |
| B | Failing property with verified root cause | `02-verified-root-cause.png` | Captured — cause `/workshop.css:90:5`, proof `10px → 12px` |
| C | Grouped cause across elements | `03-grouped-cause.png` | Captured — 9 affected findings, one declaration |
| D | Responsive viewport transition | `05-viewport-transition.png`, `recordings/viewport-transition.webm` | Captured |
| E | Ambiguous / unsupported attribution | `07-ambiguous-attribution.png` | Captured — `#legacy-cta` classified ambiguous, no defect |
| F | Counterfactual comparison | `04-counterfactual-zoom.png`, `recordings/root-cause-counterfactual.webm` | Captured |
| G | Playback pause / seek / resume / replay | `10-playback-paused.png`, `recordings/playback-control.webm` | Captured |
| H | Reduced motion | `12-reduced-motion.png` | Captured + test |
| I | Large recording with chapters | `09-chapters.png`, `recordings/journey-full.webm` | Captured — 143 chapters |

## 6. Evidence index

| File | Contents |
| --- | --- |
| `evidence/phase4.1/baseline/b01…b06*.png` | The Studio before the redesign |
| `evidence/phase4.1/baseline/measurements.json` | Baseline geometry and target counts |
| `evidence/phase4.1/01-stage-observe.png` | Stage after a completed run |
| `evidence/phase4.1/02-verified-root-cause.png` | Verified cause with declaration and proof |
| `evidence/phase4.1/03-grouped-cause.png` | Nine affected findings, one declaration |
| `evidence/phase4.1/04-counterfactual-zoom.png` | Counterfactual at inspection zoom |
| `evidence/phase4.1/05-viewport-transition.png` | Same element, different viewport |
| `evidence/phase4.1/06-compare-viewports.png` | Three viewports side by side |
| `evidence/phase4.1/07-ambiguous-attribution.png` | Ambiguous classification, no false defect |
| `evidence/phase4.1/08-passing-component.png` | A passing component |
| `evidence/phase4.1/09-chapters.png` | Chapter navigation in a large recording |
| `evidence/phase4.1/10-playback-paused.png` | Manual playback, paused |
| `evidence/phase4.1/11-studio-overview.png` | The complete instrument |
| `evidence/phase4.1/12-reduced-motion.png` | Reduced-motion presentation |
| `evidence/phase4.1/recordings/journey-full.webm` | One uninterrupted inspection journey |
| `evidence/phase4.1/recordings/viewport-transition.webm` | Responsive transitions |
| `evidence/phase4.1/recordings/root-cause-counterfactual.webm` | Cause → counterfactual → zoom |
| `evidence/phase4.1/recordings/playback-control.webm` | Pause, step, chapter, replay |

## 7. How to launch and review

```bash
npm ci
npm run build
npm run studio          # opens http://127.0.0.1:4400
```

1. Pick **Inspection workshop** and run the audit (≈ 60 s at three viewports).
2. The rail switches to **Inspect**; findings appear grouped by cause.
3. Click a finding: the diagnosis panel opens, the camera does not move, the cause is shown
   with its declaration, layer, variable chain and counterfactual.
4. Use `Focus` (`E`), `+`/`−`, drag to pan, `Fit` (`F`), `0` to reset.
5. Click viewport chips to move between widths; use **Compare** to see all three.
6. Use the director: play/pause, `◀`/`▶` events, `«`/`»` chapters, speed, Replay.

To reproduce the evidence: `node scripts/capture-phase41.mjs` (the Studio must be running on
:4400); screenshots and videos are written to `evidence/phase4.1/`.

## 8. Known limitations

1. **Visual sign-off is pending.** The vision-model quota on this machine is exhausted
   (HTTP 429, resets 2026-12-16 16:00 UTC), so no model has judged the captures. Aesthetics,
   hierarchy and legibility have been verified only programmatically and by inspection of the
   rendered DOM geometry — **a human must review the screenshots and recordings**.
2. **The mobile capture is a tall strip.** A 375×1956 page framed faithfully is narrow; the
   alternative (cropping to a phone-shaped frame) would hide evidence. The camera provides
   the detail.
3. **Scrubber target size.** The strip samples 132 ticks at roughly 8×24 px. It is a slider
   with `role="slider"`, arrow keys and a live position readout, not a button grid; WCAG 2.5.8
   exempts this control class, but individual ticks remain below the 24 px guidance.
4. **No side-by-side before/after image for counterfactuals.** The evidence model does not
   capture a post-change screenshot; the proof is numerical and says so. Adding one would
   require an engine change to capture a second image in the isolated context.
5. **Chapters are capped at 240 rendered rows** in the rail; the scrubber reaches every event.
6. **No mobile/tablet Studio layout.** The Studio targets a desktop reviewer; below 1000 px
   the rail hides, below 820 px the diagnosis panel hides.

## 9. Decisions taken without product-owner guidance

See `docs/decisions-4.1.md` (X-01 … X-14). The three with product impact:

- The diagnosis panel floats and starts closed (X-01, X-02) — the stage must never lose size.
- Camera zoom is relative to the fitted page (X-04) so gestures feel identical across captures.
- Counterfactual proofs state their scope explicitly (X-07) — one test is not per-element proof.

## 10. Remaining human acceptance

- Review `02`, `03`, `04`, `11` for hierarchy, readability and whether the page reads as the
  primary subject.
- Watch `journey-full.webm` and judge whether the sequence feels like diagnosis rather than
  navigation.
- Confirm the type scale, spacing rhythm and signal colour are acceptable.
- Confirm the tick density and the 82 % stage share are right for the review workflow.

No Phase 5 work was started. No fixes, crawling, cloud or new audit capabilities were added.
