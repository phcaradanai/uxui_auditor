# HF02 — the contextual inspector (composition contract)

**Status:** implemented and verified · supersedes the floating-Lens placement described in
`docs/presentation-beats-4.1.2.md` §4 and `docs/inspection-lens-4.1.3.md` §2.

---

## 1. The defect this replaces

With the navigation rail and the diagnosis panel both open at 1600 × 1000 the stage leaves a
free band of ≈ 852 px. The framed card was ≈ 469 px and the floating Lens 252 px. No position
for a floating card avoided the element it described — `4.1.3: nothing collides, with both
panels open` failed on `lensOverTarget`, measured:

| region | bounds (CSS px, 1600 × 1000) |
| --- | --- |
| target | 529, 422 → 997, 643 |
| floating Lens | 921, 383 → 1173, 798 |

That is a *composition* defect, not a placement defect: while the supporting content and the
subject compete for the same pixels, some arrangement will always lose. The fix is to give the
supporting content a region of its own **before** anything is framed.

## 2. The contract

```
stage  = the workspace minus the chrome the layout reserves
chrome = the beat banner row + the navigation rail + the contextual inspector
frame  = the band that remains, i.e. what the camera may use
```

1. **The inspector is the contextual region.** One panel, one surface at a time:

   | Beat | Surface | What it contains |
   | --- | --- | --- |
   | observe | — (panel closed) | the recorded page, nothing drawn over it |
   | acquire | — (panel closed) | the camera travels to the element |
   | measure | Measurement | the measured value, the Lens (measured curve only) |
   | compare | Comparison | measured, expected, deviation, the Lens (both curves, one scale) |
   | diagnose | Cause | the recorded declaration, its file:line, layer, specificity, scope |
   | verify | Counterfactual | the recorded before → after, its outcome and its scope |
   | continue | Complete | the completed inspection summary, then the inspection history |

2. **Reserved before framing.** `chromeInsets()` subtracts the open panels from the stage and
   the camera's safe box is computed from the result; `focusTarget()` centres the element in
   that box. The Lens is a *child* of the reserved region, so it can never cover the target —
   this is structural, not a heuristic that has to be tuned per width.

3. **One primary readout.** `#stage-readout` and the floating `#journey-history` were removed.
   The measurement appears exactly once, in the Lens (measure/compare) or in the completed
   summary (continue). The stage keeps only the anchored annotation label on the evidence.

4. **No early disclosure.** During a guided journey the stage caption states the subject only;
   the expected arc is not drawn and the expected value is not named until the compare beat; the
   counterfactual proof is not rendered until the verify beat.

5. **Overlays follow the beat.** `state.showOverlay` is now honoured: observe and acquire draw
   nothing over the page, and a failed optional surface clears its host (`replaceChildren()`,
   not `innerHTML`, so a renderer whose markup step throws still leaves nothing behind).

6. **Guided beats do not upscale a DPR-1 capture.** `focusTarget({ maxScale })` caps the guided
   framing at 1 screen px per captured CSS px. The Lens is the surface allowed to magnify, and it
   is labelled a derived illustration. An explicit user zoom is still unbounded.

7. **A property without a geometry still gets its numbers.** The Lens can only illustrate a
   corner radius. For every other property the region renders the same readout — measured,
   and then expected and the signed deviation at compare — with the same status chip. Exactly
   one primary readout exists per beat either way, and no beat is ever an empty shell.

8. **Every re-frame inherits the rules.** `cameraTarget()`, the fresh snapshot taken when the
   layout signature changes, `focusSelection()`, a panel toggle and a window resize all resolve
   the magnification ceiling through `guidedMaxScale()`. A beat cannot open from an uncapped
   frame and animate back into the cap.

9. **Pause is a reading state; changing the subject ends the session.** `pause()` stops playback
   and leaves the beat, its banner, its step rail, its panel and its overlays exactly as they
   were. `reconcileJourney()` ends the journey — and drops the beats, so the banner and the rail
   stop describing a finding that is no longer selected — as soon as the bound recorded finding
   stops being the subject. `seek()` and `stopJourney()` end it explicitly.

