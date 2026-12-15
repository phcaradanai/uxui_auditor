# HF02 — implementation report

**Status: COMPLETE — engineering and evidence gates green; human product acceptance is the product
owner's.**

**Delivering commit:** `496e8e7` (this evidence package and the two documentation notes that
follow it are committed on top of it).

Milestone: close the HF02 hotfix, eliminate the known defects, restore every verification gate, and
deliver a Golden Inspection Journey that holds up under its own acceptance criteria.

---

## 1. Starting state, re-measured

| Fact | Value | How it was established |
| --- | --- | --- |
| Branch / starting commit | `main` @ `b88639d` (clean tree) | `git rev-parse`, `git status` |
| Environment | Node `v26.12.1`, npm `11.20.0`, Playwright 1.56.1 | `node -v && npm -v` |
| Suite | **97 tests · 96 pass · 1 fail** | `npm test` (clean run, 649 s) |
| The failure | `4.1.3: nothing collides, with both panels open` → `lensOverTarget` | same run |

The reported baseline was accurate. Everything below was reproduced on the running application
before it was changed.

## 2. Defects found in the running application

Measured at 1600×1000 with the real Studio (`out/hf02-probe.mjs`):

| Beat | target rect | floating Lens | `lensOverTarget` |
| --- | --- | --- | --- |
| measure, panel closed | 615,372 → 1293,693 | 1321,334 → 1573,708 | false |
| diagnose, panel open | 529,422 → 997,643 | 921,383 → 1173,798 | **true** |
| compare, rail + panel open | 529,422 → 997,643 | 921,383 → 1173,798 | **true** |

Plus, each confirmed in the code and then in the browser:

1. **Three competing readouts** — `#stage-readout`, `#inspection-lens` and `#caption` printed the
   same measurement at the same time.
2. **Premature disclosure** — `renderCaption()` printed `expected 12px · measured 10px` on every
   beat, observe included.
3. **The expected curve was drawn on the evidence from beat 1** (`.anno-arc--expected`), as were
   the expected-size ghost for a size finding and the expected colour in a swatch.
4. **`state.showOverlay` was written and never read** — observe and acquire were specified as
   overlay-free and were not.
5. **`styles.css:527` contained literal `\n` escapes**, so five rules were dropped by the parser.
6. **Guided beats upscaled the DPR-1 capture ≈ 1.98×** — the R02 softness defect.
7. **The Lens SVG framed a 42 px arc in a 132 px box**, pinned to a corner, stroke clipped.
8. **A closed panel was only visually closed** — cause, expected value and counterfactual were in
   the accessibility tree and the tab order during observe/acquire.

## 3. What changed

### The composition contract (Task D)

The failing assertion was architectural: with the rail (300 px) and the panel (400 px) open at
1600 px, the unobstructed band is ≈ 852 px, the framed card ≈ 469 px and the Lens 252 px — no
placement of a *floating* card avoids the element it describes. The supporting content therefore
owns a reserved region, subtracted from the camera frame **before** framing is computed.

- `studio/public/index.html` — the drawer is the **contextual inspector**: header + dynamic surface
  label + a `#context` region (step, subject, Lens slot, body) beside the manual `#inspector`. The
  floating `#stage-readout`, `#journey-history` and `#lens-leader` are gone; the Lens is mounted in
  `#lens-slot` inside the panel.
