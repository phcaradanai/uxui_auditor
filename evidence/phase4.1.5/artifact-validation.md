# Phase 4.1.5 — high-fidelity evidence validation

Generated 2026-12-16T10:16:27.960Z by `scripts/phase415-evidence.py` against `evidence/phase4.1.5` (run with the bundled Python + Pillow + NumPy; ffmpeg/ffprobe on PATH).

**No vision model was used.** Every visual claim below is arithmetic on recorded pixels or on metadata recorded by the capture (`timeline.json`, `supplemental.json`, `report.json`, `manifest.json`). A frame or pixel match proves what was painted; it does not prove that a reader understood it.

## Result

| metric | value |
| --- | --- |
| checks | 319 |
| passed | 319 |
| failed | 0 |
| ok | True |

**Failed checks:** none.

## 1. Video ↔ timeline frame matching

- Recording: `video/continuous-inspection.webm` — 212 frames decoded at 2 fps (105.76 s), frames 1600×1000 (timeline viewport {'width': 1600, 'height': 1000}).
- Decode: `ffmpeg -v error -i video/continuous-inspection.webm -vf fps=2 -f rawvideo -pix_fmt rgb24 -`; streams raw RGB, so no temporary frame directory is left behind.
- For each of the 65 timeline beats the screenshot was compared with the frames within ±3.0 s of `atSeconds` (step 0.5 s; frame time = index / 2). Agreement = share of pixels whose luma difference is ≤ 12/255, using the Phase 4.1.4 convention (`ImageChops.difference(...).convert('L')` histogram). The stricter per-channel variant ('every RGB channel within 12/255') is recorded as `agreementMaxChannel`.
- Ties within 0.001 agreement are resolved toward the declared second; 53 beat(s) had a tie.

| metric | value |
| --- | --- |
| beats matched (agreement ≥ 0.95) | 65 / 65 |
| best frame within ±3.0 s | 65 / 65 |
| agreement (luma, Phase 4.1.4 convention) min / median / mean / max | 0.9802 / 0.9847 / 0.9851 / 0.9907 |
| agreementMaxChannel (stricter variant) min / median / max | 0.9488 / 0.9633 / 0.9801 |
| clock offset median / mean (s) | -1.12 / -1.09 |
| clock offset min / max (s) | -1.69 / 0.53 |
| clock offset max \|offset\| (s), tolerance 3.0 | 1.69 (True) |

Under the stricter max-channel definition 1 beat(s) fall below 0.95 while still passing the luma threshold; each is recorded with a per-channel breakdown (`channelOver12`):

- `beats/continuous-run-s03-b2-acquire.png` at 39.2 s: luma agreement 0.98017, max-channel 0.9488; pixels over 12/255 per channel R/G/B = [0.034,0.0103,0.035]; best frame 38.0 s (offset -1.20 s); mean abs diff 2.2475.

The differing pixels are spread across the whole frame (not a content region), and the R/B channels dominate while luma agrees — the signature of VP9 4:2:0 chroma subsampling on thin coloured strokes rather than a missing or changed interface element. The pass/fail threshold uses the Phase 4.1.4 luma convention; the stricter figure is reported so the reader can judge it.

| journey | beats | matched | agreement range | offset range (s) |
| --- | --- | --- | --- | --- |
| continuous-run | 35 | 35/35 | 0.980–0.988 | -1.38..-0.72 |
| verify-card | 11 | 11/11 | 0.981–0.989 | -1.69..-0.31 |
| verify-colour | 2 | 2/2 | 0.984–0.985 | -1.36..-0.19 |
| failed-experiment | 9 | 9/9 | 0.987–0.991 | -1.62..+0.53 |
| geometry-growth | 8 | 8/8 | 0.986–0.991 | -1.68..-0.47 |

Per-beat best frame, agreement and offset are in `artifact-validation.json` → `beats` and `frameMatching`; the full decoded-vs-screenshot comparison is reproducible with the command above.

## 2. Timeline coverage

Journeys in `timeline.json`: {"continuous-run":35,"verify-card":11,"verify-colour":2,"failed-experiment":9,"geometry-growth":8}. Total beats: 65; runId `da6c38de-261a-4f98-b2d7-072f853b9428`.

