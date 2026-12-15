# UX baseline assessment — Studio before Phase 4.1

**Method.** The Studio was launched (`npm run studio`) and driven through a complete real
inspection of the workshop fixture in Chromium at 1600×1000 and 1280×800. Every number below
comes from the running application (`evidence/phase4.1/baseline/measurements.json`), not from
reading the code.

Baseline screenshots: `evidence/phase4.1/baseline/b01-idle.png` … `b06-elements.png`.

## Measured baseline

| Signal | Before Phase 4.1 | Why it matters |
| --- | --- | --- |
| Stage width share | **59 %** (940 px of 1600) | The inspected page was not the dominant subject; chrome took 41 %. |
| Stage height share | 78 % (777 px of 1000) | Reasonable, but the timeline strip sat below it. |
| Stacked panel sections | **7** (Fixture, Viewports, Components, Chapters, Findings, Recorded runs, Inspector) | Everything competed for attention at once; the current task had no priority. |
| Interactive targets | 1 668 total, **1 451 below 24 px** | Chapters were 4 px-padded rows; the shell was dense. |
| Visible text | **6 414 characters** on one screen | Information density without hierarchy. |
| Camera | none — the snapshot was laid out at a fixed fit | No way to inspect a 10 px radius on a 375 px page. |
| Zoom | none | Small evidence could not be examined. |
| Overlays | fixed to the image, single property family per state | Measurements were readable but not spatially explorable. |
| Cause panel | one block appended under the property table | The diagnosis journey had no order: explanation, declaration, proof and impact were all presented at once. |
| Playback | event-by-event ticks | 1 439 events; no notion of an inspection *step*. |

## Findings, ranked by product impact

1. **The stage was a bystander.** At 59 % width with two opaque side panels, the user read
   chrome more than the page. *Fix:* the stage must own the window; supporting surfaces float
   over it or collapse.
2. **No camera.** A captured 375×1956 page fitted into 940×777 makes a 10 px radius
   invisible — the very thing the audit exists to show. *Fix:* fit / focus / zoom / pan with
   overlay anchoring that survives every transform.
3. **Seven panels at once.** Fixture selection, viewports, components, chapters, findings,
   runs and the inspector were all rendered simultaneously. *Fix:* one rail panel at a time,
   switched by task.
4. **The cause block had no sequence.** Explanation, declaration, badges, competing rules,
   proof and affected findings appeared together as one wall. *Fix:* staged disclosure —
   measure → rule → declaration → proof → impact.
5. **Proof was undifferentiated.** "10px → 12px" was shown without saying that it was tested
   once on a representative element for nine findings. *Fix:* state the scope of the test.
6. **Playback had no unit of attention.** Scrubbing 1 439 raw events is not an inspection.
   *Fix:* inspection steps (focus, measure, compare, diagnose, verify) and chapters.
7. **Tiny interactive targets.** 1 451 sub-24 px targets, mostly chapter rows. *Fix:* larger
   rows, and keep the dense scrubber only where density is the point (with keyboard support).

## What the baseline did well (preserved)

- Evidence-first honesty: every state came from events and the report.
- Property-specific visualisations (brackets, box regions, radius arcs, colour swatches).
- Keyboard transport, reduced-motion support, the raw event rail, and the evidence panel.
- Report/recording compatibility and deterministic identifiers — untouched in 4.1.
