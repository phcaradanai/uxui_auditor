# Phase 4.1.4 — Continuous inspection experience

**Status:** implemented and verified in this checkout. The full suite is the gate; the evidence in
this directory is produced by the scripts named below and validated without a vision model.

## What changed, in one paragraph

A recorded run is no longer inspected one finding at a time. The Studio builds an ordered
**sequence** of recorded *subjects* — one check, identified by `(viewport, element, property)` — and
the director walks it: single finding, whole component, recorded cause group, or the whole run.
Each subject is explained with its own beats, its own property-family illustration, and a
truthful state for a pass, an unsupported check or an ambiguous one. The reader can pause, resume,
step, skip, replay and switch scope without ever picking the next finding by hand, and the badge
says whether they are looking at a live run, a recorded run, a chronological replay or a guided
explanation.

## The contract (`studio/public/lib/presentation.js`)

| layer | what it is | what it may not do |
| --- | --- | --- |
| recorded evidence | the engine's check / finding / cause records | be recomputed in the client |
| finding identity | the recorded finding id, `null` for a passing check | be borrowed from another finding |
| inspection subject | `(viewportId, selector, property)` | be invented when nothing was recorded |
| property family | radius, geometry, box, color, border, typography — from the engine's own registry | carry its own property list |
| beat | observe → acquire → measure → compare → diagnose → verify → continue | carry a recorded value |
| disclosure | `valuesFor`, `verdictFor`, `DISCLOSURE_GUARD` | reveal the rule before `compare` |

`tests/phase414-presentation.test.mjs` cross-checks `PROPERTY_GROUPS` against `src/properties.ts`,
so the two taxonomies cannot drift apart.

### Families and what each one draws

| group | properties in this recording | family | illustration |
| --- | --- | --- | --- |
| `radius` | `border-*-radius` | radius | corner arcs at the recorded corner, on one shared scale |
| `geometry` | `width`, `height` | geometry | measured bar with end ticks (horizontal for width, vertical for height) |
| `box` | `padding-*`, `margin-*` | box | the recorded border-box plus the spacing band on the affected edge |
| `color` | `color`, `background-color` | color | swatches of the recorded values |
| `border` | `border-*-width` | text | no illustration; the measurement is stated |
| `typography` | `font-size`, `font-weight`, `line-height` | text | no illustration; the measurement is stated |

Two invariants keep the drawings honest, and both are tested:

1. **Shared scale.** A compare state draws the measured and the expected value at one scale, so the
   drawn ratio equals the recorded ratio (10 : 12 for the workshop card).
2. **No scale leak.** A measure state fits its scale to the measured value *alone*. A proportional
   bar or arc whose length depended on the withheld expectation would put the rule's size on screen
   before `compare`; `tests/phase414-presentation.test.mjs` draws the same measurement against a
   small and a huge expectation and requires an identical drawing.

## The status-aware inspector

| recorded status | diagnose beat | verify beat | colour |
| --- | --- | --- | --- |
| `fail` with a verified cause | the declaration and its attribution | the counterfactual | failure |
| `fail` without a cause | "no cause claimed" | "no counterfactual was recorded" | failure |
| `pass` | "nothing to diagnose" (no such beat) | — (no such beat) | pass |
| `unsupported` / `skipped` | "no outcome is claimed" + the reason | — (no such beat) | neutral |
| `ambiguous` | "no outcome is claimed" + the ambiguity | — (no such beat) | neutral |

A passing check therefore has five beats, not seven: nothing is padded in to fill the shape.

## Sequences (`studio/public/lib/sequence.js`)

* A multi-subject sequence presents the **recorded findings**; the several hundred passing checks
  are summarised in the journey bar ("362 passing checks summarised, not narrated"), never narrated.
* A single selection is presented **whatever its status**, which is how a passing or unsupported
  check is explained on its own.
* Subjects are grouped by `(selector, property)` and ordered by the recorded viewport order, so
  mobile → tablet → desktop for one element are adjacent.
* Progress is stated as `Subject n / m · beat i / k`, never as a percentage.
* `checkpointOf` / `resolveCheckpoint` keep a deterministic position that survives a rebuild: the
  recorded subject key wins over an index.

## Director controls

`#journey-bar` carries the scope selector (Finding · Component · Cause · Whole run), the current
subject and viewport, prev / next / skip / replay, and a progress meter. Pause keeps the reading
state; resume continues the sequence instead of restarting it; `Replay` in the header always means
chronological playback and can never silently become a guided explanation.

## Verification in this directory

| artefact | produced by | what it proves |
| --- | --- | --- |
| `runtime-matrix.json` | `node scripts/verify-phase414-runtime.mjs` | ten checks × four window sizes (1366×768, 1536×960, 1600×1000, 1920×1080), plus a session-health block |
| `beats/*.png` | `node scripts/capture-phase414.mjs` | one real capture per presented beat, 84 beats over 9 journeys |
| `timeline.json` | same | every beat's timestamp and the text it showed, so the recording can be checked against it |
| `video/continuous-run.webm` | same | the whole session recorded by the browser |
| `artifact-validation.json` | `python scripts/phase414-evidence.py` | 146/146 frame and file checks, 27/27 disclosure checks |
| `contact-sheet-families.png` | same | one capture per property family at measure and compare |
| `contact-sheet-run.png` | same | the continuous run, beat by beat |

The video is not decoration: the validator decodes it at 2 fps, matches each beat capture against
the frames, measures the recording offset from a real frame match (−1.13 s in this run), and requires
95 % of pixels to agree within 12/255 **and** the matched frame to sit within 3 s of the recorded
timestamp. A timeline that did not describe the recording could not pass.

## Limitations, stated plainly

* **No vision model in this environment.** The vision endpoint is quota-limited (HTTP 429), so no
  visual claim here rests on a model's opinion: frames are decoded with ffmpeg, compared as pixels
  with Pillow, and geometry is measured from the DOM.
* `border` and `typography` have no illustration: the recording carries a value but no geometry to
  draw, and the UI says so rather than inventing a picture.
* The `box` family draws the recorded border-box; the padding box itself is not captured, and the
  caption says so.
* Colour comparison is numeric channel distance. No contrast, harmony or perception claim is made.
* Frame matching proves the composition that was painted. It does not prove a reader understood it.

## Defects found and fixed while verifying

1. **Closed inspector widened the document.** The off-canvas drawer extended
   `documentElement.scrollWidth` by 368–408 px (script-scrollable, no visible scrollbar). Fixed with
   `.workspace { overflow-x: clip }`; the matrix now requires `scrollWidth === innerWidth`.
2. **Director height was assumed, not measured.** `--director-h` was a 130 px constant while the
   footer's three rows needed ~149 px, crushing the step rail from 57 px to 7 px. The footer row is
   now content-sized and the measured height is published as `--director-h`.
3. **The stage reserved more than its row.** `ensureStageHeight()` hard-coded a 96 px director, so
   the stage was 534 px in a 478 px row and the device painted under the journey bar. It now reads
   the live geometry and never exceeds the row.
4. **A measure illustration could leak the rule's size.** The radius family fitted its scale to
   `[measured, expected]` at measure; the geometry family did the same. Both now fit the measured
   value alone, with a regression test.
