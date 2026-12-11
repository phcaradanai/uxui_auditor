# Phase 2 — Responsive Visual Inspection · Implementation Report

**Date:** 2026-12-11
**Scope delivered:** multi-viewport inspection in one run, cross-viewport element identity,
a comparison experience, and offline replay of a full responsive session.
**Not started:** multi-page, component catalogs, CSS root cause, fixes, auth, cloud.

---

## 1. Experience review carried out before building

**Limitation, stated first:** the vision-model quota on this machine is still exhausted
(`429 … quota has been exhausted`, resets 2026-12-15), so I could **not** have a model look at
the Phase 1 screenshots or recording. This report therefore does **not** claim aesthetic
acceptance. The review below is measurement-based (DOM/CSS metrics collected by driving the
real application), and a human should still judge the visual result.

Measured weaknesses in the Phase 1 interface and what changed:

| Measured problem (Phase 1) | Evidence | Change in Phase 2 |
| --- | --- | --- |
| The inspected page had only **46–60 %** of the window width; two panels took the rest | stage 476–964 px of 1024–1600 | Panels narrowed (272/340), stage leads; layout still collapses gracefully at 900 px |
| The page rendered at **0.59×** at 1024 px wide with **no way to zoom or pan** | `pageScale` 0.80 @1280, 0.59 @1024 | Drag-to-pan on the stage, per-viewport camera state, and a compare mode that scales each frame to its own cell |
| The timeline was **18 unlabeled ticks** with **no discoverable meaning** | `tickLabels: 0` | Ticks enlarged to 22×26, viewport-tinted, tooltips carry type + viewport, and clicking seeks *and* focuses that element |
| **18 of 35** controls had hit targets below 24 px | measured | Transport 34×30, ticks spaced so 24 px circles do not overlap (WCAG 2.5.8 spacing exception), viewport rows fully clickable instead of a 14 px checkbox |
| The inspector showed one element with no way to see all findings | — | Findings list, per-viewport progress chips, and a cross-viewport inspector table |
| No viewport concept at all | — | Viewports are configuration, per-viewport progress, comparison and replay |

---

## 2. What was built

### Engine

| Area | Delivery |
| --- | --- |
| Config v2 | `viewports[]` (1–6, validated), optional viewport-scoped rules, explicit v1→v2 migration. Unknown fields still rejected with a field path. |
| Execution plan | One browser per run, a fresh deterministic context per viewport; measurements, checks, findings and evidence are all viewport-scoped. |
| Element identity | `src/identity.ts`: `id → data-testid → name → aria-label → structural`, structural marked unstable, duplicates marked ambiguous. |
| Partial failure | A failing viewport is isolated and recorded; other viewports keep their results; the run is marked incomplete and exits 2. |
| Report v2 | Viewport-aware document with `run.complete`, per-viewport status, snapshot and errors. Schema in `schemas/report-v2.schema.json`. |
| Integrity | `verifyRun` now also checks that every check, finding, snapshot and evidence file belongs to its declared viewport and appears in the manifest. |
| Determinism | Frozen v1 report for v1 configs, frozen event sequence for the reference run, unchanged finding identity and evidence hash. |

### Studio

- **Viewport configuration**: three presets with editable width/height, selectable per run.
- **Focus mode**: one captured viewport at a time; switching resizes the frame with a
  coordinated transition and keeps the selected element selected; the camera moves to that
  element's position in the new snapshot.
- **Compare mode**: every captured viewport side by side, each scaled to fill its own cell,
  with the selected element highlighted wherever it exists.
- **Cross-viewport inspector**: the same element at every width, its measured value, its
  status, and a verdict — consistent defect or viewport-specific.
- **Per-viewport progress chips** derived from real events, plus the overall run progress.
- **Finding → evidence navigation**, per viewport.
- **Offline replay** of the whole multi-viewport session, labelled `REPLAY`.
- Reduced-motion support throughout; nothing is interpolated between captured frames.