- `studio/public/app.js` —
  - `CONTEXT_SURFACE` / `contextBeat()` / `inJourney()`: one surface per beat — measurement and
    Lens, comparison and Lens, recorded cause, recorded counterfactual, completed summary.
  - `renderLens()` is docked: no absolute positioning, no self-measurement, no leader. Square
    `120 × 120` frame, 10 px inset, one scale chosen so the largest curve fills the frame and both
    curves keep their true ratio.
  - `renderReadout()` gives **every** property the same readout — a Lens-less finding (a height, a
    colour, a width) states measured, and then expected and the signed deviation at compare, with
    the same status chip. No beat is ever an empty shell.
  - `renderOverlays()` honours `state.showOverlay`; `disclosingExpected()` withholds the expected
    curve, the expected-size ghost and the expected colour until compare.
  - `renderCaption()` states only the subject during a journey — unless the panel is `display:none`
    on a narrow window, where the stage becomes the one place the number can be stated.
  - `guidedMaxScale()` caps **every** guided re-frame at 1 screen px per captured CSS px —
    `cameraTarget()`, the fresh snapshot on a layout-signature change, `focusSelection()`, a panel
    toggle and a window resize all resolve through it. An explicit user zoom is still unbounded.
  - `pause()` is now a reading state (playback stops, the beat, banner, rail, panel and overlays
    stay); `reconcileJourney()` ends the session when the bound recorded finding stops being the
    subject; `seek()` and `stopJourney()` end it explicitly and re-render banner + rail + panel
    together.
  - The closed rail and inspector are `inert` + `aria-hidden`; `openDrawer`/`closeDrawer` keep
    `aria-pressed` honest.
  - At measure the measured value and its corner curve are neutral; they turn failure-red at
    compare. A measurement is not a verdict.
  - `safeSurface()` clears a failed host with `replaceChildren()` (not the API that just failed) and
    the contextual region un-hides itself on the next successful render, so an optional-surface
    fault degrades the explanation and then recovers.
  - `commitToHistory()` records the finding when the `continue` beat is presented, so the summary
    does not claim something an event later hasn't done.
- `studio/public/lib/camera.js` — `focusTarget({ maxScale })`; proportional framing unchanged.
- `studio/public/styles.css` — contextual-region styles, docked Lens, repaired disclosure styles,
  dead floating-surface rules removed, small-type and contrast pass on the new surfaces.

### Verification (Tasks B.1, C, D, E, F)

- `scripts/render-integrity.mjs` — evidence sampling now clips to the **painted page** instead of the
  empty stage around it (every negative control still fails), a per-beat surface matrix
  (lens at measure/compare only, cause at diagnose without the proof, proof at verify), a
  region-clipping check, a **real** lens-exception fault injection (the old control deleted a node
  the check never read), and the required-Lens failure graded separately.
- `scripts/verify-hf02-runtime.mjs` — 15 interaction checks against the running application.
- `scripts/capture-hf02.mjs` + `scripts/hf02-evidence.py` — the evidence package below.
- New tests: `tests/hf02-taskD.test.mjs` (6), `tests/hf02-taskE.test.mjs` (6).
- Adapted: `tests/lens-4.1.3.test.mjs`, `tests/journey-4.1.2.test.mjs`, `tests/hf02-taskB.test.mjs`
  (see `docs/hf02-contextual-inspector.md` §5 for the before/after of every changed assertion).

## 4. Results

| Gate | Result |
| --- | --- |
| **Full suite** | **109 tests · 109 pass · 0 fail** |
| `4.1.3: nothing collides, with both panels open` (the acceptance blocker) | **pass** |
| `node scripts/render-integrity.mjs` (HF01 harness) | **exit 0** — 7 beats, 9 controls |
| `node scripts/verify-hf02-runtime.mjs` | **exit 0** — 15 / 15 interaction checks |
| `python scripts/hf02-evidence.py` | **exit 0** — 7 contact-sheet cells painted, 6/6 video frames decoded and painted, 0 failures |

### Runtime matrix, all measured

| Check | Result |
| --- | --- |
| three consecutive journeys present identical beats | pass |
| pause stops the choreography | pass |
| seek cancels the journey and restores the manual panel | pass |
| the journey resumes at a requested beat | pass |
| a camera interruption settles exactly where it was asked to | pass |
| switching the inspected viewport keeps exactly one panel surface | pass |
| returning to the journey viewport restores its Lens | pass |
| the Lens never covers the target with any panel combination | pass |
| the banner and the target stay visible with any panel combination | pass |
| the reserved band grows and shrinks with the panels | pass |
| reduced motion resolves the camera instantly and keeps the surface | pass |
| an existing recording replays and choreographs offline | pass |
| no page errors / failed requests / console errors | 0 / 0 / 0 |

