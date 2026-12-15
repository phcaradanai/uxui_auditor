# HF02 checkpoint

**Current commit:** `0268f6d` (Task A verified) Â· baseline was `0405506`
**Suite:** 87 tests, **86 pass**, 1 fail â€” the pre-existing `4.1.3: nothing collides, with both panels open` (`lensOverTarget`, scheduled for Task D)
**New regressions from Task A:** none

---

## Completed

### Task A â€” stabilize finding identity âœ…

**Reproduced:** `currentFinding()` resolved through `state.selectedKey` + `activeViewport()`. Any
change of viewport, camera target, beat or inspector layout could make the lookup return
`null`, which silently removed the lens and readout while the shell looked healthy.

**Change (smallest correct):**
- `state.activeFinding = { id, viewportId }` â€” explicit identity, set by `activateFinding()`.
- `currentFinding()` resolves the record **by id across viewports**, then gates on the playhead:
  before the finding's recorded event the honest answer is `null`, never a synthetic finding.
- findings are annotated with `eventIndex` in `rebuildModel()` for that availability check.
- every explicit finding selection binds the session (finding rows, affected-finding links,
  stage clicks that hit a recorded finding); a new run clears the binding.
- no recorded finding â‡’ no lens, no readout, no beats.

**Tests added** (`tests/hf02-taskA.test.mjs`, 5): identity survives all seven beats; measure and
compare reference the same record; seeking reconstructs it and refuses before the event;
switching findings invalidates stale callbacks; a selection is not evidence.

**Contract update:** `4.1.2: no evidence is shown before it was recorded` now asserts the
stricter behaviour Task A introduced â€” selecting a finding while the playhead precedes its
event must not start a journey (`startJourney() === false`, `state.beats === null`), and the
journey is available once the playhead passes the event. The semantic protection is stronger,
not weaker.

**Runtime check:** the real Studio was launched for every verification; no console or page
errors during the identity run.

---

## Remaining

| Task | Status |
| --- | --- |
| B â€” render lifecycle (lens mount order) | not started |
| C â€” banner layout region | not started |
| D â€” shared contextual region / resolve `lensOverTarget` | not started â€” **the one failing test** |
| E â€” minimal visual cleanup | blocked on D |
| F â€” final verification + artifacts | blocked on D |

## Known blocker

`4.1.3: nothing collides, with both panels open` â†’ `lensOverTarget`. The lens is a floating
stage element; with the rail and the panel open the unobstructed band (~850 px) cannot hold
both the framed card (~470 px) and the 252 px lens, so no in-stage placement avoids the target.
The fix is Task D: reserve the contextual region before framing and dock the lens into it.

## Next precise step (Task D)

1. Move `renderLens()` **after** `renderInspector()` in `renderAll()` (it currently runs before
   the inspector creates `#lens-slot`, which is why the compare slot came out empty in the
   previous attempt).
2. Dock: render the lens into `#lens-slot` inside `#inspector`; drop the floating
   `#inspection-lens` positioning, its leader line, and the floating `#stage-readout` during
   guided beats (one primary readout per beat).
3. Set `--banner-h` at the top of `renderBanner()` in both branches; the CSS rule
   `body[data-banner="on"] .rail, â€¦ .drawer { top: calc(12px + var(--head-h) + var(--banner-h)) }`
   already exists and is unused.
4. Adapt the two floating-lens tests to the docked contract **before** running the suite:
   anchoring becomes "lens inside the panel, arcs share one scale, values equal the record";
   distinctness reads `.lens-slot` instead of `#inspection-lens`. Keep every semantic
   protection: recorded property, relationship to the measured geometry, actual/expected
   values, no target occlusion, measure/compare distinction, evidence fidelity.

## Reproduction

```bash
npm ci && npm run build && npm run studio      # http://127.0.0.1:4400
node --test tests/hf02-taskA.test.mjs          # 5/5
npm test                                       # 86/87, only lensOverTarget
```

---

## Task B checkpoint (`c22a6c4` + harness update)

