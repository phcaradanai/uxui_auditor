# HF02 — checkpoint (task ledger)

**Owner:** autonomous technical lead · **Updated:** 2026-12-15 20:40 +07:00
**Starting commit:** `b88639d` · **Implementation commit:** `496e8e7` · **Evidence + docs:** `f8ef3da`

This file is the **single authoritative status** for the HF02 milestone. Every number below was
produced by a command in this session.

---

## 1. Baseline, re-measured (not assumed)

| Fact | Value | How |
| --- | --- | --- |
| Branch / starting HEAD | `main` @ `b88639d`, clean tree | `git rev-parse`, `git status` |
| Node / npm | `v26.12.1` / `11.20.0` | `node -v && npm -v` |
| Suite before any change | **97 tests · 96 pass · 1 fail** | `npm test` (clean run, 649 s) |
| The one failure | `4.1.3: nothing collides, with both panels open` (`lensOverTarget`) | same run |

Additional defects found while measuring, each confirmed in the browser and in the code: three
competing readouts; the expected value printed in the stage caption from beat 1; the expected curve,
expected-size ghost and expected colour drawn on the evidence from beat 1; `state.showOverlay`
written and never read; literal `\n` escapes killing five CSS rules; guided beats upscaling the DPR-1
capture ≈ 1.98×; a Lens SVG that clipped its stroke and framed a 42 px arc in a 132 px box; and a
closed panel that was still in the accessibility tree and the tab order.

---

## 2. Task ledger

| ID | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| **B.1** | required-Lens validation in the integrity harness | **VERIFIED** | `node scripts/render-integrity.mjs` → **exit 0**; 7 beats, 9 controls; the lens-exception control now injects a real renderer fault and asserts it is recorded |
| **C** | banner layout region; no panel occlusion | **VERIFIED** | `tests/hf02-taskC.test.mjs` 4/4; banner 118–149 and panels from 149 at 1366/1536/1600/1920 |
| **D** | layout-aware composition; `lensOverTarget` closed | **VERIFIED** | `4.1.3: nothing collides, with both panels open` **passes**; `tests/hf02-taskD.test.mjs` 6/6 at four widths |
| **E** | visual quality closure | **VERIFIED** | `tests/hf02-taskE.test.mjs` 6/6 + decoded runtime captures |
| **F** | final system verification + evidence package | **VERIFIED** | `scripts/verify-hf02-runtime.mjs` 15/15 exit 0; `scripts/hf02-evidence.py` exit 0; full suite 109/109 |

### Test results actually obtained

| Gate | Result |
| --- | --- |
| Full suite | **109 tests · 109 pass · 0 fail** |
| `tests/hf02-taskA` (finding identity) | 5 / 5 |
| `tests/hf02-taskB` (render lifecycle) | 6 / 6 |
| `tests/hf02-taskC` (banner) | 4 / 4 |
| `tests/hf02-taskD` (composition) | 6 / 6 |
| `tests/hf02-taskE` (visual) | 6 / 6 |
| `tests/lens-4.1.3` | 5 / 5 |
| `tests/journey-4.1.2` | 8 / 8 |
| `tests/studio-4.1`, `tests/studio` | 6 / 6 and 6 / 6 |
| Render-integrity harness | **exit 0** |
| Runtime interaction matrix | **exit 0** — 15 / 15 |
| Evidence build + artifact validation | **exit 0** — 7/7 contact-sheet cells painted, 6/6 video frames decoded and painted |

---

## 3. What changed

**Product** — `studio/public/index.html` (contextual inspector; floating surfaces removed),
`studio/public/app.js` (context surfaces, docked Lens, readout for every property, disclosure
gating, guided magnification cap on every re-frame path, pause-as-reading-state, journey bound to a
finding, inert/aria-hidden closed panel, neutral measure tone, recoverable optional surfaces,
history committed at `continue`), `studio/public/lib/camera.js` (`focusTarget({ maxScale })`),
`studio/public/styles.css` (region and Lens styles, repaired disclosure styles, legibility pass).

**Verification** — `scripts/render-integrity.mjs` (page-scoped evidence sampling, per-beat surface
matrix, real fault injections), new `scripts/verify-hf02-runtime.mjs`,
`scripts/capture-hf02.mjs`, `scripts/hf02-evidence.py`, new `tests/hf02-taskD.test.mjs` (6) and
`tests/hf02-taskE.test.mjs` (6), adapted `tests/lens-4.1.3`, `tests/journey-4.1.2`,
`tests/hf02-taskB`.

**Docs** — new `docs/hf02-contextual-inspector.md` (the current composition contract, with the
test-adaptation table); supersession notes on `docs/inspection-lens-4.1.3.md` and
`docs/presentation-beats-4.1.2.md`.

---

## 4. Independent review

Three read-only specialist passes reviewed the working tree (engineering, product/UX, QA
test-integrity) and none of them wrote code. Findings that were accepted and fixed:

- a non-radius finding rendered an **empty** measure/compare surface (6 of 10 workshop findings) → the
  region now renders the same readout for every property;
- the magnification cap was **bypassed by every re-frame path except `focusSelection`** (a panel
  toggle re-framed at 6.97×) → `guidedMaxScale()` is now resolved by `cameraTarget`, the fresh
  snapshot, `focusSelection`, panel toggles and resizes;
- `pause()` left a half-torn-down beat (banner and rail still beat-shaped, panel manual) → pause is
  now a coherent reading state, and a changed subject ends the session;
- `safeSurface('context')` hid the body permanently after one failure → the region un-hides and
  recovers;
- the expected-size ghost and expected colour leaked a beat early → gated with the arc;
- the closed panel was in the a11y tree → `inert` + `aria-hidden`;
- three test assertions had become vacuous after the mounting change → re-pointed at checks that can
  fail (details in `docs/hf02-contextual-inspector.md` §5).

Findings recorded but **not** acted on, with reasons: the `observe → acquire` beat pair is the
weakest visual distinction (a design judgement, not a defect); the Lens scale refits between measure
and compare (a deliberate trade, documented); `buildBeats()` still emits value-bearing `caption`
strings that the UI no longer renders.

---

## 5. Runtime evidence

`evidence/phase4.1.3-hf02/`: `compare-both-panels.png`, `contact-sheet.png`,
`golden-journey.webm`, `01-observe.png` … `07-continue.png`, `11-manual-inspect.png`,
`12-finding-switch.png`, `reduced-motion.png`, `reference-<w>x<h>.png` ×4,
`runtime-validation.json`, `runtime-matrix.json`, `beat-regions.json`, `artifact-validation.json`,
`implementation-report.md`.

---

## 6. Known limitations

1. **No vision-model review** — the endpoint returns HTTP 429 (quota resets 2026-12-15 16:00 UTC).
   Every visual claim is a deterministic measurement; subjective aesthetic acceptance is untested.
2. The Lens illustrates border radius only; other properties get the textual readout.
3. DPR-2 remains a measured pilot, not wired in.
4. Below 860 px the panel is hidden and the stage caption carries the values; narrow layouts are out
   of scope and not visually verified.
5. The journey is choreographed end to end for the card-radius finding only.

---

## 7. Exact next action

None required for this milestone. The product owner's remaining act is **human visual acceptance**
of `contact-sheet.png`, `compare-both-panels.png` and `golden-journey.webm`.