---

## 3. The demonstrated responsive defect

Controlled fixture `fixtures/responsive-checkout.html` changes layout **and two field heights**
by width. Both defects were verified twice — once by an independent Playwright probe that does
not import the engine, once by the engine — and the two agree exactly.

| Element | Mobile 375×812 | Tablet 768×1024 | Desktop 1280×800 |
| --- | --- | --- | --- |
| `#email` (`id:email`) | **38 px → FAIL** | 40 px → pass | 40 px → pass |
| `#full-name` (`id:full-name`) | 40 px → pass | **41 px → FAIL** | 40 px → pass |
| `#company` (`id:company`) | **not rendered** → skipped (`display-none`) | 40 px → pass | 40 px → pass |
| `promo-code` | 40 px → pass | 40 px → pass | 40 px → pass |

- The defect is genuinely viewport-dependent: the same element is measured at all three
  widths in separate browser contexts, and the values differ because the CSS media queries
  differ. `npm run probe:responsive` reproduces the table independently.
- `#email` fails only on mobile; `#full-name` fails only on tablet; desktop is clean.
- `#company` exercises absence: the engine records `skipped / display-none` with null
  actual and delta, and the Studio shows "not rendered" rather than inventing a value.
- Run summary for that fixture: `{viewports: 3, checked: 12, passed: 9, failed: 2, skipped: 1, errors: 0}`.

A second fixture (`responsive-offscreen.html`) forces a real failure at mobile only: evidence
capture for an element parked outside the document throws, that viewport is marked
`error / evidence_out_of_bounds`, the desktop viewport keeps its two passing checks, the run
is marked `complete: false`, the exit code is 2, and the report and manifest are still written.

---

## 4. Backward compatibility evidence

| Claim | Evidence |
| --- | --- |
| v1 configs still audit identically | `tests/golden.test.mjs`: v1 config produces finding `f_167ef3ea78d9`, evidence `395473b2…`, and a normalised report byte-identical to the checked-in Phase 1 golden |
| v1 reports still validate | `tests/report-v2.test.mjs` — a v1 config produces `schemaVersion: "1"`, no `viewports` key, and passes the v1 JSON Schema |
| Old recordings still replay | the Studio derives the viewport model from the event's `viewportId`; a Phase 1 recording simply yields one viewport |
| CLI contract unchanged | exit codes 0/1/2 and the same flags; the new flags are opt-in |
| Event contract extended, not replaced | Phase 1 event types and payloads are unchanged for v1 configs; v2 adds `viewport.*` and identity fields |

---

## 5. Acceptance

| Requirement | Status | Evidence |
| --- | --- | --- |
| Launch the Studio | Met | `npm run studio`; used by every browser test and the demo capture |
| Run a genuine multi-viewport audit | Met | `tests/studio.test.mjs` runs the responsive fixture at three viewports through the UI |
| Follow execution | Met | per-viewport chips and progress derived from events; caption describes each event |
| Compare the same element across viewports | Met | inspector table (38/40/40 px) and compare mode with three real frames |
| Inspect viewport-specific findings | Met | findings list shows `Mobile #email −2.00 px` and `Tablet #full-name +1.00 px`; consistency verdict reads "Fails in Mobile only" |
| Replay the complete session | Met | replay test with the audited site unreachable |
| At least one real responsive defect, independently verified | Met | §3, two defects, probe + engine agreement |
| Original single-viewport workflow compatible | Met | §4, golden regression |
| Verify engine and experience | Met | 38 automated tests including four browser tests |
| End-to-end recording with transitions, focus, annotations, comparison, replay | Met | `evidence/phase2/studio-responsive-demo.webm` + 11 screenshots |
| Not claiming visual quality from green tests | Met | §1 limitation, §7 |

---

## 6. Test suite

`npm test` → **38 tests, 38 passing** (~95 s).