**Status: product code verified; HF01 integrity harness currently RED.**

### Product change (verified)

Probe first: the floating lens host is static in the stage, so inspector rebuilds cannot
remove it, and five repeated `renderAll()` calls keep exactly one lens, one leader and
identical content — **no mounting-order defect** in the current implementation.

The real defect found: `renderAll()` ran the optional surfaces (readout, lens, banner,
history) **before** the evidence stage, so any throw inside them aborted the render before the
stage painted — the HF01 failure class one level up. Reproduced by making the lens throw
(`lens-boom`) and observing `renderAll` propagate it.

Fix: evidence first, then `safeSurface('lens' | 'readout' | 'banner' | 'history', …)`, which
records the failure in `state.surfaceErrors` instead of propagating it. A hidden lens also
clears its DOM so no stale evidence remains behind.

Tests: `tests/hf02-taskB.test.mjs`, 6/6 — measure lens from the record; compare lens with both
values for the same finding; idempotent repeated renders; inspector open/close keeps the lens;
an optional-surface failure cannot stop the evidence stage; switching finding drops the
previous lens.

Full suite: **93 tests, 92 pass**, one failure — the pre-existing `lensOverTarget` (Task D).
Runtime: Measure and Compare captured at 1600×1000 with the lens in the right state and the
evidence drawn 742 px wide, no console or page errors.

### Known blocker (new, harness-only)

`node scripts/render-integrity.mjs` is **red**: its `collapsed-stage` negative control no longer
fails, because the sticky `ensureStageHeight()` guard legitimately re-tallents the stage after
the fault is injected. The control must defeat both `height` and `min-height` **after** the
guard runs (or the guard needs a test-only disable hook). Identity binding was already added to
that harness in this task.

This is a verification-harness gap, not a product regression: the 93-test suite and the runtime
captures are green apart from Task D.

### Next step (Task C)

Banner layout region: set `--banner-h` at the **top** of `renderBanner()` in both branches
(the CSS rule `body[data-banner="on"] .rail, … .drawer { top: calc(12px + var(--head-h) + var(--banner-h)) }`
already exists and is unused), then verify panel and banner rectangles at 1366, 1536, 1600 and
1920 wide. Before that, restore the HF01 gate: make `collapsed-stage` defeat the guard.

---

## Task B.1 checkpoint — render-integrity gate restored

**Commit:** see `git log -1` after this file. **HF01 harness: GREEN.**

### The two scenarios, measured