### Per-beat surface matrix, as shipped (1600×1000)

| Beat | Panel surface | Lens | Cause | Proof | Scale | Region clipped |
| --- | --- | --- | --- | --- | --- | --- |
| observe | Inspecting (closed) | – | – | – | 0.899 | no |
| acquire | Inspecting (closed) | – | – | – | 1.000 | no |
| measure | Measurement | measure | – | – | 1.000 | no |
| compare | Comparison | compare | – | – | 1.000 | no |
| diagnose | Cause | – | yes | – | 1.000 | no |
| verify | Counterfactual | – | – | yes | 1.000 | no |
| continue | Complete | – | – | – | 1.000 | no |

### Window sizes

| Size | Stage | Target | Lens over target | Banner | Scale |
| --- | --- | --- | --- | --- | --- |
| 1366×768 | 534 px | 485,336 → 828,498 | false | 12,118 → 1354,149 | 1.0 |
| 1536×960 | 726 px | 560,432 → 903,594 | false | 12,118 → 1524,149 | 1.0 |
| 1600×1000 | 766 px | 592,452 → 935,614 | false | 12,118 → 1588,149 | 1.0 |
| 1920×1080 | 846 px | 752,492 → 1095,654 | false | 12,118 → 1908,149 | 1.0 |

## 5. Delivered evidence (`evidence/phase4.1.3-hf02/`)

`compare-both-panels.png` · `contact-sheet.png` (7 runtime captures, 1582×2048, every cell
independently decoded and checked for painted content) · `golden-journey.webm` (VP8, 1600×1000,
**501 frames, 20.04 s**; six representative frames decoded with ffmpeg, all painted, 5 of 6
materially different from the first — the journey is in the recording) · `01-observe.png` …
`07-continue.png` · `11-manual-inspect.png` · `12-finding-switch.png` · `reduced-motion.png` ·
`reference-1366x768.png`, `reference-1536x960.png`, `reference-1600x1000.png`,
`reference-1920x1080.png` · `runtime-validation.json` · `runtime-matrix.json` ·
`beat-regions.json` · `artifact-validation.json` · `checkpoint.md`.

`taskB-measure.png` and `taskB-compare.png` were **removed**: they depicted the superseded floating
Lens and would have misrepresented the shipped build. `taskC-banner-*.png` are retained — that
behaviour is unchanged and still verified by C1–C4.

## 6. Skills and tools actually used

- **Skills:** `impeccable` (frontend craft/review discipline). No other catalog skill applied.
- **Tools:** `pwsh` (build/test/browser-driving/git), `read`/`grep`/`glob`, `apply_patch`/`write`,
  Playwright via `node` (Chromium 141), `pngjs` (deterministic pixel decoding of the Lens frame and
  evidence window), bundled Python + Pillow (contact sheet and artifact validation), `ffmpeg` /
  `ffprobe` (video decode and frame verification), `git`.
- **Independent review:** three read-only specialist passes (engineering, product/UX, QA
  test-integrity) reviewed the diff; their findings drove the second implementation round
  (see §8). `vision_analyze` / `vision_ocr` were **not available** (see §9).

## 7. Reproduction

```bash
npm ci && npm run build
npm test                                  # 109 tests, 109 pass
npm run studio -- --no-open --port 4400   # http://127.0.0.1:4400
node scripts/render-integrity.mjs         # HF01 harness, exit 0 (needs the Studio)
node scripts/verify-hf02-runtime.mjs      # 15 interaction checks, exit 0
node scripts/capture-hf02.mjs             # writes the captures + recording
python scripts/hf02-evidence.py           # contact sheet + artifact validation, exit 0
```

