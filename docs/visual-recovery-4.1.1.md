# Phase 4.1.1 — visual experience recovery

**Status: ENGINEERING VERIFIED · VISUAL EVIDENCE CAPTURED · HUMAN PRODUCT ACCEPTANCE PENDING**

---

## 1. Root cause of the presentation failure

The visual problem was not a matter of taste, and it was not only the container size. The
Phase 4.1 stage measured 82 % of the workspace while drawing the page at **16 % of its real
size**. Measured on the running application (`evidence/phase4.1.1/capture-findings.json`):

| Fact | Value |
| --- | --- |
| Captured PNG | 375 × 1956 px, DPR 1 (full-page capture) |
| Recorded CSS viewport | 375 × 812 |
| Document size reported by the engine | 375 × 1956 |
| Element rect (`#card-basic`, document space) | x 16, y 313, w 343, h 162 |
| Device window (Phase 4.1) | **151 × 787** |
| Camera scale | 0.402 |
| **Image drawn on screen** | **61 × 316 px** |

### The defect: the page was scaled twice

1. `.page-layer` was absolutely positioned with no width, and `.page-layer img { width: 100% }`.
   Its containing block was the device window, so the layer laid the image out at the
   **window** size (151 px), not at the page size (375 px).
2. The camera then applied `scale(0.402)` on top of that already-fitted layout.

Effective scale = 0.402 × (151 / 375) ≈ **0.16**. A 375 px page became a 61 px picture.

### The second defect: overlays used a different space

Annotations were positioned with `camera.projectRect()` in **window** coordinates (151 × 787),
while the image was drawn at 61 × 316. Overlays therefore never sat on the evidence they
described: they surrounded empty space and appeared "crowded and clipped". The Phase 4.1
anchoring test could not catch this, because it compared the overlay against the *same*
camera calculation the overlay was drawn from — exactly the failure mode the product owner
warned about.

### The third defect: full-page fit as the only presentation

With a single presentation mode the 375 × 1956 document was always fitted into the stage, so
even with correct scaling a phone capture could only ever be a narrow strip. The viewport
(375 × 812) — the context a designer actually cares about — was never used.

## 2. What was rebuilt

### 2.1 One transform, one coordinate contract

`studio/public/lib/camera.js` now documents and enforces:

```
pageCss ──(× camera scale)──► windowCss ──(device fit)──► stageCss
```

The page layer is laid out at **page size** (`width: 375px; height: 1956px`, set from the
recorded document size) and the camera applies exactly one scale. `projectRect()` remains the
only mapping used for overlays, so overlays cannot drift from the evidence.

Result: **effective scale 0.16 → 0.91 in Viewport mode and 1.99–2.88 in Focus mode.**

### 2.2 Three presentation modes

| Mode | Window | Behaviour | Measured |
| --- | --- | --- | --- |
| **Overview** | Whole stage | The entire captured document, for understanding the page and finding the component | page fully visible, scale 0.37 |
| **Viewport** | Recorded viewport aspect | The page at close to real size, clipped to a device-shaped window, scrollable by camera | window 360 × 779 for a 375 × 812 viewport, scale 0.91 |
| **Focus** | Whole stage | The selected element framed inside the safe area, with proportional context by component kind | card 681 × 322 px on screen (scale 1.99), button 867 × 104 px (scale 2.88) |

Selecting a finding switches to **Focus** automatically. Automatic playback chooses the mode
per step (observe → Viewport, focus/measure/compare/diagnose/verify → Focus). Manual camera
input interrupts automatic motion; the camera settles exactly on the last target.

### 2.3 Composition

- The rail and the diagnosis panel now **float over the stage**. The stage owns the whole
  workspace; there is no permanently reserved empty column.
- The diagnosis panel opens when a finding is selected and **re-frames the camera inside the
  unobstructed area**, so the target is never hidden (verified by test: an element that would
  sit at 624–1296 px is re-framed to end before the panel edge at 1188 px).
- The rail keeps Run / Inspect and a persistent Recordings list; navigation collapses with one
  click and the stage re-frames.
- The director shows inspection steps in plain language — *Show card · Measure
  border-top-left-radius · Compare with the rule · Find the CSS cause · Verify the cause* —
  with the current step emphasised, above a readable transport.
- Typography: 14 px body (13.5 px under 1320 px), 13 px controls, 11 px metadata, monospace
  reserved for measurements, selectors and paths. Labels are sentence case, not micro-caps.

### 2.4 Overlays

