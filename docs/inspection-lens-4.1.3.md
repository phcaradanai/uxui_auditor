# Phase 4.1.3 — Inspection Lens and evidence fidelity

**Status: ENGINEERING VERIFIED · VISUAL EVIDENCE CAPTURED · HUMAN PRODUCT ACCEPTANCE PENDING**

> **Superseded for placement (HF02).** §2 describes the Lens as a floating card anchored to the
> corner with a leader line. That placement could not avoid the inspected element once the rail
> and the inspector were both open, so the Lens now lives inside a reserved contextual region —
> see [`hf02-contextual-inspector.md`](hf02-contextual-inspector.md). The states, values,
> honesty rules and the DPR-2 pilot below are unchanged.

---

## 1. What the product owner could not do before this milestone

| Complaint | Measured before | Now |
| --- | --- | --- |
| Rail obscured the readout | rail (12–312) overlapped readout (29–329) | readout is placed inside the **safe band** computed from the open panels: `left ≈ 334`, no overlap at either width |
| Measure and Compare looked identical | both showed `10 px measured`; the expected value only appeared in a small bottom readout | each beat now has its own **Inspection Lens** state: one curve vs two curves, one value vs two values + deviation, `measured — rule not compared yet` vs `mismatch −2 px` |
| Diagnosis had to be opened by hand | drawer stayed closed during the whole journey | **diagnose and verify open the inspector automatically**; observe/acquire/measure/compare keep the stage clean |
| Expected value hidden | only in the readout footer | in the lens (large), in the readout, and in the banner — three consistent places |
| Unclear what each beat means | step chips showed only `03 measure` | a **beat banner** names the step, its purpose and its position (`3 / 7 · Measure · Measure border-top-left-radius`) |

## 2. The Inspection Lens

A property-specific explanation card, anchored to the measured geometry with a dashed leader
that ends on the **measured corner** (verified to ≤ 2 px against the raw `element.measured`
rectangle, not against the camera function).

| State | Geometry | Values | Status chip | Caption |
| --- | --- | --- | --- | --- |
| **measure** | measured curve only, at 4.2 px per CSS px | `measured 10 px` | `measured — rule not compared yet` | "Measured corner, drawn to scale." |
| **compare** | measured (solid) + expected (dashed) at **one shared scale** | `measured 10 px`, `expected 12 px` | `mismatch −2 px` | "Illustration derived from the CSS values — not a screenshot of a corrected page." |
| **verify** | no geometry | `before 10 px`, `after 12 px` | `verified by counterfactual` | "Recorded counterfactual — one declaration re-measured in an isolated context." |

Placement: four candidate positions around the target; the first that does not overlap the
element and stays inside the safe band wins. Verified with rail **and** inspector open.

The lens never replaces the screenshot: the captured page stays the subject, the lens is a
derived illustration and says so.

## 3. Evidence fidelity pilot (opt-in DPR-2)

Measured, not assumed (`evidence/phase4.1.3/dpr-pilot.json`):

| Property | DPR-1 | DPR-2 |
| --- | --- | --- |
| PNG | 0.30 MB | **3.17× larger** |
| Capture time | 1× | 1.13–1.17× |
| Source px per screen px at 2× magnification | **0.5** | **1.0** |
| Media query results | narrow ✓ / wide ✓ | identical |
| `#card-basic` geometry | x 16, y 313, 343 × 162 | identical |
| Computed radii / font size / document height | — | identical |

Equivalence therefore **holds** for this page: switching DPR changes only the raster density,
not layout, media queries or computed values. The pilot did **not** wire DPR-2 into the
recording: doing so would change artifact paths, sizes and every coordinate consumer, and would
break byte-compatibility for v1–v4 recordings. It is recorded here as a **feasible, versioned
supplemental artifact** — a new schema field plus a coordinate-mapping factor — for a dedicated
milestone, preserving every DPR-1 artifact as canonical.

No AI upscaling, no reconstructed HTML, no substituted evidence.

## 4. Guided playback clarity

- Play button title and icon now describe the **journey**, not a raw timeline.
- The banner names the current beat and its purpose; the step rail shows `01 · observe` … `07 · continue`.
- Raw chronological position stays in the transport (`n / 1441`) and the timeline, but no longer
  leads the experience.
- Pause, seek, target switch, manual camera input and reduced-motion behaviour are unchanged and
  still cancellation-safe through the beat token.

## 5. Verification

- **82/82 tests pass** (77 prior + 5 new): measure/compare distinctness (arc count, value count,
  status text, caption honesty, readout content), lens anchoring against raw evidence,
  four-way collision check with both panels open, automatic diagnosis/verification disclosure,
  and the DPR pilot artifact contract.
- Golden identifiers, evidence hashes, report v1–v4 compatibility, offline replay, deterministic
  seeking, root-cause and counterfactual behaviour unchanged.
- Journey verified at 1366×768, 1536×960 and 1920×1080.

## 6. Evidence (`evidence/phase4.1.3/`)

`00-before.png` (the reported state), `02-journey-complete.png`, `03-beat-observe.png` …
`09-beat-continue.png`, `10-both-panels-open.png`, `11-reference-*.png` (three widths),
`12-contact-sheet.png` (all seven beats, runtime captures), `pilot-dpr1.png`, `pilot-dpr2.png`,
`dpr-pilot.json`, and `recordings/golden-journey-4.1.3.webm`.

## 7. Known limitations

1. **No vision-model or human review.** The endpoint is still rate-limited (429, resets
   2026-12-16 16:00 UTC). Every claim above is a runtime measurement.
2. The lens covers **border radius only** — by design for this milestone.
3. DPR-2 remains a **pilot**: measured, not shipped. Magnified evidence is still soft in the
   current build.
4. Timeline density is unchanged (132 sampled ticks).
5. The beat banner duplicates a little of the step rail — deliberately, so the step is legible
   without reading the rail.

## 8. Decisions without product-owner guidance

| # | Decision | Why |
| --- | --- | --- |
| W-01 | Lens shows one curve in measure, two in compare | The rule must not be revealed before the comparison beat. |
| W-02 | Shared lens scale (4.2 px/CSS px) for both curves | Two radii are only comparable at one scale. |
| W-03 | Lens caption states "illustration … not a screenshot" | Derived geometry must never read as captured pixels. |
| W-04 | Diagnose/verify auto-open the inspector; other beats keep it closed | The stage carries measure/compare; the panel carries the cause. |
| W-05 | DPR-2 captured and benchmarked, **not** wired in | Evidence compatibility outweighs sharpness at this milestone. |

## 9. Reproduction

```bash
npm ci && npm run build && npm run studio     # http://127.0.0.1:4400
```
Run the workshop audit, click the first finding (`#card-basic`), press **Play**. Beats run in
order; the lens changes state at measure/compare/verify; the inspector opens at diagnose.
Evidence: `node scripts/capture-phase413.mjs` (Studio on :4400) writes `evidence/phase4.1.3/`
and the DPR pilot.