Note: the Studio and the test suite both need the fixture server on port 4173 — run them one at a
time.

Select **Inspection workshop**, run the audit, click the `#card-basic` finding, press **Play**.
Observe → Acquire → Measure (panel opens with the measurement and the Lens) → Compare (expected
curve and deviation at one scale) → Diagnose (the recorded declaration) → Verify (the recorded
counterfactual) → Continue (completed summary, history updated).

## 8. Decisions taken without product-owner guidance

| # | Decision | Why |
| --- | --- | --- |
| HF02-1 | The measurement lives in the contextual inspector, not on the stage | One readout per beat; the stage stays evidence-only |
| HF02-2 | measure/compare open the panel (they used to keep it closed) | That is where the measurement and the Lens live; the target is re-framed into the band the panel leaves free |
| HF02-3 | The Lens illustrates measure/compare only | verify owns the recorded proof; a second copy would be two readouts again |
| HF02-4 | Guided beats never upscale a DPR-1 capture (cap 1.0), on **every** re-frame path | Magnifying a 1× bitmap adds softness, not information; the Lens is the labelled surface allowed to magnify |
| HF02-5 | The Lens frame fits the largest curve drawn in that state | A curve pinned into the corner of an oversized box is neither centred nor readable |
| HF02-6 | `#stage-readout` and `#journey-history` deleted rather than hidden | A surface that is never shown should not exist; their information is in the region |
| HF02-7 | A property without a Lens still gets the same readout in the region | Otherwise 6 of the 10 workshop findings had a blank measure/compare beat |
| HF02-8 | pause is a reading state; changing the subject ends the session | Matches the committed C3 contract and stops the banner describing a finding that is no longer selected |
| HF02-9 | A closed panel is `inert` + `aria-hidden` | A panel moved off-screen was still exposing the cause and the counterfactual to assistive technology |
| HF02-10 | measure is neutral, compare is a verdict | The colour must not announce a comparison that has not been presented |
| HF02-11 | The inspection history is committed at the `continue` beat | The beat says "added to the inspection history"; the engine must not claim it before it happens |
| HF02-12 | Superseded evidence removed, not retained | `taskB-*.png` showed a Lens that no longer exists |

## 9. Known limitations and disclosure

1. **No vision-model review.** The configured vision endpoint returns HTTP 429 (monthly quota
   exhausted; resets 2026-12-15 16:00 UTC), so no screenshot or recording was ever seen by a human
   or a model in this session. Every visual claim above is a deterministic measurement: DOM
   geometry, decoded PNG pixels, decoded video frames, computed styles. **Subjective aesthetic
   acceptance remains untested and is the product owner's call** — in particular whether the
   compare beat *feels* distinct, and whether an ≈150 px derived illustration is the right centre
   of gravity for the measurement beat.
2. **The Lens illustrates border radius only** — unchanged scope from 4.1.3. Other properties get
   the textual readout instead.
3. **DPR-2 remains a measured pilot**, not wired in (report/evidence compatibility). The Magnified
   evidence is therefore capped at 1:1 rather than made sharper.
4. **Below 860 px the panel is `display:none`**; the guided journey then states its values in the
   stage caption instead. Narrow layouts are outside the milestone's supported desktop sizes and
   are not visually verified.
5. **The journey is choreographed for the card-radius finding end to end.** Other findings run the
   same seven beats with the textual readout, but only the radius journey has been exercised
   repeatedly end to end.
6. **`buildBeats()` still produces `caption` strings containing the values** (unused by the UI).
   They are a disclosure trap for a future renderer; left in place because the 4.1.2 tests assert
   their content.
7. **The acquisition `observe → acquire` transition is a subtle move** at the 1× cap (0.899 → 1.0)
   with a large change in the device window. Whether it earns its 900 ms is a design judgement, not
   a measurement.

## 10. Unresolved blockers

None. The single acceptance blocker (`lensOverTarget`) is closed and independently verified at four
window sizes; every gate in §4 exits 0.