10. **A moved-off-screen panel is not merely invisible.** The closed rail and inspector are
    `inert` and `aria-hidden`, so the cause and the counterfactual are not in the accessibility
    tree or the tab order during observe and acquire. If the reader opens the panel during those
    beats it shows the subject and nothing else — never the full report, which names the
    expected value several beats early.

11. **A measurement is not a verdict.** At measure the measured value and its corner curve are
    drawn in neutral tones; they turn failure-red only at compare, when the rule has actually
    been compared against them.

12. **Expected geometry of any property is withheld until compare** — the `.anno-expected` ghost
    for a size and the expected colour in a swatch were as much a premature disclosure as the
    radius arc was.

## 3. The Lens illustration

- Square `120 × 120` viewBox, inset 10 px so a 2.5 px stroke is never clipped by the frame.
- The scale is chosen so the largest curve drawn in that state just fills the frame: measure
  fills with the measured curve, compare fits both curves at **one** scale so their drawn radii
  keep their true ratio to the recorded values.
- Caption: *"Measured corner, drawn to scale from the recorded value."* (measure) /
  *"Illustration derived from the CSS values — not a screenshot of a corrected page."* (compare).

## 4. Verification

| Gate | Result |
| --- | --- |
| `4.1.3: nothing collides, with both panels open` (the acceptance blocker) | **pass** |
| `tests/hf02-taskD.test.mjs` — reserved region, one surface, one readout, no upscale, non-radius readout, cap under resize | 6 / 6 |
| `tests/hf02-taskE.test.mjs` — Lens geometry, overlay hygiene, disclosure order, a11y of the closed panel, optional-surface recovery, CSS integrity | 6 / 6 |
| `node scripts/render-integrity.mjs` | **exit 0** (7 beats, 9 controls) |
| `node scripts/verify-hf02-runtime.mjs` | **exit 0** — 15 interaction checks incl. repeated journeys, offline replay of an existing recording, panel combinations, reduced motion |
| Full suite | 109 tests, **109 pass** |

Measured at 1366×768, 1536×960, 1600×1000 and 1920×1080: the Lens never intersects the target,
the target is always inside the camera's safe box, and neither panel covers the beat banner.

## 5. Test adaptations (semantics preserved)

| File | Was | Now |
| --- | --- | --- |
| `tests/lens-4.1.3.test.mjs` | leader line ends on the measured corner; lens/readout rects must not overlap the panels | the corner marker on the evidence still ends on the recorded corner (independently computed) **and** the docked Lens is contained by the panel; the Lens must not intersect the target; the target must be inside the reserved band |
| `tests/lens-4.1.3.test.mjs` | "measure needs no panel" | measure opens the panel for its measurement surface but must **not** render the cause; diagnose must **not** render the proof |
| `tests/journey-4.1.2.test.mjs` | the floating readout must not cover the target | the retired floating surfaces must not exist at all, no contextual surface may be on the stage in manual inspection, and neither the region nor the Lens may cover the target |
| `tests/hf02-taskB.test.mjs` | one `#lens-leader` node; failure injected through `offsetWidth` | exactly one `.inspection-lens` card and zero retired surfaces across five re-renders; the failure is injected into the renderer's markup step, and the cleared host is asserted |
| `scripts/render-integrity.mjs` | the Lens is required on all four value beats | the Lens is required on measure/compare, absent on cause/proof/complete beats; the evidence check samples the painted page instead of the empty stage around it |

No semantic protection was dropped: every original assertion still exists in a form that
applies to the new mounting. Six new ones were added: one surface per beat, one primary readout
per beat, no early disclosure, a property the Lens cannot illustrate still gets its readout, the
magnification cap survives a resize and a panel toggle, and the closed panel is closed to
assistive technology as well.

Three assertions were re-pointed because the surface they named no longer exists, and each was
replaced with something that can actually fail: the vacuous "the removed readout does not overlap
the target" became "the retired surfaces do not exist and nothing contextual is on the stage"; a
`querySelectorAll('#lens-leader')` count that had become permanently zero became a count of
mounted Lens cards; and the stylesheet check reads a real rule body instead of a fixed-size slice
of the file, which would have passed silently if the selector had been removed.