| Area | Files |
| --- | --- |
| Engine and M1 regression matrix | `cli`, `config`, `measurement`, `selector`, `evidence`, `report` |
| Reference environment | `environment` (Node range + pinned Chromium) |
| Golden regression | `golden` (identity, evidence hash, normalised report, event sequence, failed-run recording) |
| Responsive inspection | `responsive` (independent probe agreement, identity, ambiguity, partial failure, viewport-scoped rules) |
| Report v2 | `report-v2` (schema, referential integrity, tamper detection, v1 shape) |
| Manifest | `manifest` (tamper, missing, undeclared, gaps, interrupted) |
| Replay | `replay` (offline reconstruction equality) |
| Studio experience | `studio` (multi-viewport session, compare, focus switching, traceability, offline replay, single-viewport run, reference identity) |

---

## 7. Evidence

`evidence/phase2/`:

| File | Shows |
| --- | --- |
| `01-idle.png` | the instrument with viewport configuration before a run |
| `02-finding-mobile.png` | live result: mobile frame, failing `#email` with annotations, inspector comparison |
| `03-viewport-transition.png` | a viewport transition in flight, same element still selected |
| `04-finding-tablet.png` | tablet frame with its own defect (`#full-name`) |
| `05-compare.png` | all three captured viewports side by side |
| `06-inspector.png` | the cross-viewport inspector and consistency verdict |
| `07-finding-evidence.png` | finding → evidence at the viewport where it occurs |
| `08-replay.png` | labelled playback of the recorded session |
| `09-details.png` | artifacts and verification problems on demand |
| `10-compact.png` | the instrument at 1180×900 |
| `11-reduced-motion.png` | the same session with reduced motion |
| `studio-responsive-demo.webm` | full recording: run, transitions, focus, compare, evidence, replay |

**Disclosure:** these were verified programmatically (DOM assertions, state assertions in the
capture script that fail the capture if a state is wrong, and pixel sampling), not by a vision
model.

---

## 8. Remaining limitations

1. **One page, one component, one property.** Three viewports of the same form; nothing else
   is audited.
2. **Viewport-specific rules are possible but unused.** The schema supports scoping a rule to
   viewports; the shipped configuration applies the height rule everywhere.
3. **Identity is only as good as the markup.** Elements without `id`/`data-testid`/`name`/
   `aria-label` fall back to a structural path marked unstable; two identical attributes are
   reported as ambiguous and never merged.
4. **The stage shows captured frames, not a live page.** That is what makes replay honest,
   but it means no interaction with the target inside the Studio.
5. **A failing viewport stops that viewport's remaining elements.** Its earlier checks are
   kept, but later elements are not attempted.
6. **No visual acceptance by a vision model**, as stated in §1.
7. **Pixel hashes are reference-platform specific**; other platforms assert structure instead.

---

## 9. Recommendations for the next phase

1. **Add a second property before adding a second page.** Padding or border-radius exercises
   the rule/measurement seam far more cheaply than multi-page crawling does.
2. **Surface viewport-scoped rules in the interface** now that the schema supports them —
   without that, the capability is invisible and will rot.
3. **Consider a "compare two runs" view.** Recordings already carry manifests and full event
   logs; diffing by element key + viewport is the natural next honest feature.
4. **Keep the golden gate first in CI** and keep the v1 path exercised; it is the only thing
   proving the migration stayed honest.
5. **Human visual review is still outstanding.** The automated checks prove correctness and
   traceability, not aesthetics.

---

## 10. Commits in this phase

```
chore: version 0.3.0 and responsive probe command
feat(engine): configurable viewports, element identity and report v2
feat(studio): viewport configuration, comparison, transitions and offline replay
test: responsive inspection, report v2 and multi-viewport experience
docs: product bible 1.1, studio architecture and phase 2 report
evidence: phase 2 screenshots and responsive session recording
```

No history rewritten; no force push; no licence added.
