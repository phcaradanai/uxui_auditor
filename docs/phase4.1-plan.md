# Phase 4.1 — implementation plan and status

Goal: turn the Studio into an immersive visual inspection instrument where the inspected page
is the subject and every claim is evidenced. No new audit capabilities, no fixes, no crawling.

## Milestones

| # | Milestone | Status | Evidence |
| --- | --- | --- | --- |
| M01 | Existing experience audit | **Complete** | `docs/ux-baseline-4.1.md`, `evidence/phase4.1/baseline/` |
| M02 | Inspection stage (stage-first shell, visual system) | **Complete** | screenshots 02–04, 14 |
| M03 | Camera and focus system | **Complete** | camera module + 2 tests + recording |
| M04 | Visual measurement system | **Complete** | property overlays + anchoring test |
| M05 | Root-cause diagnosis journey | **Complete** | staged diagnosis panel + test |
| M06 | Counterfactual experience | **Complete** | proof block + honesty test |
| M07 | Inspection director and playback | **Complete** | steps, chapters, transport + tests |
| M08 | Visual acceptance and regression | **Complete (visual sign-off pending)** | screenshots 01–14, recordings, 69 tests |

## Work performed

1. **Measured the incumbent** with the real Studio (7 stacked panels, 59 % stage width,
   1 451 sub-24 px targets) and recorded the baseline.
2. **Rebuilt the shell** as a stage-first workspace: a two-tab rail, a floating diagnosis
   panel, a compact director bar, and a design system (graphite surfaces, one signal colour,
   monospace for measurements, hairline dividers, four motion tokens).
3. **Extracted the camera** into `studio/public/lib/camera.js`: page↔window projection,
   fit/focus/zoom/pan, relative zoom limits, interruptible exponential motion, reduced-motion
   resolution, clamping so evidence cannot be lost.
4. **Extracted the director** into `studio/public/lib/inspection.js`: steps
   (observe → focus → measure → compare → diagnose → verify), chapters, and pure lookups.
5. **Re-anchored every overlay** to `camera.projectRect`, added an explicit *expected*
   geometry ghost, kept labels in window space so they stay legible at any zoom.
6. **Restructured the diagnosis panel** into measure → rule → cross-viewport → cause → proof →
   evidence, with competing declarations and affected findings behind disclosure.
7. **Stated the scope of counterfactuals**: the proof names the representative element that
   was actually re-measured and says when one test stands for N findings.
8. **Preserved the contracts** the existing tests encode: report/recording compatibility,
   finding ids, `38.00 px` comparison formatting, consistency verdicts, offline replay,
   replay labelling, evidence panel, `.anno-*` families.
9. **Added six experience tests** for the new promises (stage dominance, overlay anchoring
   under zoom, camera interruption, deterministic seeking, evidence-on-screen fidelity,
   reduced motion).

## Deliberate scope decisions

- The mobile capture is a 375×1956 page; framed faithfully it is a tall strip. Rather than
  crop evidence to make it look like a phone, the stage frames the whole page and the camera
  provides the zoom. Cropping would have hidden evidence.
- The rail keeps components, findings and chapters together in one Inspect panel (three
  sections, not seven) because they are used together while diagnosing; fixtures, viewports
  and recordings moved behind the Run tab.
- Tick density on the scrubber is intentional; it is a scrubber with keyboard support, not a
  button grid.