Only the selected element and the active property are drawn; every other box is gone unless
explicitly revealed. Labels are measured after insertion and clamped inside the window, so a
measurement can never be clipped. Expected geometry is a separate dashed ghost. Annotations
are drawn at 1.5–2.5 px and 12 px type so they read against a white page.

## 3. Presentation-quality metrics (the new gate)

Container size is no longer a metric. `tests/studio-4.1.test.mjs` measures what the user sees:

| Metric | Requirement | Measured |
| --- | --- | --- |
| Effective page scale, Viewport mode | ≥ 0.8 | 0.91 |
| Window aspect vs recorded viewport | < 0.05 difference | 0.002 |
| Element fraction of window, Focus | ≥ 0.4 | 0.44 (card), 0.56 (button) |
| Element fully inside window | required | true |
| Element hidden under inspector | never | false |
| Clipped annotation labels | 0 | 0 |
| Focus magnification over viewport | ≥ 1.5× | 2.0–2.9× |
| Overview shows whole document | required | true |

## 4. Verification

- **69/69 tests pass** (`npm test`), including six presentation-quality tests.
- The one legacy assertion that conflicted with the new composition (compare mode must show
  device-shaped frames) was kept and satisfied by framing compare mode as Viewport — the
  intent, not the old layout, is what the test protects.
- Golden regression unchanged (`f_167ef3ea78d9`, evidence `395473b2…`); report formats v1–v4
  untouched; recordings replay offline; seeking is still deterministic.

## 5. Evidence

`evidence/phase4.1.1/` — 19 files: the original failing presentation, the three modes, the
golden card-radius slice, the button-height dimension guides, tablet and desktop inspection,
a passing component, ambiguous attribution, the counterfactual proof, collapsed navigation,
playback with chapters, three reference window sizes (1366×768, 1536×960, 1920×1080),
reduced motion, and a screen recording of a short real inspection:
`recordings/inspection-journey.webm`.

`capture-findings.json` and `presentation-quality.json` hold the raw measurements above.

## 6. Known limitations

1. **No model-based visual review.** The vision endpoint is still rate-limited (HTTP 429,
   quota reset 2026-12-16 16:00 UTC). Every claim above is a measurement of the running
   application plus my own reading of the markup — **human acceptance is required**.
2. **Viewport mode leaves horizontal space** around a portrait phone on a landscape stage.
   That is the honest consequence of showing a phone at real size; the diagnosis panel fills
   the right when open, and Focus uses the full stage.
3. **Scrubber ticks** are ~8 × 22 px (132 sampled) — a slider with keyboard support, below the
   24 px target guidance.
4. **No before/after screenshot for counterfactuals.** The evidence model has no post-change
   capture; the proof stays numerical and says so.
5. **Desktop-first Studio**: below 1100 px the rail hides, below 860 px the panel hides.

## 7. Decisions taken without product-owner guidance

| # | Decision | Why |
| --- | --- | --- |
| Y-01 | Focus uses the whole stage, Viewport keeps the recorded aspect | A magnified inspection is not a device preview; a device preview is not a magnifier. |
| Y-02 | Safe-area framing (centre inside the unobstructed region) | Opening the panel must never hide the defect. |
| Y-03 | Proportional framing by component kind (55 % card, 70 % control) | A tall container and a 36 px button cannot share one percentage rule. |
| Y-04 | Compare mode always frames the recorded viewport | Comparison is about devices, not about magnification. |
| Y-05 | Rail and inspector float; nothing reserves space | The product owner's first finding was unused left space. |
| Y-06 | Inspector shows only the current step while the director plays | "Do not display the entire diagnosis report during every step." |
| Y-07 | Only the active element is annotated | Nine boxes on a phone page are noise, not evidence. |

## 8. How to launch and reproduce

```bash
npm ci && npm run build && npm run studio    # http://127.0.0.1:4400
```
1. Select **Inspection workshop** and run the audit.
2. The rail opens on **Inspect**; click the first finding (Card · `#card-basic`).
3. The stage switches to **Focus**, the panel opens, and the card is framed with its radius
   corner, the measured `10px` label and the dashed expected geometry.
4. Use **Overview / Viewport / Focus** (or keys `1` `2` `3`), `+`/`−`, drag, `Frame`, `Reset`.
5. Toggle **Diagnosis** and **Rail** to see the stage re-frame around the panels.

Evidence regeneration: `node scripts/capture-phase411.mjs` (Studio running on :4400) and
`node scripts/presentation-quality.mjs` for the measurements.