| check | ok | measured |
| --- | --- | --- |
| `timeline.schema` | ✅ | {"beats":65,"missingRequiredFields":[],"requiredFields":["journey","file","atSeconds"]} |
| `timeline.atSeconds` | ✅ | {"min":22.3,"max":106.88,"monotonic":true} |
| `coverage.continuousRun.subjects` | ✅ | {"journey":"continuous-run","beats":35,"distinctSubjectsCaptured":5,"subjectIndices":[0,1,2,3,4],"subjectTotal":[28],"subjectsWithAll7Beats":5,"requiredDistinctSubjects":4} |
| `coverage.continuousRun.beatKinds` | ✅ | {"kinds":{"observe":5,"acquire":5,"measure":5,"compare":5,"diagnose":5,"verify":5,"continue":5},"perSubject":{"0":7,"1":7,"2":7,"3":7,"4":7}} |
| `coverage.verifyCard.verifyBeat` | ✅ | {"file":"beats/verify-card-s01-b6-verify.png","selector":"#card-basic","property":"border-top-left-radius","outcome":"confirmed","aligned":"true","modes":["before","after","side","divider"],"values":{"before":"10px","after":"12px","expected":"12px"},"stageMod… |
| `coverage.verifyCard.dividerStates` | ✅ | {"dividerBeats":[{"file":"beats/verify-card-s01-b6-verify-divider30.png","view":"divider30","stageMode":"divider","dividerSplit":"30%","sliderValue":"30","dividerVisible":true,"sliderVisible":true,"atSeconds":71.31},{"file":"beats/verify-card-s01-b6-verify-di… |
| `coverage.verifyCard.views` | ✅ | {"verifyBeats":5,"views":["side","after","before","divider30","divider50"],"expected":["side","after","before","divider30","divider50"]} |
| `coverage.verifyColour.verifyBeat` | ✅ | {"file":"beats/verify-colour.png","afterView":"beats/verify-colour-after.png","selector":"#footer-link","property":"color","outcome":"confirmed","aligned":"true","modes":["before","after","side","divider"],"values":{"before":"rgb(124, 58, 237)","after":"rgb(3… |
| `coverage.failedExperiment.verifyBeat` | ✅ | {"file":"beats/failed-experiment-s01-b6-verify.png","selector":"#dup","property":"height","outcome":"not-achieved","aligned":"true","modes":["before","after","side","divider"],"values":{"before":"36px","after":"36px","expected":"40px"},"dividerView":"beats/fa… |
| `coverage.geometryGrowth.verifyBeat` | ✅ | {"file":"beats/geometry-growth-s01-b6-verify.png","selector":"#grow","property":"height","outcome":"confirmed","aligned":"false","modes":["before","after","side"],"values":{"before":"36px","after":"200px","expected":"200px"},"dividerVisible":false,"sliderVisi… |
| `captureManifest.exists` | ✅ | {"path":"evidence/phase4.1.5/capture-manifest.json","generatedAt":"2026-12-16T10:16:18.344Z","runs":[["workshop","da6c38de-261a-4f98-b2d7-072f853b9428"],["failed","09e30fcb-24f6-46b3-a96f-3e5aaf0524c1"],["growth","51e61527-547d-4d08-b8fb-644e0949b549"]],"jour… |
| `captureManifest.runs` | ✅ | {"manifest":{"workshop":"da6c38de-261a-4f98-b2d7-072f853b9428","failed":"09e30fcb-24f6-46b3-a96f-3e5aaf0524c1","growth":"51e61527-547d-4d08-b8fb-644e0949b549"},"artifactSidecars":{"workshop":"da6c38de-261a-4f98-b2d7-072f853b9428","failed":"09e30fcb-24f6-46b3-… |
| `captureManifest.journeys` | ✅ | {"manifest":{"continuous-run":35,"verify-card":11,"verify-colour":2,"failed-experiment":9,"geometry-growth":8},"timeline":{"continuous-run":35,"verify-card":11,"verify-colour":2,"failed-experiment":9,"geometry-growth":8},"manifestBeats":65,"timelineBeats":65} |
| `captureManifest.consoleErrors` | ✅ | {"count":0,"errors":[]} |
| `coverage.link.verify-card` | ✅ | {"role":"workshop","selector":"#card-basic","property":"border-top-left-radius","timelineValues":{"before":"10px","after":"12px","expected":"12px"},"sidecarValues":{"before":"10px","after":"12px","expected":"12px"},"timelineAligned":"true","sidecarAligned":tr… |
| `coverage.link.verify-colour` | ✅ | {"role":"workshop","selector":"#footer-link","property":"color","timelineValues":{"before":"rgb(124, 58, 237)","after":"rgb(37, 99, 235)","expected":"#2563eb"},"sidecarValues":{"before":"rgb(124, 58, 237)","after":"rgb(37, 99, 235)","expected":"#2563eb"},"tim… |
| `coverage.link.failed-experiment` | ✅ | {"role":"failed","selector":"#dup","property":"height","timelineValues":{"before":"36px","after":"36px","expected":"40px"},"sidecarValues":{"before":"36px","after":"36px","expected":"40px"},"timelineAligned":"true","sidecarAligned":true,"timelineOutcome":"not… |
| `coverage.link.geometry-growth` | ✅ | {"role":"growth","selector":"#grow","property":"height","timelineValues":{"before":"36px","after":"200px","expected":"200px"},"sidecarValues":{"before":"36px","after":"200px","expected":"200px"},"timelineAligned":"false","sidecarAligned":false,"timelineOutcom… |

Notes: `geometry-growth` reports `aligned: "false"` and offers modes `before, after, side` only; its `--cf-split` CSS custom property keeps the default `50%` even though no divider is visible (`dividerVisible=false`, `sliderVisible=false`) and no divider view is captured. The validator therefore treats 'no divider' as: mode list excludes `divider`, divider/slider invisible, and no divider view.

## 3. Copied run artifacts (`artifacts/{workshop,failed,growth}`)

### workshop — run `da6c38de-261a-4f98-b2d7-072f853b9428`

41 artifact checks, 41 passed.

| viewport | density | css document | 2× raster | canonical raster | 2×→1× meanAbs RGB | 2×→1× meanAbs luma | changed share | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mobile | 2 | {"width":375,"height":1956} | [750,3912] | [375,1956] | 1.0174 | 0.9332 | 0.033196 | ✅ |
| tablet | 2 | {"width":768,"height":1920} | [1536,3840] | [768,1920] | 0.5062 | 0.4634 | 0.016572 | ✅ |
| desktop | 2 | {"width":1280,"height":1160} | [2560,2320] | [1280,1160] | 0.4997 | 0.4548 | 0.016448 | ✅ |

2× raster = CSS document × density; canonical page.png = CSS document; every referenced sha256/bytes/raster was verified. `report.json` snapshots/screenshots and the run `manifest.json` artifacts were verified too: {"referenced":28,"verified":28,"failures":[],"kinds":["check-screenshot","finding-screenshot","snapshot"]}; manifest {"present":true,"runId":"da6c38de-261a-4f98-b2d7-072f853b9428","artifacts":50,"verified":50,"failures":[]}.

| causeId | cause | outcome | aligned | declared values | changed share | meanAbs | radius fit / corner | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `c_a002d9cc2c59` | #card-basic border-top-left-radius | confirmed | True | 10px → 12px (expected 12px) | 0.002381 | 0.0303 | 10.12→12.12 | ✅ |
| `c_ee5b5df89acf` | #basic-cta height | confirmed | True | 36px → 40px (expected 40px) | 0.107023 | 3.7921 | — | ✅ |
| `c_66bc1304593d` | #card-team padding-left | confirmed | True | 16px → 20px (expected 20px) | 0.032844 | 3.6147 | — | ✅ |
| `c_00c9c74a6331` | #country height | confirmed | True | 38px → 40px (expected 40px) | 0.028412 | 1.812 | — | ✅ |
| `c_be8461ad88f5` | #terms width | confirmed | True | 16px → 18px (expected 18px) | 0.044685 | 5.1229 | — | ✅ |
| `c_4d9368968480` | #footer-link color | confirmed | True | rgb(124, 58, 237) → rgb(37, 99, 235) (expected #2563eb) | 0.021256 | 0.669 | — | ✅ |
| `c_cd91737040ca` | #email border-top-left-radius | confirmed | True | 6px → 8px (expected 8px) | 0.000388 | 0.0091 | 73 px in corner | ✅ |

Sidecar `before`/`after`/`expected` values equal the report cause's `counterfactual` values for every cause (checked per cause in `artifacts.<role>.cf.<id>.reportMatch`), and every referenced image exists with the recorded sha256, bytes and raster dimensions.

### failed — run `09e30fcb-24f6-46b3-a96f-3e5aaf0524c1`

16 artifact checks, 16 passed.

| viewport | density | css document | 2× raster | canonical raster | 2×→1× meanAbs RGB | 2×→1× meanAbs luma | changed share | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mobile | 2 | {"width":375,"height":812} | [750,1624] | [375,812] | 0.0002 | 0.0003 | 1.3e-05 | ✅ |

2× raster = CSS document × density; canonical page.png = CSS document; every referenced sha256/bytes/raster was verified. `report.json` snapshots/screenshots and the run `manifest.json` artifacts were verified too: {"referenced":2,"verified":2,"failures":[],"kinds":["check-screenshot","finding-screenshot","snapshot"]}; manifest {"present":true,"runId":"09e30fcb-24f6-46b3-a96f-3e5aaf0524c1","artifacts":12,"verified":12,"failures":[]}.

| causeId | cause | outcome | aligned | declared values | changed share | meanAbs | radius fit / corner | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `c_9aafe30e538f` | #dup height | not-achieved | True | 36px → 36px (expected 40px) | 0.0 | 0.0 | — | ✅ |
| `c_72d2950d2fe4` | #dup border-top-left-radius | confirmed | True | 10px → 12px (expected 12px) | 0.004386 | 0.0477 | 9.75→11.75 | ✅ |

Sidecar `before`/`after`/`expected` values equal the report cause's `counterfactual` values for every cause (checked per cause in `artifacts.<role>.cf.<id>.reportMatch`), and every referenced image exists with the recorded sha256, bytes and raster dimensions.

### growth — run `51e61527-547d-4d08-b8fb-644e0949b549`

13 artifact checks, 13 passed.

| viewport | density | css document | 2× raster | canonical raster | 2×→1× meanAbs RGB | 2×→1× meanAbs luma | changed share | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mobile | 2 | {"width":375,"height":812} | [750,1624] | [375,812] | 0.0012 | 0.0014 | 0.000128 | ✅ |

2× raster = CSS document × density; canonical page.png = CSS document; every referenced sha256/bytes/raster was verified. `report.json` snapshots/screenshots and the run `manifest.json` artifacts were verified too: {"referenced":2,"verified":2,"failures":[],"kinds":["check-screenshot","finding-screenshot","snapshot"]}; manifest {"present":true,"runId":"51e61527-547d-4d08-b8fb-644e0949b549","artifacts":10,"verified":10,"failures":[]}.

| causeId | cause | outcome | aligned | declared values | changed share | meanAbs | radius fit / corner | checks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `c_665dff92dce9` | #grow height | confirmed | False | 36px → 200px (expected 200px) | None | None | — | ✅ |

Sidecar `before`/`after`/`expected` values equal the report cause's `counterfactual` values for every cause (checked per cause in `artifacts.<role>.cf.<id>.reportMatch`), and every referenced image exists with the recorded sha256, bytes and raster dimensions.

## 4. Counterfactual pixel facts

| check | ok | measured |
| --- | --- | --- |
| `cf.workshop.radius.card-basic` | ✅ | {"selector":"#card-basic","property":"border-top-left-radius","declared":{"before":"10px","after":"12px"},"fittedBorderBoxRadiusCss":{"before":10.125,"after":12.125},"fittedFillRadiusCss":{"before":9.125,"after":11.125},"fillGrowthCss":2.0,"toleranceCss":0.75,"outsideColour":[241,245,249],"insideCo… |
| `cf.workshop.height.basicCta` | ✅ | {"selector":"#basic-cta","property":"height","declared":{"before":"36px","after":"40px"},"meanAbs":3.7921,"changedShare":0.107023,"changedPixels":12550,"pixels":117264,"maxChannelSum":568,"threshold":0.03} |
| `cf.workshop.changedShare.card-team.padding` | ✅ | {"selector":"#card-team","property":"padding-left","declared":{"before":"16px","after":"20px"},"meanAbs":3.6147,"changedShare":0.032844,"changedPixels":10937,"pixels":333000,"maxChannelSum":635,"threshold":0.001} |
| `cf.workshop.changedShare.country.height` | ✅ | {"selector":"#country","property":"height","declared":{"before":"38px","after":"40px"},"meanAbs":1.812,"changedShare":0.028412,"changedPixels":3411,"pixels":120056,"maxChannelSum":635,"threshold":0.001} |
| `cf.workshop.changedShare.terms.width` | ✅ | {"selector":"#terms","property":"width","declared":{"before":"16px","after":"18px"},"meanAbs":5.1229,"changedShare":0.044685,"changedPixels":755,"pixels":16896,"maxChannelSum":504,"threshold":0.001} |
| `cf.workshop.colour.footer-link` | ✅ | {"selector":"#footer-link","property":"color","before":"rgb(124, 58, 237)","after":"rgb(37, 99, 235)","expected":"#2563eb","purplePixels":{"before":231,"after":0},"bluePixels":{"before":0,"after":231},"sameGlyphArea":true,"thresholds":{"purpleBefore":">100","purpleAfter":"==0","blueBefore":"==0","b… |
| `cf.workshop.radius.email.cornerOnly` | ✅ | {"selector":"#email","property":"border-top-left-radius","declared":{"before":"6px","after":"8px"},"changedPixels":73,"clipPixels":188320,"changedShare":0.000388,"elementTopLeftRaster":[48,48],"cornerBoxRaster":[48,48,88,88],"cornerBoxCss":{"x":0,"y":0,"width":20,"height":20,"relativeTo":"element t… |
| `cf.failed.identical.dup.height` | ✅ | {"selector":"#dup","property":"height","outcome":"not-achieved","declared":{"before":"36px","after":"36px","expected":"40px"},"meanAbs":0.0,"changedShare":0.0,"changedPixels":0,"pixels":76608,"maxChannelSum":0,"thresholds":{"meanAbsMax":0.05,"changedShare":0},"reportConfirmed":false,"note":"a faile… |
| `cf.failed.radius.dup` | ✅ | {"selector":"#dup","property":"border-top-left-radius","declared":{"before":"10px","after":"12px"},"fittedBorderBoxRadiusCss":{"before":9.75,"after":11.75},"fittedFillRadiusCss":{"before":9.75,"after":11.75},"fillGrowthCss":2.0,"toleranceCss":0.75,"outsideColour":[241,245,249],"insideColour":[226,2… |
| `cf.failed.radius.dup.changedShare` | ✅ | {"changedShare":0.004386,"changedPixels":336,"meanAbs":0.0477,"threshold":0.001} |
| `cf.growth.separateClips.grow.height` | ✅ | {"selector":"#grow","property":"height","declared":{"before":"36px","after":"200px","expected":"200px"},"outcome":"confirmed","aligned":false,"alignmentBasis":"separate-clips","beforeRaster":[416,168],"afterRaster":[416,496],"afterHeightMinusBefore":328,"note":"164 px of growth cannot share the 24 … |

Notes:

- **Colour** (`#footer-link color`): purple (#7c3aed) and blue (#2563eb) pixel counts at tolerance ±2; the same glyph area changes colour, and the counts are identical before/after.
- **Radius** (`#card-basic border-top-left-radius`): the same quarter-disc coverage estimator as `tests/counterfactual-415.test.mjs` (fill radius fitted from the 2× clip; border-box = fill + 1 px border). The ~0.13 px systematic offset of the estimator is why the tolerance is ±0.75 CSS px. The failed run's `#dup` box has no border, so its fit uses border 0 and an interior sample inside the box (fitted 9.75 → 11.75 for declared 10 → 12).
- **Height** (`#basic-cta height`, 36→40 px) changes 10.7% of its clip; `#card-team padding-left`, `#country height` and `#terms width` change 2.8–4.5%, all above the >0.1% rule.
- **`#email border-top-left-radius`** (6→8 px at desktop): only the top-left corner changes. The 73 changed pixels are 0.039% of the 1070×176 clip — below the blanket >0.1% rule used for padding/width/height causes — and 100% of them lie inside the top-left 20×20 CSS px corner square (raster bbox 48..62 × 48..62 in the clip, i.e. 0..14 raster px = 0..7 CSS px from the element top-left). The repository acceptance test likewise excludes this cause from the >0.001 set; the validator enforces the corner-localised fact instead of a share that would reject a genuine 6→8 px corner. This is the only threshold adapted from the task wording.
- **Failed experiment** (`#dup height`, 36→40 px attempted): the sidecar says `not-achieved` and the two images are pixel-identical (mean diff 0, changed share 0) — an honestly unchanged after image, not a fabricated change. The same failed run's `#dup` radius experiment (10→12 px) is confirmed and its pixels do change (fitted 9.75 → 11.75, 0.44% of pixels changed).
- **Geometry growth** (`#grow height`, 36→200 px): `aligned: false`, alignment basis `separate-clips`, before raster 416×168 vs after raster 416×496 (after is 328 px taller) — the pair is not forced into one aligned divider.

## 5. Sharpness / detail gain at 2× (workshop, mobile)

Region: `#basic-cta` height at mobile — CSS {"x":37,"y":418,"width":301,"height":36} (button label text is the text-heavy crop used by the Phase 4.1.5 pilot (the button's .btn element)). canonical 1x crop at element rect; native 2x crop at rect*2 from supplemental/pages/mobile@2x.png; bicubic upscale of the 1x crop at the same 2x display size.

| crop | max gradient | p99 gradient | gradient energy | luminance levels | unique colours |
| --- | --- | --- | --- | --- | --- |
| canonical 1× | 255.99 | 186.77 | 4.319 | 43 | 47 |
| native 2× | 255.99 | 154.7 | 2.273 | 164 | 301 |
| canonical 1× bicubic-upscaled to 2× | 136.75 | 91.71 | 2.341 | 243 | 2601 |

- native 2× max gradient / bicubic-upscale max = **1.872×** (required > 1.4×); p99 ratio = **1.687×** (required > 1.3×).
- native 2× luminance levels **164** vs canonical 1× **43** (+121); a bicubic upscale produces 243 levels.
  The level-count assertion required by the task (2× crop has more luminance levels than the 1× crop) holds. A bicubic upscale creates interpolated levels too (more than the native crop), so the level count alone is not the detail proof; the max/p99 gradient ratios above and the native-vs-upscale difference carry that claim.
- native 2× vs bicubic upscale: mean abs luma diff 2.15, RGB diff 2.263 — the 2× capture is not an interpolation.

## 6. Coordinate mapping (workshop)

| element (from report.json checks) | rect (CSS px) | content meanAbs RGB | content changed share | best offset (px) | best meanAbs luma | (0,0) meanAbs luma | second-best meanAbs luma |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #card-basic border-top-left-radius @ mobile | {"x":16,"y":313,"width":343,"height":162} | 1.0936 | 0.035489 | (0, 0) | 0.8693 | 0.8693 | 2.711 |
| #basic-cta height @ mobile | {"x":37,"y":418,"width":301,"height":36} | 1.2899 | 0.044758 | (0, 0) | 0.7668 | 0.7668 | 3.007 |
| #footer-link color @ mobile | {"x":164,"y":1880,"width":37,"height":20} | 6.6725 | 0.259459 | (0, 0) | 4.4248 | 4.4248 | 6.8499 |
| #email border-top-left-radius @ desktop | {"x":648,"y":450,"width":487,"height":40} | 0.0106 | 0.001386 | (0, 0) | 0.0076 | 0.0076 | 0.2261 |

Content match: canonical 1× crop vs 2× crop box-downsampled by 2 (threshold < 8 mean abs RGB). Offset search: integer dx,dy ∈ [-2,2] over the element rect + 8 CSS px margin; best offset must be within 1 px of (0,0). All four elements best-match at (0,0). Full 5×5 offset surfaces are in `comparisons/coordinate-mapping.json`.

| colour | expected RGB | samples (2× page vs canonical) | ok |
| --- | --- | --- | --- |
| cardWhite | [255,255,255] | CSS (340, 330) → 2× (255, 255, 255) (canonical (255, 255, 255)); CSS (200, 460) → 2× (255, 255, 255) (canonical (255, 255, 255)) | ✅ |
| buttonFill | [226,232,240] | CSS (50, 436) → 2× (226, 232, 240) (canonical (226, 232, 240)); CSS (320, 436) → 2× (226, 232, 240) (canonical (226, 232, 240)) | ✅ |
| canvas | [241,245,249] | CSS (4, 333) → 2× (241, 245, 249) (canonical (241, 245, 249)); CSS (4, 500) → 2× (241, 245, 249) (canonical (241, 245, 249)) | ✅ |

Expected colours come from the report's own computed values (`#card-basic` background `#ffffff`, `#basic-cta` background `#e2e8f0`) and the page canvas (`#f1f5f9`, equal to the fitted corner's outside colour); samples are the mode of a 5×5 patch at the CSS position on the 2× page, and must also match the canonical 1× sample.

## 7. Comparisons at identical display scales (`comparisons/`)

- **`comparisons/page-1x-display.png`** — mobile CSS region {"x":0,"y":289,"width":375,"height":240} (card #card-basic (y 313-475) plus button #basic-cta (y 418-454), the content-rich card/button area); 1× display scale; left canonical 1× native, right supplemental 2× box-downsampled to 1×. mean abs RGB diff **0.7176**, luma diff 0.6553, changed share 0.023378 (threshold < 2.0).
- **`comparisons/detail-2x-display.png`** — mobile CSS region {"x":37,"y":418,"width":301,"height":36} (button label text inside #basic-cta (same crop as the sharpness check)); 2× display scale (both panels 602×72); left canonical 1× bicubic-upscaled to 2×, right native 2×. max gradient 255.99 vs 136.75 (1.872×); p99 154.7 vs 91.71 (1.687×); native vs upscale mean abs luma diff 2.15.
- **`comparisons/divider-pair.png`** — `#card-basic border-top-left-radius` before/after clips at 2× (same scale) plus a 3× zoom of the top-left corner; fitted border-box radius 10.125 → 12.125 CSS px (fill 9.125 → 11.125); 0.24% of pixels changed.
- **`comparisons/coordinate-mapping.json`** — element rects, content metrics, the full 5×5 offset search surfaces and colour samples.

## 8. Contact sheets

| file | kind | content | image |
| --- | --- | --- | --- |
| `contact-sheet-beats.png` | beats | 65 beat thumbnails | 1974×5906 |
| `contact-sheet-counterfactual.png` | counterfactual | 10 before/after cases {"workshop":7,"failed":2,"growth":1} | 1398×1421 |

`contact-sheet-beats.png`: every timeline beat (journey · kind · view · surface; progress · subject; file · atSeconds). `contact-sheet-counterfactual.png`: all 10 counterfactual pairs (7 workshop + 2 failed + 1 growth), each with outcome, declared values, the measured pixel fact, and before|after at the same display scale.

## Method, thresholds and honest caveats

- **Agreement definition.** The pass/fail threshold uses the Phase 4.1.4 convention: convert both images to RGB, take `ImageChops.difference(left, right).convert('L')`, and count the share of pixels ≤ 12/255 (luma difference). The stricter per-channel variant (max RGB channel difference ≤ 12/255) is also recorded per beat as `agreementMaxChannel`; see section 1 for the one beat that sits below 0.95 under that stricter measure while agreeing at 0.98 in luma.
- **Frame clock.** Frames are decoded at 2 fps; frame *k* is treated as time *k*/2 s. Each beat is searched only within ±3.0 s of its `atSeconds`, so the ±3.0 s alignment requirement is bounded by the window; equal-agreement frames (static screens) are resolved toward the declared second and the tie count is recorded. Measured offset: median None s, max |offset| None s over 65 beats.
- **Determinism.** No randomness, no network, no Studio, no tests. The validator only reads capture output and writes under the output root. Re-running it on the same files produces the same measurements (only `generatedAt` changes).
- **What is not claimed.** Matching a screenshot to a frame proves the timeline describes this recording; a 2× crop with higher gradients proves real rendered detail rather than interpolation; before/after pixel counts prove the experiment changed the picture. None of this proves the audit's diagnosis is right or that a person would find the result readable.
- **Failed and growth runs.** The failed run's `not-achieved` pair is validated as pixel-identical; the growth run is validated as two separate clips with different rasters, never as an aligned divider.

_Full per-check data: `artifact-validation.json` (`checks` array; every entry is `{name, ok, measured}`)._
