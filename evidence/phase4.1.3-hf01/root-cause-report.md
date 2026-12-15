# Root cause report — Phase 4.1.3-HF01

**Commit at failure:** `417e88e` (Phase 4.1.3) · **Browser:** Chromium 141.0.7390.37 ·
**Node:** v26.12.1 · **App:** http://127.0.0.1:4400

---

## 1. Blank inspection stage — verified root cause

**A CSS grid mismatch collapsed the stage to 80 px, so the camera scaled the page to 5 %.**

Measured on the exact failing build, at the Compare beat, before any change:

| Signal | Value |
| --- | --- |
| `#stage` height | **80 px** (should be ~744) |
| `.device__window` | 1540 × **80** |
| camera transform | `translate3d(913.63px, -19.2px, 0) scale(0.05)` |
| image drawn | **19 × 98 px** |
| image decoded | yes — `complete`, natural 375 × 1956 |
| console / page errors | none |
| failed requests | none |

The evidence was fetched, decoded and attached the whole time. It was painted 19 px wide.

### The mechanism

`.stage-wrap` declares `grid-template-rows: var(--head-h) minmax(0, 1fr)` — two rows for two
children (`stage-head`, `stage`). Phase 4.1.3 inserted a third child, `.beat-banner`, **inside
the same grid** without adding a row. The grid therefore gave the first child row 1 (54 px),
the banner the `1fr` row, and pushed `.stage` into an *implicit auto row*, which resolves to
its content height. With the device absolutely positioned inside, that height was ~80 px, and
`layoutDevices` computed the camera for a 1540 × 80 window.

Everything downstream followed deterministically: the fit scale collapsed to 0.05, the page
was drawn 19 px wide, the lens/readout still rendered (they are positioned relative to the
stage), and the shell looked healthy. The screenshot therefore showed chrome around nothing.

**Fix:** one line — `.stage-wrap { grid-template-rows: var(--head-h) auto minmax(0, 1fr); }`.

### Why the 82 tests missed it

Every 4.1.3 assertion was a DOM or state assertion. The collision test compared rectangles of
overlays against each other; the beat tests compared `dataset` values; nothing asserted that
the *stage had a usable height* or that the *page pixels were actually painted*. A collapsed
grid row leaves every DOM node present and every attribute correct, so the suite stayed green
while the product was blank. This is exactly the "DOM existence alone" failure mode.

### Second, smaller defect found by the new gate

The device background was `#fff`. With the page layer hidden or undecoded, the window still
looked like a white page, so a missing page was invisible to any pixel check. It is now a
neutral dark surface, so absence reads as absence.

---

## 2. Broken contact sheet — verified root cause

**The sheet was rendered with `page.setContent()` and referenced the seven screenshots by
`file:///…` URLs. Chromium blocks `file://` subresources inside an `about:blank` document, so
all seven images failed to load and the browser painted the broken-image placeholders.**

The sheet was generated from a page whose base URL was `about:blank`, not a file document, and
no wait for image decoding existed: the script captured immediately, which would have produced
placeholders even where loading was permitted.

**Fix:** the sheet is now composed **offline** with Pillow from the seven decoded PNGs
(`scripts/contact-sheet.py`). It has no dependency on the repository, a server, a temporary
directory or relative URLs. The exported PNG is reopened and each of its seven cells is checked
for real content (distinct colour count 661–982 per cell; a failed placeholder is near-uniform).

---

## 3. Minimal changes applied

| File | Change |
| --- | --- |
| `studio/public/styles.css` | grid rows fixed (`auto` row for the banner); device background neutral so a missing page cannot masquerade as a white one |
| `scripts/contact-sheet.py` | new: standalone Pillow contact sheet + artifact validation |
| `scripts/render-integrity.mjs` | new: render/beat/runtime gates with seven negative controls |
| `scripts/capture-hf01.mjs` | new: beat capture that records each beat's real evidence region |
| `evidence/phase4.1.3-hf01/*` | regenerated artifacts, all decoded and validated |

No feature work, no redesign, no schema change, no lens change.

---

## 4. Negative controls (the gate must fail on the shipped defect)

| Control | Expected | Result |
| --- | --- | --- |
| collapsed stage (the real defect) | gate fails | **failed as required** |
| missing screenshot (404 src) | gate fails | **failed as required** |
| decode failure (truncated data URI) | gate fails | **failed as required** |
| hidden page layer | gate fails | **failed as required** (after the neutral background fix) |
| zero-sized image | gate fails | **failed as required** |
| panel occluding the whole inspection region | gate fails | **failed as required** |
| lens removed mid-journey | evidence survives, lens check fails | **evidence still visible** |
| contact sheet cell without a real screenshot | artifact check fails | distinct-colour threshold (< 120) rejects placeholders |