| Scenario | Injection | Observed | Verdict |
| --- | --- | --- | --- |
| A — recoverable | `#stage.style.height = '80px'` only | the production guard re-tallents the stage (= 300 px) and the evidence is painted again; the gate **accepts** | guard proven to work |
| B — persistent | `#stage { height: 80px !important; min-height: 80px !important }` (harness-only stylesheet, defeats the guard's inline style) | stage stays < 120 px, evidence invisible; the gate **rejects** | detector proven to work |

The previous red control was the *recoverable* case asserted as a failure — an ineffective fault
injection, not a broken detector. It is now split into the two independent scenarios above; the
production guard is untouched.

### Optional-surface verdict — disclosed gap

Task B test **B5** (product level) proves the contract: an injected lens exception leaves the
evidence painted, is recorded in `state.surfaceErrors`, and leaves no stale lens DOM. The same
verdict **is not yet wired into `render-integrity.mjs`**: an attempt to add a "required lens
failed" block interacted badly with the session state left by the preceding `lens-exception`
control (the lens node had been removed), and I reverted it rather than ship a red gate. This is
the exact next harness improvement — seed a fresh page inside that block and assert
`lensRequiredOk === false` together with `evidence.ok === true`.

### Gate results (actual)

| Gate | Result |
| --- | --- |
| `node scripts/render-integrity.mjs` | **exit 0** — 7 beats, 7 controls (2 collapse scenarios, missing screenshot, decode failure, hidden layer, zero-sized image, occluding panel, lens-exception survival) |
| `tests/hf02-taskA.test.mjs` | 5 / 5 |
| `tests/hf02-taskB.test.mjs` | 6 / 6 |
| `npm test` | 93 tests, **92 pass**, 1 fail — the permitted `lensOverTarget` (Task D) |

### Files changed in B.1

`scripts/render-integrity.mjs` only (control split; identity seeding from the previous commit).

### Next step (Task C)

Banner layout region: set `--banner-h` at the **top** of `renderBanner()` in both branches — the
CSS rule `body[data-banner="on"] .rail, … .drawer { top: calc(12px + var(--head-h) + var(--banner-h)) }`
already exists and is unused — then measure header / stage toolbar / banner / rail / panel / stage
/ director rectangles at 1366, 1536, 1600 and 1920 wide and assert no intersection with the banner.

---

# Current status (authoritative)

**Commit:** see `git log -1` — this section is committed with the change.
**Tests:** 97 automated, **96 pass**, 1 fail — `lensOverTarget` only (Task D, permitted).
**Integrity harness:** `node scripts/render-integrity.mjs` ? **exit 0**.

| Gate | Result |
| --- | --- |
| Task A — finding identity | 5 / 5 |
| Task B — render lifecycle | 6 / 6 |
| Task C — banner layout | 4 / 4 |
| HF01 render-integrity (7 beats, 8 controls incl. required-Lens) | **exit 0** |
| Full suite | 96 / 97 |
| Remaining failure | `4.1.3: nothing collides, with both panels open` (`lensOverTarget`, Task D) |

## Files changed in this closure

- `studio/public/app.js` — `safeSurface()` clears a failed surface (no stale evidence behind a
  broken Lens); `renderBanner()` publishes `data-banner` and the measured `--banner-h` in both
  branches; the resize handler re-measures the banner before re-fitting.
- `studio/public/styles.css` — panels now start at
  `calc(12px + var(--head-h) + var(--banner-h, 0px))`, so neither can cover the banner and a
  hidden banner reserves nothing.
- `scripts/render-integrity.mjs` — required-Lens failure scenario on a **fresh page**: healthy
  baseline, then injection, asserting `evidence.ok === true`, `lensRequiredOk === false`,
  `surfaceErrors.lens` recorded and no stale lens text; plus a no-Lens beat (observe) that
  stays valid without one.
- `tests/hf02-taskC.test.mjs` — four banner tests, including a negative control that proves the
  check detects an intentionally occluded banner.
- `evidence/phase4.1.3-hf02/taskC-banner-*.png` — runtime captures at all four widths.

## Measured layout (1600×1000, both panels open)

banner 118?149 · rail 149?892 · diagnosis 149?892 · stage 149?915 · `--banner-h: 31px`.
Zero intersection between the banner and either panel; the stage keeps 766 px.

## Verified defects closed

1. **B.1** — the red control was an ineffective injection (recoverable collapse asserted as a
   failure). Split into *recoverable* (guard heals, gate accepts) and *persistent* (`!important`
   defeats the guard, gate rejects). Guard untouched.
2. **Step 1** — required-Lens failure is now graded separately from primary-stage integrity, on
   a fresh page that cannot inherit session state.
3. **Task C** — the banner had no layout region at all (`--banner-h` existed nowhere in code or
   CSS despite the earlier report); it now publishes its measured height and both panels clear it.

## Remaining blocker

`lensOverTarget` only. The floating Lens overlaps the inspected element when rail **and**
diagnosis are both open at 1600 px: the free band (~850 px) cannot hold the framed card
(~470 px) plus the 252 px Lens. Task D docks the Lens into the contextual region.

## Exact next step (Task D)

1. Move `renderLens()` after `renderInspector()` in `renderAll()`.
2. Render the Lens into `#lens-slot` inside `#inspector`; drop the floating placement and leader.
3. Remove the floating `#stage-readout` during guided beats (one primary readout per beat).
4. Adapt the two floating-lens tests to the docked contract **before** running the suite,
   keeping every semantic protection (recorded property, geometry relationship, actual/expected
   values, no target occlusion, Measure/Compare distinction, evidence fidelity).
