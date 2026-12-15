# Phase 4.1.2 — presentation beats: the golden inspection journey

**Status: ENGINEERING VERIFIED · VISUAL EVIDENCE CAPTURED · HUMAN PRODUCT ACCEPTANCE PENDING**

> **Superseded for chrome and disclosure (HF02).** The beats themselves, their durations and
> their cancellation rules are unchanged. The floating readout/history surfaces were removed and
> the measurement now lives in a reserved contextual inspector region; observe/acquire are now
> actually overlay-free (they were specified that way but `state.showOverlay` was never read), and
> the expected value is no longer disclosed before the compare beat. See
> [`hf02-contextual-inspector.md`](hf02-contextual-inspector.md).

---

## 1. Defects found in the running application

Three were structural, not cosmetic.

| # | Defect | Evidence | Fix |
| --- | --- | --- | --- |
| D-1 | The timeline scrubber used the same `.rail` class as the navigation rail, so the CSS panel rules turned it into a **300 × 32 floating panel over the header** — the "toolbar overlap" at the upper left | measured at (24, 76)–(324, 108) | the scrubber is now `.timeline` and lives in the director; the nav rail and diagnosis panel start below the header row (`top: calc(12px + var(--head-h))`). Header and rail no longer intersect. |
| D-2 | The radius label sat **354 px from its corner** | `label.left = 283.5` while the arc was at `583.65` | `addLabel` clamped using `getBoundingClientRect()` (viewport space) against a point in layer-local space. It now clamps with `clientWidth/offsetWidth` and draws a dashed **leader line** whenever the label must move. Distance is now **41 px**, no leader needed. |
| D-3 | Overlays could stay **stale after a camera animation** (the label kept the position of an earlier frame) | label at 283.5 until a manual re-layout moved it to 611.35 | every camera animation schedules `settleOverlays()`: once the camera stops, overlays are re-projected from the settled transform. |
| D-4 | Three different controls said **“Focus”** | view segmented "Focus", HUD "Focus", beat label | view is now **Single**, the camera control is **Zoom to**, and the beats name the actual next action. |

## 2. Screenshot fidelity (R02)

The magnified evidence is soft because it is a **1× capture**: the PNG is 375 × 1956 px at DPR 1, and Focus mode draws it at 1.99–2.88×. Browser interpolation of a 1× bitmap at 2–3× is inherently soft; no amount of CSS filtering adds detail.

- Not changed in this milestone: capture DPR, format and pipeline (explicitly out of scope).
- Not done: replacing the screenshot with reconstructed HTML (forbidden), or upscaling and implying detail that was never recorded.
- The honest improvement available now: the Focus beat magnifies **less aggressively where the geometry is small** (a 10 px radius is drawn at its true relative size) and the value is stated in the readout, so the reading does not depend on pixel acuity.
- **Proposal** (not implemented, needs approval): capture page screenshots at DPR 2 (`deviceScaleFactor: 2`) as an additional artifact, keeping the DPR-1 capture as the recorded evidence. Costs: ~4× PNG bytes per viewport (≈ 0.3 → 1.2 MB per page), and every coordinate consumer must divide by the DPR — a report/recording change that breaks byte-compatibility for v1–v4 unless added as an opt-in schema, so it belongs in its own milestone.

## 3. The seven beats

`buildBeats()` (in `studio/public/lib/inspection.js`) derives the choreography from recorded evidence only. It returns `null` when the finding has no element — a beat is never invented.

| Beat | Presentation | Duration (1×) |
| --- | --- | --- |
| **observe** | recorded viewport, no overlays, page context | 1500 ms |
| **acquire** | camera travels to the element (Focus mode), overlays still hidden | 900 ms |
| **measure** | active overlay appears, value readout, inspector emphasises the measurement | 2000 ms |
| **compare** | expected curve as a dashed *illustration*, expected/measured/Δ in the readout | 2400 ms |
| **diagnose** | inspector reveals the cause block: declaration, selector, `file:line`, layer, variable chain | 2800 ms |
| **verify** | recorded counterfactual: before → after, outcome, representative element, scope | 2800 ms |
| **continue** | finding added to the inspection history; journey stops | 1400 ms |

