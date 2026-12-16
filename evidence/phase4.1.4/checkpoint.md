# Phase 4.1.4 checkpoint ledger

| # | Work package | State | Evidence |
| --- | --- | --- | --- |
| A | Presentation contract (pure, testable) | done | `studio/public/lib/presentation.js`; `tests/phase414-presentation.test.mjs` 24/24 |
| B | Property-specific families (radius, geometry, box, colour, text fallback) | done | family captures in `beats/family-*.png`, `contact-sheet-families.png`; ratios and no-scale-leak tests |
| C | Generalized contextual inspector (pass / unsupported / ambiguous / no-cause) | done | `journeySubject`, `renderDiagnosis`, `renderVerification`, `renderCompletion`; `passing-text`, `unsupported-text` journeys |
| D | Continuous director (single / component / cause / run; pause / next / prev / skip / replay / speed) | done | `sequence.js`; P1, P4, P7; `#journey-bar` |
| E | Cross-viewport continuity | done | P5; `cross-viewport-1-mobile.png` … `-3-desktop.png`; subjects ordered by recorded viewport order |
| F | Live vs replay honesty | done | P6; `GUIDED` / `REPLAY` / `RECORDED` / `LIVE` states in `renderMode` |
| G | Disclosure integrity (no value-bearing beat captions) | done | legacy `buildBeats` removed from `inspection.js`; 27/27 disclosure checks in `artifact-validation.json` |
| H | Runtime generalization at four window sizes | done | `runtime-matrix.json`: 40/40 checks at 1366×768, 1536×960, 1600×1000, 1920×1080 |
| I | Verification and negative controls | done | five negative controls in the presentation suite; P1–P7 in `tests/phase414-journey.test.mjs` |

## Recorded evidence (this directory)

| File | Numbers |
| --- | --- |
| `runtime-matrix.json` | `ok: true`, `exitReason: pass`, 40/40 checks, session clean |
| `timeline.json` | 84 beats over 9 journeys, 3 viewports, timestamps 21.63 s → 115.42 s |
| `beats/` | 84 runtime captures, one per presented beat |
| `video/continuous-run.webm` | the whole session, 111 s, VP8 1600×1000 |
| `artifact-validation.json` | 146/146 checks, 27/27 disclosure, video offset −1.13 s measured by frame match |
| `capture-manifest.json` | run `69aa28f3-8024-47e0-a174-19232c3e5f8f`, 9 journeys, grouped cause with 9 affected findings |
| `contact-sheet-families.png` | measure + compare for radius, geometry, box, colour, passing text, unsupported text |
| `contact-sheet-run.png` | the continuous run, 28 beats |

## Judgements made while verifying (recorded so they can be argued with)

1. **A multi-subject sequence presents recorded findings only.** 362 passing checks are summarised in
   the journey bar, not narrated. A single selection is still presented whatever its status — that is
   how a pass or an unsupported check is explained.
2. **The floating panels are allowed to overlap the device frame.** HF02 established that the rail
   and the inspector float over the stage while the camera keeps the *target* clear; the runtime
   matrix therefore requires the device window to stay inside the stage and above the footer, and
   requires the Lens never to cover the framed target. Both are proven independently (checks d, f, i).
3. **The step rail compacts during a journey.** The banner already names and explains the beat, so
   the chips drop their second line (57.3 px → 30.5 px) instead of being crushed. The matrix requires
   the chip row to stay ≥ 22 px and the footer's published height to match its real height.
4. **`Cause` is disabled when the selection has no recorded cause** rather than silently presenting
   an empty sequence.

## Defects found by this milestone's own checks

1. Closed inspector widened the document (`scrollWidth` +368…+408 px) → `.workspace { overflow-x: clip }`.
2. Footer height was a constant while its rows needed more, crushing the step rail (57 px → 7 px) →
   measured, published `--director-h`.
3. `ensureStageHeight()` hard-coded a 96 px footer and measured a hidden banner, so the stage
   overflowed its row and the device painted under the journey bar → live geometry, clamped to the row.
4. The measure illustration could be scaled by the withheld expectation (radius and geometry) →
   both fit the measured value alone, with regression tests.

## Inherited gates, re-run against the final revision

| Gate | Result |
| --- | --- |
| `npm test` | **154/154 pass**, exit 0 (963.8 s) |
| `node scripts/verify-phase414-runtime.mjs` | **40/40** checks at four window sizes, `ok: true`, run `d738bcbf-097f-4fa0-9f59-5bb40ac74ced` |
| `node scripts/capture-phase414.mjs` | 9 journeys, 84 beats, 0 console errors, run `69aa28f3-8024-47e0-a174-19232c3e5f8f` |
| `python scripts/phase414-evidence.py` | 146/146 checks, 27/27 disclosure checks, exit 0 |
| `node scripts/render-integrity.mjs` | exit 0 (Studio on 4400) |
| `node scripts/verify-hf02-runtime.mjs` | 15/15, exit 0 (Studio on 4400) |

One defect the HF02 gate caught during this milestone: `reconcileJourney()` ended the journey when the
inspected viewport changed, so switching to another viewport and back lost the lens. The journey is now
bound to the recorded subject (element + property) rather than to the viewport, and returns to its
surfaces when the viewport returns. `tests/journey-4.1.2.test.mjs` and
`tests/phase414-journey.test.mjs` both re-pass.

* The visual review is deterministic only: no vision model is available in this environment, so no
  claim here depends on a model's judgement of a screenshot.