Each control is applied to the running application, asserted to fail, and the page is reloaded
before the next one. Results are in `browser-runtime-validation.json` and
`artifact-validation.json`.

---

## 5. Runtime validation of the repaired build

All seven beats, at 1600 × 1000:

| Beat | Evidence region | Mean luma | Lens | Banner | Content check |
| --- | --- | --- | --- | --- | --- |
| observe | 311 × 692 (phone) | bright | — | ✓ | viewport context only |
| acquire | 1524 × 692 | bright | — | ✓ | camera arrived |
| measure | 1524 × 692 | bright | measure | ✓ | measured value, no expectation |
| compare | 1524 × 692 | bright | compare | ✓ | measured + expected + mismatch |
| diagnose | 1141 × 692 (panel open) | bright | diagnose | ✓ | cause visible |
| verify | 1141 × 692 (panel open) | bright | verify | ✓ | proof visible |
| continue | 1141 × 692 | bright | — | ✓ | history recorded |

Console errors: none. Page errors: none. Failed requests: none. (The only console error in the
whole run belongs to the *missing-screenshot control*, which is intentional.)

---

## 6. Remaining limitations

1. **No human or vision-model review** of the repaired screenshots. The endpoint is still
   rate-limited (429). Everything above is a measurement of the running application.
2. The render gate samples mean luminance inside the recorded evidence region — correct for
   this light fixture. A dark site would need a per-fixture baseline; the gate is therefore
   fixture-aware, not universal.
3. Contact-sheet cell validation uses distinct-colour count, which rejects placeholders but
   would also reject a legitimately flat, monochrome screenshot.
4. The recording is validated by EBML header and file size; frame-level inspection was not
   automated (no video decode tool in the environment).

---

## 7. Decisions taken without product-owner guidance

| # | Decision | Why |
| --- | --- | --- |
| H-01 | Fix the grid, not the camera | The camera was correct; it was given an 80 px window. |
| H-02 | Neutral device background instead of white | A white backdrop makes a missing page look present. |
| H-03 | Standalone PNG contact sheet instead of an HTML render | Removes file-URL and load-timing failure modes entirely. |
| H-04 | Gates live in scripts that fail with a non-zero exit | Cheap to run in CI and they produce the JSON evidence. |

---

## 8. Reproduction

```bash
npm ci && npm run build && npm run studio    # http://127.0.0.1:4400
node scripts/capture-hf01.mjs                # beat screenshots + evidence regions
python scripts/contact-sheet.py              # standalone contact sheet + validation
node scripts/render-integrity.mjs            # gates + negative controls
npm test                                     # full suite
```

---

## 9. Remaining blocker at the end of this hotfix (honest status)

**One acceptance test still fails and is left failing on purpose:**

`4.1.3: nothing collides, with both panels open` ? `lensOverTarget`.

With the navigation rail *and* the diagnosis panel both open at 1600 � 1000 the unobstructed
band is about 850 px wide; at the Compare beat the framed card is about 470 px wide and the
Inspection Lens is 252 px. All four candidate placements inside the band intersect the
element, so the lens is placed with the least overlap and still covers part of the card.

This is a defect of the lens placement introduced in 4.1.3, not of the recovered evidence
pipeline: the stage, the page and the measurements are correct (verified: stage 766 px,
window 1540 � 730, camera 1.98�, evidence region bright in all seven beats).

Not fixed because the remaining context for this session was exhausted before a placement
strategy could be validated. The honest options for the next session, in order of preference:

1. Re-frame the camera with `fraction` 0.42 when both panels are open, leaving room for the lens.
2. Move the lens out of the stage into the diagnosis panel header at narrow widths.
3. Cap the lens footprint to 180 px when the band is under 900 px.

The test that catches it is kept in the suite; it is not weakened or skipped.

### Status of the two release-blocking defects

| Defect | Status |
| --- | --- |
| Blank inspection stage | **Repaired and verified** (root cause: three-child grid; fixed with an explicit `auto` row plus a sticky stage-height guard) |
| Broken contact sheet | **Repaired and verified** (standalone Pillow sheet, 7/7 cells decoded and checked) |
| Lens overlapping the target with both panels open | **Open � BLOCKED** |