Durations are reading time; playback speed divides them. Motion tokens are unchanged from the recovery milestone (camera 520 ms exponential, no overshoot; overlay/panel 130–240 ms), and **every animation is interruptible**.

### Evidence boundaries and staleness

- A seek increments `state.token` and stops the journey; a pending beat callback compares its token and returns silently.
- Pause, target change, and camera interaction all stop the choreography and restore the overlay.
- No beat runs for a finding whose `finding.recorded` event has not been reached (verified by test).

## 4. Presentation director

- **Play** starts the journey for the selected finding (falling back to chronological playback only when there is no finding to choreograph).
- The step rail now renders the seven beats, each clickable and deterministic (`goToBeat`).
- Execution progress (viewports) stays in the top bar; playback position stays in the director; the journey state is separate from both.
- The raw event timeline remains available underneath.

## 5. Contextual inspector

Beat drives emphasis via `#inspector[data-beat]`: the measured row is highlighted during **measure**, the comparison table and verdict grow during **compare**, the cause panel is outlined during **diagnose**, the proof is separated during **verify**. The full report stays one disclosure away.

## 6. Verification

- **77/77 tests pass** (69 prior + 8 new journsey tests): beats built from evidence, per-beat presentation contract, pause/seek/target-change cancellation, deterministic reconstruction, **annotation anchoring verified against the raw `element.measured` rectangle rather than against the camera function**, chrome/target collision, reduced motion, and the evidence-availability boundary.
- Golden regression, report v1–v4 compatibility, offline replay, deterministic seeking and the root-cause/counterfactual model are untouched.

## 7. Evidence (`evidence/phase4.1.2/`)

`00-baseline.png` · `01-composition-fixed.png` · `03-beat-observe.png` … `09-beat-continue.png` ·
`10-journey-complete.png` · `11-reference-1366x768.png`, `11-reference-1536x960.png`,
`11-reference-1920x1080.png` · recordings: `golden-journey.webm`, `interruption-resume.webm`,
`reduced-motion.webm`.

## 8. Known limitations

1. **No vision-model or human review has occurred.** The endpoint is still rate-limited (429,
   reset 2026-12-16 16:00 UTC). All claims are runtime measurements plus my reading of the
   markup. **Human acceptance is required.**
2. Magnified evidence is soft at 1× capture (see §2). Documented, not fixed.
3. Only the **card-radius** journey is choreographed end-to-end. Other findings still show the
   full inspector without a beat sequence — deliberate: the slice is validated first.
4. Beats assume the finding has a cause record; when attribution is `unattributed`, the
   diagnose and verify beats are omitted rather than invented.

## 9. Decisions taken without product-owner guidance

| # | Decision | Why |
| --- | --- | --- |
| Z-01 | Play runs the journey for the selected finding, not chronological playback | The product owner asked to press Play and understand the inspection. |
| Z-02 | The expected curve is a dashed illustration at the expected radius | It is geometry derived from the rule, labelled as such — not a fabricated screenshot. |
| Z-03 | The journey stops after `continue` | The milestone validates one journey before generalising. |
| Z-04 | Readout lives bottom-left, history bottom-right | Both stay off the centred target and out of the panel. |
| Z-05 | Beats omitted when evidence is missing | Never present an uncertain attribution as a confirmed cause. |

## 10. Reproduction

```bash
npm ci && npm run build && npm run studio     # http://127.0.0.1:4400
```
Select **Inspection workshop**, run the audit, click the first finding (`#card-basic`), then
press **Play** (or the space bar). The seven beats run in order; pause, seek or click another
finding at any time. `1`/`2`/`3` switch Overview / Viewport / Focus.

Evidence: `node scripts/capture-phase412.mjs` with the Studio running.
