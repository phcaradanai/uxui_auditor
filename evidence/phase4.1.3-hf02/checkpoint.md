# HF02 checkpoint

**Current commit:** `0268f6d` (Task A verified) · baseline was `0405506`
**Suite:** 87 tests, **86 pass**, 1 fail — the pre-existing `4.1.3: nothing collides, with both panels open` (`lensOverTarget`, scheduled for Task D)
**New regressions from Task A:** none

---

## Completed

### Task A — stabilize finding identity ✅

**Reproduced:** `currentFinding()` resolved through `state.selectedKey` + `activeViewport()`. Any
change of viewport, camera target, beat or inspector layout could make the lookup return
`null`, which silently removed the lens and readout while the shell looked healthy.

**Change (smallest correct):**
- `state.activeFinding = { id, viewportId }` — explicit identity, set by `activateFinding()`.
- `currentFinding()` resolves the record **by id across viewports**, then gates on the playhead:
  before the finding's recorded event the honest answer is `null`, never a synthetic finding.
- findings are annotated with `eventIndex` in `rebuildModel()` for that availability check.
- every explicit finding selection binds the session (finding rows, affected-finding links,
  stage clicks that hit a recorded finding); a new run clears the binding.
- no recorded finding ⇒ no lens, no readout, no beats.

**Tests added** (`tests/hf02-taskA.test.mjs`, 5): identity survives all seven beats; measure and
compare reference the same record; seeking reconstructs it and refuses before the event;
switching findings invalidates stale callbacks; a selection is not evidence.

**Contract update:** `4.1.2: no evidence is shown before it was recorded` now asserts the
stricter behaviour Task A introduced — selecting a finding while the playhead precedes its
event must not start a journey (`startJourney() === false`, `state.beats === null`), and the
journey is available once the playhead passes the event. The semantic protection is stronger,
not weaker.

**Runtime check:** the real Studio was launched for every verification; no console or page
errors during the identity run.

---

## Remaining

| Task | Status |
| --- | --- |
| B — render lifecycle (lens mount order) | not started |
| C — banner layout region | not started |
| D — shared contextual region / resolve `lensOverTarget` | not started — **the one failing test** |
| E — minimal visual cleanup | blocked on D |
| F — final verification + artifacts | blocked on D |

## Known blocker

`4.1.3: nothing collides, with both panels open` → `lensOverTarget`. The lens is a floating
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
   `body[data-banner="on"] .rail, … .drawer { top: calc(12px + var(--head-h) + var(--banner-h)) }`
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
