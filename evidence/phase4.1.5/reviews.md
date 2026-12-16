# Phase 4.1.5 — review record

Three review passes were performed on this milestone: engineering, product/UX, and QA/evidence.
**Disclosure:** independent reviewer subagents were dispatched but could not run in this session
(the Agent Teams provider returned HTTP 403 AUTH failures for every dispatch), so the passes were
carried out in-session against the same source, evidence JSON and running application. The findings
below are concrete and reproducible; each fixed item names where it was fixed and how it is now
guarded. Nothing here is a vision-model judgement.

Each finding is graded P0 (false or misleading claim / broken evidence), P1 (real defect or gap),
P2 (polish).

## 1. Engineering review

| # | Grade | Finding | Resolution |
| --- | --- | --- | --- |
| E1 | P1 | `syncDeviceAssets()` started a fresh 2× bitmap download on every `renderAll()` while a download of the same file was in flight (beats, inspector renders and overlays call `renderAll` repeatedly). Wasteful, and it made the "swap after decode" contract depend on the last request winning. | Added `rig.pendingUrl`: a render that sees the same pending URL returns early. Cleared on load, error and canonical revert. |
| E2 | P1 | Counterfactual image paths from the sidecar were trusted. A crafted or corrupt sidecar could point the comparison at any artifact in the run (for example the canonical page capture) and the UI would paint it as the experiment. | `applySupplemental()` now requires each image path to start with `supplemental/counterfactual/`, contain no `..`, and record a positive raster. A rejected image is dropped, the entry loses `aligned`, and a `confirmed` outcome is downgraded to `numeric-only`; the reason is recorded in `supplementalProblems`. Test: `tests/phase415-camera.test.mjs` tamper case 5. |
| E3 | — | Template-injection audit of `renderCounterfactualVisual`: 38 interpolations — 21 through `escapeHtml`, the rest numeric (`affected`, `String(aligned)`), pre-escaped (`value(...)`) or pre-built fragments whose own fields are escaped. `escapeHtml` escapes `& < > " '`, so attribute contexts are covered. | Verified sound. |
| E4 | — | Lifecycle audit: `applySupplemental()` runs inside `rebuildModel()` *after* `state.report` is assigned on all load paths; live runs rebuild on `supplemental.written`; availability is gated by `page.highres.captured` / `cause.counterfactual.visual`; seeking earlier reverts to canonical; a late `onload`/`onerror` is discarded by the run+viewport+URL token. | Verified sound. |
| E5 | — | Engine failure honesty: a failing experiment emits `error.raised` (`counterfactual_visual_failed`), records a `supplementalProblems` entry, and sidecar assembly falls back to an `unavailable` entry — never a silent omission. | Verified sound. |
| E6 | P0 | (fixed during implementation) `representatives` was filled before the viewports ran, so every cause fell back to `unavailable` with `before: null`. | Population moved into `runCounterfactuals()`; regression covered by `tests/counterfactual-415.test.mjs`. |
| E7 | P1 | (fixed during implementation) `run.analysis.durationMs` in schema-4 reports held an epoch timestamp. | Now measured from the first root-cause attribution through report assembly. |
| E8 | — | Integrity: six tamper cases (foreign run id, edited 2× image, unreferenced supplemental file, missing counterfactual image, canonical replaced with the 2× file, supplemental files without a sidecar) are all rejected by `verifyRun()`; canonical artifacts are byte-identical between a standard and a supplemental run. | Verified by `tests/hires-415.test.mjs` and `scripts/negative-phase415.mjs`. |

## 2. Product / UX review

| # | Grade | Finding | Resolution |
| --- | --- | --- | --- |
| U1 | P1 | The failed experiment's resulting value (`36px`) was painted in the pass colour (green), which reads as success even though the label says "did not reach the expected value". Colour is part of the claim. | The resulting value now uses `data-tone="after-inconclusive"` (warning colour) unless the outcome is `confirmed`, which keeps the pass colour. Asserted in `tests/phase415-verify.test.mjs` for both the confirmed and the failed case. |
| U2 | P2 | The divider's `<output>` was not associated with its range input. | `for="cf-divider"` added. |
| U3 | — | Honesty of the verify surface: the after image carries a `experiment · not applied` stamp, a caption that says "isolated context, not applied", a note that the audited page and source files were not modified and the correction was not applied, a scope line naming the representative element and how many findings share the cause and were not independently re-tested, and outcome-specific wording for `confirmed` / `not-achieved` / `inconclusive` / `numeric-only` / `unavailable`. Non-aligned pairs state that the clips are separate and offer no divider. | Verified sound in source and in the captured `timeline.json` text at all 12 verify beats. |
| U4 | — | "not applied" appears three times (stamp, caption, note). | Deliberately kept: a cropped screenshot of the after image alone must still carry the warning. Recorded here so it is not "fixed" later by accident. |
| U5 | — | Legibility at 1366×768: the comparison lives in a ~360 px drawer and is taller than the drawer body, so it scrolls vertically inside the reserved region; no horizontal overflow, no cover of the framed target, no second readout on the stage. | Measured at four window sizes in `runtime-matrix.json` (71/71). |
| U6 | — | Keyboard and reduced motion: mode buttons are real `<button aria-pressed>` elements, the divider is a labelled range input that responds to arrow keys / Home / End, and reduced-motion contexts keep the same evidence with instant mode switching. | Asserted in `tests/phase415-verify.test.mjs`. |
| U7 | — | Old recordings: no sidecar → canonical 1× evidence, no `Detail 2×` badge, 1× guided cap, numeric proof only, no 404 noise (`/api/runs/:id/supplemental` answers 200 with `null`). | Asserted in `tests/phase415-camera.test.mjs` and the runtime matrix. |

