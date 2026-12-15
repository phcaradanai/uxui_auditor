# HF02 — implementation report

**Status: BLOCKED. The single acceptance blocker is NOT closed. No artifacts are delivered.**

HF02 was attempted, measured, and **reverted**. The repository is back at the verified HF01
state (`0534317`) with **81 / 82 tests passing** and the same single failure:

```
4.1.3: nothing collides, with both panels open  →  lensOverTarget
```

I did not keep the attempted change because it regressed five previously green tests
(77 / 82), which is a worse product than the state I started from.

---

## 1. Reproduced defect (HF02-A)

Measured on `0534317` at 1600 × 1000, Diagnose beat, both panels open:

| Region | Bounds (CSS px) |
| --- | --- |
| beat banner | 12, 118 → 1588, 149 |
| navigation rail | 12, **118** → 312, 892 |
| diagnosis panel | 1188, **118** → 1588, 892 |
| floating lens | 921, 383 → 1173, 798 |
| floating readout | 341, 704 → 641, 856 |

Three verified findings:

1. **Banner occlusion is real**: both panels start at y = 118, exactly where the banner row
   begins, so the rail covers the banner's left end and the panel its right end.
2. **`lensOverTarget` is architectural, not numeric**: with the rail and the panel open the
   unobstructed band is ≈ 850 px, the framed card ≈ 470 px and the lens 252 px — no in-stage
   placement can avoid the target. Placement heuristics cannot fix this; the composition
   contract must reserve the Lens region *before* framing (the brief's §4/§5).
3. **Three competing readouts** exist simultaneously (floating lens, floating readout,
   inspector), confirming §6.

## 2. What I attempted and measured

**Approach**: implement the brief's §6 — one shared contextual region. The Lens docks into
`#lens-slot` inside the inspector; the floating readout is silenced during guided beats; the
panels are offset by a `--banner-h` row.

**Measured result of the attempt**

| Beat | Lens slot | Panels clear banner | Verdict |
| --- | --- | --- | --- |
| observe | absent (correct) | no | partial |
| acquire | absent (correct) | no | partial |
| measure | present, `measure` | no | **works** |
| compare | **absent — defect** | no | **fails** |

Two concrete defects in my attempt, both diagnosed:

- `renderLens()` ran **before** `renderInspector()`, so on the compare beat it wrote into the
  slot created by the *previous* render, which the fresh inspector markup then discarded.
  Moving the call after `renderInspector()` fixed measure but compare still hid the slot:
  `currentFinding()` returns `null` when the selection's property does not match the stored
  finding exactly, which happens after the beat drives `focusSelection()`.
- The banner offset never applied: my `renderBanner()` anchors did not match the current code,
  so `data-banner` and `--banner-h` were never set. The CSS rule itself is correct and unused.

**Outcome**: 77 / 82 (5 regressions: measure/compare distinctness, lens anchoring, two studio
flows, cause journey). Reverted.

## 3. Exact remaining work (cheap and specific)

1. **`currentFinding()`** — fall back to `{ element, selector, property: state.selectedProperty }`
   when no stored finding matches, so the slot never hides on a valid selection.
2. **`renderLens()` after `renderInspector()`** in `renderAll()` (one line move).
3. **Banner row** — set `document.body.style.setProperty('--banner-h', …)` at the top of
   `renderBanner()` (both branches), not inside the `host.dataset.beat` line that does not exist.
   CSS rule `body[data-banner="on"] .rail, … .drawer { top: calc(12px + var(--head-h) + var(--banner-h)) }`
   is already correct.
4. **Update two tests to the docked contract** before running the suite: the anchoring test
   (leader endpoint) becomes "lens is inside the panel and its arcs use one scale", and the
   measure/compare distinctness test reads `.lens-slot` instead of `#inspection-lens`.
5. Only then re-run the full suite, regenerate evidence, and decode the recording with ffmpeg.

## 4. Artifact status

**Not delivered.** `evidence/phase4.1.3-hf02/` contains only this report. Capturing Compare,
Measure, Diagnose, Verify, the contact sheet or the recording from the current build would
document a state that still fails its own acceptance gate, and the HF01 evidence set
(`evidence/phase4.1.3-hf01/`) remains the valid, decoded record of the repaired pipeline.

## 5. What remains true from HF01

- Blank stage: repaired and verified (stage 766 px, window 1540 × 730, camera 1.98×).
- Contact sheet: standalone Pillow composition, seven cells decoded and validated.
- Render-integrity gates and seven negative controls: intact.
- Golden identifiers, evidence hashes, report v1–v4, offline replay, deterministic seeking,
  root cause and counterfactual behaviour: unchanged.

## 6. Verification results actually obtained

| Gate | Result |
| --- | --- |
| Full suite on `0534317` | **81 / 82**, one known failure (`lensOverTarget`) |
| Full suite on the HF02 attempt | 77 / 82 — reverted |
| Reproduced collision geometry | confirmed, see §1 |
| HF01 render-integrity gates | not re-run after revert (unchanged code path) |
| Video frame validation | **not performed** — no decoder confirmed available in this session |

## 7. Known limitations and disclosure

- The lens illustration geometry framing (brief §7) was **not** changed; the current SVG draws
  the measured corner in a 132 × 132 viewBox and can clip near the lower-right boundary when
  the panel is narrow. Unfixed.
- Beat visibility contract (§8) is **not** implemented beyond the existing gating; Observe and
  Acquire still show no measurement values, but the inspector still renders the full report in
  manual mode.
- Duplicate readouts (§6) are **not** resolved.
- `vision_analyze` remains rate-limited (HTTP 429); no visual judgement is claimed.

## 8. Decision taken without product-owner guidance

**Revert rather than ship a partial composition change.** A 77 / 82 build with a broken
Compare beat is worse than an 81 / 82 build with one known placement defect, and the brief
forbids weakening tests to make the change pass. The diagnosis in §3 is the deliverable of
this hotfix session; the code change is not.
