# Phase 4.1.5 negative controls

Every claim below is measured from recorded artifacts; none is a vision-model judgement.

## 1. A failed experiment is never confirmed

Fixture: `fixtures/counterfactual-negative.html` (`.box` has `height: 36px` and a later logical `block-size: 36px`;
the confirmed rule expects 40 px). Replacing the physical `height` declaration with 40 px leaves `block-size` pinning
the box at 36 px.

| | value |
|---|---|
| outcome | **not-achieved** |
| reported counterfactual | before 36px → after 36px, expected 40px, confirmed=false |
| reason | `value-did-not-move-to-expectation` |
| image diff before↔after | mean 0, changed share 0 (pixels identical) |

The same page carries a normal fixable defect: `border-radius` 10 → 12 px, outcome **confirmed**, measured corner
radius 10.13 → 12.13 px from the images.

## 2. Real changes are real in the pixels

- Colour (`#footer-link`): before image has 231 purple (#7c3aed) pixels and 0 blue;
  after has 0 purple and 231 blue. Same glyph area changed colour.
- Radius (`#card-basic`): fitted corner radius 10.13 px before, 12.13 px after.

## 3. Geometry growth is not forced into an aligned divider

Fixture: `fixtures/counterfactual-growth.html` (36 → 200 px). Outcome **confirmed**, aligned=false,
basis `separate-clips`; before raster 416×168 vs after raster 416×496.
The UI offers no divider for this pair and says the clips are separate.

## 4. A DPR-2 capture is not interchangeable

Fixture: `fixtures/hires-incompatible.html` (`@media (min-resolution: 2dppx)` changes width, height and radius).

| | DPR 1 | DPR 2 |
|---|---|---|
| measured height | 36px | 52px |
| `(min-resolution: 2dppx)` | false | true |
| geometry hash | e071f453 | e1711557 |

`comparePageStates` → equivalent=false, diffs: devicePixelRatio, media, geometryHash.
The CDP clip capture taken in the DPR-1 page is equivalent=true
(interchangeable-geometry); the same capture called with the DPR-2 canonical state is
equivalent=false (detail-only).
Images: `incompatible-dpr2-context.png`, `equivalent-cdp-2x.png`.

## 5. Tampered recordings are rejected

Six edits to a verified supplemental run; every one is caught by verification:

- **sidecarForeignRun**: `artifact hash mismatch: supplemental.json`; `supplemental.json belongs to run another-run, not negative-workshop`
- **supplementalImageEdited**: `artifact hash mismatch: supplemental/pages/mobile@2x.png`; `supplemental artifact hash mismatch: supplemental/pages/mobile@2x.png`
- **unreferencedSupplementalFile**: `undeclared artifact: supplemental/pages/extra@2x.png`; `supplemental artifact not referenced by supplemental.json: supplemental/pages/extra@2x.png`
- **missingCounterfactualImage**: `missing artifact: supplemental/counterfactual/c_a002d9cc2c59-after.png`; `supplemental artifact not in manifest: supplemental/counterfactual/c_a002d9cc2c59-after.png`
- **canonicalReplacedWith2x**: `artifact hash mismatch: viewports/mobile/page.png`; `supplemental canonical artifact changed: viewports/mobile/page.png`
- **supplementalWithoutSidecar**: `missing artifact: supplemental.json`; `supplemental artifacts exist without supplemental.json`

Raw data: `manifest-tamper.json`, `counterfactual-cases.json`, `incompatibility.json`.