## 3. QA / evidence review

| # | Grade | Finding | Resolution |
| --- | --- | --- | --- |
| Q1 | P0 | `hf02-taskD` D1 (reserved region) still asserted the historical 1× guided cap, while the supplemented Studio run derives 2× — the full suite failed at 1366×768 with scale 1.087. | D1 now asserts the derived cap (`guidedMaxScale() === 2`) exactly as D4/D6 do, keeping the original guarantee: a guided re-frame may not exceed the recorded raster detail. Re-run green. |
| Q2 | P1 | After re-capturing with the final UI, documented capture numbers were stale (video 11.9 → 10.2 MB, 246 → 212 decoded frames, 122.9 → 105.8 s, max clock offset 0.91 → 1.69 s). | Documents updated; a new gate `scripts/verify-phase415-claims.mjs` cross-checks **86** documented numeric claims against the evidence JSON (0 mismatches). |
| Q3 | P1 | The ADR cited 464/91/30 KB for the supplemental additions where the benchmark says 453/89/29 KiB (unit slip: 463 935 bytes is 453 KiB, not 464 KB). | Corrected in the ADR; the claims gate now checks the KiB values. |
| Q4 | — | Evidence completeness against the required list (preflight, full-run sequence, benchmark, canonical-vs-supplemental comparisons, coordinate mapping, before/after artifacts, visual comparisons, successful + unsuccessful experiments, continuous recording with hi-res evidence, visual counterfactual recording, contact sheets, regression, negative controls, runtime + artifact validation, implementation report, checkpoint). `evidence/phase4.1.5/README.md` maps each item to a file. | Verified present. |
| Q5 | P2 | `scripts/__pycache__/` was produced by the Python validator and was untracked noise. | Removed; `__pycache__/` and `*.pyc` added to `.gitignore`. |
| Q6 | — | Prior-milestone evidence (`evidence/phase4.1.4/`, `evidence/phase4.1.5/preflight/`) must not be regenerated or overwritten by gate runs. | `git status` shows no modification under those paths; the 4.1.5 scripts write only into `evidence/phase4.1.5/`. |
| Q7 | — | Test integrity spot checks: the new suites assert measured values (pixel counts, fitted radii, image hashes, scales), not attributes they just set; the "no reveal before verify" test scans the whole DOM for `img[data-experimental]` at every earlier beat; the tamper tests compare the rendered image URL against the canonical path. | Verified by reading the assertions and by the independent validator re-deriving the same numbers from artifacts. |

## 4. Limitations recorded for readers

- **No vision model.** Every visual claim is arithmetic on DOM geometry, PNG pixels or decoded video
  frames. "Sharper", "genuine change", "pixel-aligned" and "identical" are measured statements.
- **Review independence.** As disclosed above, the three review passes were performed in-session
  because reviewer subagents could not be started (provider auth failure). They are recorded as
  findings with file-level evidence so a later reviewer can re-check them.
- **Headless DPR 1.** The DPR-2 display branch of the magnification rule is covered by the camera
  contract tests (`displayDpr` 2 / 1.25 / 1) and by the state-comparison negative control, not by a
  physical DPR-2 display.
- **Representative-only experiments.** A grouped cause verifies one representative element; the UI,
  the sidecar and the docs state the affected count instead of implying run-wide verification.
- **`docs/studio.md` is not valid UTF-8** (17 invalid bytes and widespread double-encoded em dashes
  and box-drawing characters). This is a pre-existing defect, not introduced here: chapter 15 of
  that file was appended as ASCII only. Repairing the file would mean re-decoding mojibake across a
  23 KB document owned by several earlier milestones, so it is recorded as a known issue rather than
  churned in this milestone.
