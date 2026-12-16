# Phase 4.1.4 — Continuous inspection

**Status: implemented and verified.** The contract, sequence and journey suites pass (24/24,
14/14, 7/7), the full suite passes (154/154), the runtime matrix passes (40/40 checks at four window
sizes) and the captured evidence validates (146/146 frame and file checks, 27/27 disclosure checks;
one recording, 84 beats, matching offset −1.13 s measured from a real frame match). The commands are
in §8, the artefacts under `evidence/phase4.1.4/`.

This document describes the code in `studio/public/lib/presentation.js` (new),
`studio/public/lib/sequence.js` (new), `studio/public/lib/inspection.js`,
`studio/public/app.js` and the `#journey-bar` markup in `studio/public/index.html`.
No claim below rests on a vision model; see §7.

---

## 1. What this milestone replaces

Before 4.1.4, a guided journey belonged to one finding selected by hand in the rail. Reviewing the
next finding meant selecting another row; and the same element at mobile, tablet and desktop was
three unrelated selections. 4.1.4 replaces per-finding selection with one sequence-aware
presentation over the recorded run.

| Complaint | Before 4.1.4 | Now |
| --- | --- | --- |
| Reviewing a run meant selecting each finding by hand | Play presented the finding selected in the rail; a 28-finding run needed 28 selections | the director walks a sequence of recorded subjects automatically; the reader steers scope and, when they want to, the subject |
| Cross-viewport continuity was a coincidence of clicks | the same element and property at three widths were three selections | subjects sharing a selector and property are adjacent and ordered by recorded viewport order |
| A pass or an unsupported check had no presentation | the inspector assumed a failing finding with a cause and a counterfactual | a single selection is presented whatever its status, and the inspector states what is and is not claimed |
| Values could be revealed by the renderer | the old guided-beat builder carried recorded values as caption strings | a beat carries no value; the contract decides disclosure and the illustration carries the numbers |
| Progress read as playback position | the transport showed the raw event position (`n / N`) | the journey bar states `Subject n / m · beat i / k`, in the selected sequence's units |
| The whole run was not a reviewable object | there was no denominator over findings | a scope has a real denominator: the workshop run is 28 recorded findings |

The workshop sequence is measured, not asserted: the journey test walks the whole-run scope and
finds `28` subjects across the three viewports, with the progress line reading
`Subject 1 / 28 · beat 1 / 7` (`tests/phase414-journey.test.mjs`, P1).

## 2. The presentation contract

`presentation.js` is pure. It takes recorded evidence and returns a description and one
illustration, so every renderer can be exercised without a browser and nothing can be invented on
the way to the screen.

```
recorded evidence  →  finding identity  →  inspection subject  →  property family  →  beat  →  disclosure
```

| Layer | Source | What it may decide |
| --- | --- | --- |
| Recorded evidence | the engine's check, finding and cause records | nothing — it is read, never computed here |
| Finding identity | the recorded finding id (`null` for a passing check) | whether there is a failure to explain |
| Inspection subject | one viewport, one selector, one property | what the beats are about |
| Property family | `PROPERTY_GROUPS`, mirrored 1:1 from the engine registry (`src/properties.ts`) | which illustration — or which honest fallback — is used |
| Beat | `buildBeats` | which part of the story is on screen, and for how long |
| Disclosure | `valuesFor`, `verdictFor`, and what each illustration is given | when a value may appear |

A test cross-checks `PROPERTY_GROUPS` against `src/properties.ts`, so the client cannot drift into a
private taxonomy. Every family declares the same contract: group, properties, required recorded
fields, `canIllustrate`, `illustrate`, `fallbackNote`, accessible description, and the beat at which
its expected value may be disclosed. When a required record is missing the contract draws nothing
and returns the reason (for example `no recorded element box`), which the UI states instead of going
blank.

### The six property groups

| Group | Registry properties | Family | What is drawn |
| --- | --- | --- | --- |
| `radius` | `border-top-left-radius`, `border-top-right-radius`, `border-bottom-right-radius`, `border-bottom-left-radius` | radius | corner arcs at the recorded corner, with both axes drawn: one measured curve at measure, measured plus expected at compare |
| `geometry` | `width`, `height` | geometry | a bar with end ticks — horizontal for width, vertical for height — for the measured value, and a second bar at compare |
| `box` | `padding-top/right/bottom/left`, `margin-top/right/bottom/left` | box | a band on the recorded element box at the affected side; at compare, an expected band beside it |
| `color` | `color`, `background-color` | color | one swatch at measure, two at compare |
| `border` | `border-top/right/bottom/left-width` | text | no illustration: the measurement is stated as text, with the reason |
| `typography` | `font-size`, `font-weight`, `line-height` | text | no illustration: the measurement is stated as text, with the reason |

Five families implement the contract (`radius`, `geometry`, `box`, `color`, `text`); border and
typography resolve to the text family, which has `canIllustrate: () => false` and states that the
property has no recorded geometry to illustrate. Nothing draws a substitute edge or guide.

### The shared-scale rule

The measured illustrations (radius, geometry, box) share a square `120 × 120` viewBox with a 10 px
inset, so a stroke is never clipped; the colour swatches use a `120 × 104` frame. For radius and
geometry, a compare state draws both values at **one** scale, chosen so the largest value drawn
fills the frame (`fitScale`, capped at 10 px per recorded unit); a 10 px radius and a 12 px radius
are therefore drawn in a 10 : 12 ratio, not as two full-size shapes. The box family derives one
thickness per unit from the measured value and uses it for both bands, so the bands keep that ratio;
the test measures the drawn radii and requires their ratio to equal `10 / 12` within 0.02.

At measure only the measured value is drawn and named, because the rule is not on screen yet. Both
the radius and the geometry family fit their measure scale to the measured value alone, so the
withheld expectation cannot influence the drawing: a proportional bar whose length depended on the
rule would put the rule's size on screen before it was disclosed. Two tests hold this: one draws the
same measurement against a small and a huge expectation and requires an identical bar/arc, and one
requires the measure illustration to contain exactly one curve. The expectation is never drawn and
never named before compare:
`valuesFor` returns the measured row only for observe, acquire and measure, `verdictFor` returns
`null` before compare, and `DISCLOSURE_GUARD` names the rule once — early beats are `observe`,
`acquire`, `measure`, and the fields they may not reveal are `expected`, `cause`, `counterfactual`
and `attribution`.

Every illustration says what it is. Captions include "not a screenshot", "the padding box itself is
not captured" (box), and "compared by channel distance, with no contrast or perception claim"
(colour); each SVG is exposed as `role="img"` with an accessible description that repeats that it
is a schematic.

## 3. The status-aware inspector

The inspector is the same reserved panel HF02 established; 4.1.4 makes its content depend on the
recorded status, not on the assumption of a defect.

| Recorded status | What the inspector says | Beats |
| --- | --- | --- |
| `pass` | "Nothing to diagnose." The check matches its confirmed rule, so the engine recorded no cause for it; the journey has no diagnose or verify beat to present, because `buildBeats` omits them. | observe, acquire, measure, compare, continue |
| `fail` with a cause | the recorded declaration, its `file:line:column`, layer, specificity, media scope and competing declarations. | observe, acquire, measure, compare, diagnose, … |
| `fail` with a verified counterfactual | the recorded `before → after` proof, the representative element that was re-measured, and the statement that one test stands for N findings when the cause is grouped. | … verify, continue |
| `fail` with a cause but no counterfactual | "No counterfactual was recorded. The engine attributed a cause … but did not verify it in an isolated context, so the cause stays unconfirmed." | observe … diagnose, continue |
| `fail` without a cause | "The engine did not confirm a CSS cause for this finding in this run." No cause is borrowed from another finding. | observe, acquire, measure, compare, continue |
| `unsupported` (and `skipped`) | "No outcome is claimed." The reason the engine could not measure the property is stated; an unsupported or ambiguous check is not a defect and no cause is attributed to it. | observe, acquire, measure, compare, diagnose, continue |
| `ambiguous` | "No outcome is claimed." the element identity is ambiguous; no cause and no counterfactual. | observe, acquire, measure, compare, diagnose, continue |

Only a real comparison failure is coloured as a failure (`tone: 'fail'`). A pass is `pass`; every
other status is neutral, and the verdict chip reads `not measured` or `ambiguous identity` instead
of a deviation. An unsupported check runs no counterfactual, and the contract does not invent a
`diagnose` or `verify` beat for a passing check — `buildBeats` omits them rather than filling them.

## 4. The sequence model

A **subject** is one recorded inspection: one property of one element in one viewport. A
**sequence** is an ordered list of subjects the director walks. The sequence never invents a
subject: every entry carries the recorded key it came from.

- `subjectKey` = viewport + selector + property; it is stable and unique per recorded check.
- `continuityKey` = selector + property; it is the identity that survives a viewport change.

### The four scopes

| Scope | `focus` | Subjects | Denominator in the workshop run |
| --- | --- | --- | --- |
| `finding` | viewport, selector, property | exactly the recorded check selected — **whatever its status** | 1 |
| `component` | `componentId`, or the selector of one of its elements | the recorded findings of that component | a subset of the run (3 for the Button in the sequence test) |
| `cause` | `causeId` | the recorded findings that the cause explains | a subset of the run (4 in the sequence test) |
| `run` | none | every recorded finding, grouped by element and property | 28 (journey test) |

A multi-subject sequence is a review of what the audit found: it presents the recorded findings,
not the several hundred passing checks behind them. That is why scope `run`, `component` and
`cause` include only subjects with a finding id, and why the journey bar adds
`N passing checks summarised, not narrated` when the report has passing checks. A single
selection is different: scope `finding` always presents exactly one record, including a pass, an
unsupported check and an ambiguous identity — that is how those statuses are explained at all.
The builder can opt into the exhaustive list (`include: 'all'`); the Studio does not use that
option in 4.1.4.

Ordering is what makes cross-viewport continuity possible. Subjects are grouped by
`(selector, property)`; groups are ordered by their first recorded appearance, and the members of
a group are ordered by the recorded viewport order, then by recorded event. Advancing the sequence
therefore moves mobile → tablet → desktop for the same element and property before it moves on.
Each subject records `viewportCount` and its own `viewportPosition` in that group, so a group of
one is never presented as a cross-viewport story.

### Checkpoints

A checkpoint is a deterministic value, not a progress percentage:
`checkpointOf(sequence, subjectIndex, beatIndex)` returns
`{ scope, focus, subjectIndex, beatIndex, subjectKey }`. `resolveCheckpoint` re-resolves it against a
possibly rebuilt sequence: the **recorded subject key wins over the index**, so the checkpoint
survives a rebuild with a different viewport order; a key that no longer exists falls back to the
clamped index, and the beat index is clamped to that subject's own beat count (7 when no count is
supplied). The Studio's deterministic jump into a sequence is `goToSubject(index, { beatIndex })`;
the journey test uses it to land on `#footer-link` at beat 3 and confirms the bar reports the same
subject.

Progress is stated in the sequence's own units and never as a fabricated percentage:

- The journey bar reads `Subject n / m · beat i / k`.
- The contextual panel header reads `i / k · subject n / m`.
- The bar fill is the same ratio (`progressOf`): completed subjects plus the fraction of the current
  subject. It is a drawing of that position, not an execution claim; the numerals are the statement.
- Engine execution progress is a different quantity — viewports completed — and stays in the header
  run bar, where execution is reported.
- The denominator is always the selected sequence, never the whole recording. A scope that resolves
  to zero subjects starts nothing and presents nothing.

A subject is only claimable after the recording reaches it: a finding whose recorded event is
later than the playhead is not presented, so a journey started mid-replay cannot describe a result
that has not happened yet.

## 5. The director controls

The journey bar (`#journey-bar`, hidden until a sequence is active) carries the sequence controls
and its readout:

| Control | What it does |
| --- | --- |
| Scope selector | `Finding`, `Component`, `Cause`, `Whole run`. Rebuilds the sequence for the current selection, marks the active scope with `aria-pressed`, and names the scope in each button's title. `Cause` is disabled, with a title that says why, when no cause is recorded for the current check. |
| `◀ Subject` / `Subject ▶` | Move to the previous or next recorded subject, starting at its first beat. Disabled at the ends of the sequence. |
| `Skip` | Move to the next subject without presenting the remaining beats of this one; playback continues if it was playing. At the last subject it ends the journey. |
| `Replay subject` | Re-enter the current subject and present it again from beat 0. |
| Identity line | `component · property`, plus the viewport label and `viewport p / n` when the element and property span viewports. |
| Meter | Progress in subjects and beats, plus what the sequence covers (see §4). |

The director itself is automatic. When the last beat of a subject is presented, the next recorded
subject is entered — the reader is never asked to pick the next finding by hand — and when the
sequence is exhausted the journey finishes, commits the completed inspection to the history, and
drops the sequence so no stale progress survives. A `continue` beat commits its subject exactly
once.

**Pause is a reading state.** `pause()` clears the pending beat callback and stops playback, and
nothing else: the beat, its banner, the step rail, the reserved panel and the overlays stay exactly
as they were. Play on a paused guided journey resumes at the same subject and beat; only a
finished journey starts over. Resuming does not re-read the sequence into a different shape.

**Changing the subject ends the session.** If the selection moves to another recorded check, or the
bound finding stops resolving, `reconcileJourney()` ends the guided session and drops its beats, so
the banner, rail and panel never describe a finding that is no longer selected.

## 6. Live vs replay honesty

`#mode-badge` is a projection of two things: the run state and the presentation. It has four
states, and they never look alike:

| Badge | When | What it means |
| --- | --- | --- |
| `LIVE` | a run is in progress | the engine is producing events now |
| `RECORDED` | a finished run, browsing; title "Recorded run — browsing" | the run is over; nothing is being measured now |
| `REPLAY` | chronological playback of recorded events; title "Replaying recorded events in chronological order" | a recording is being played back in event order |
| `GUIDED ▶` / `GUIDED ⏸` | a guided sequence owns the presentation; title "Guided inspection of the recorded run — nothing is being re-measured" | a recorded run is being explained as a sequence |

The rule is structural: chronological replay is not a guided explanation and never silently
becomes one. Starting Replay ends any guided session before the first event is played. Starting a
journey is the explicit act that turns recorded evidence into an explanation; the presentation
does not slide from one into the other. When a guided journey started from Replay finishes, the
mode returns to `RECORDED` instead of leaving Replay implied.

The journey test asserts the badge behaviour directly: `GUIDED` (and no `LIVE`) during a beat, and
`REPLAY` for playback that is not a journey (`tests/phase414-journey.test.mjs`, P6).

## 7. What is deterministic and what is not

**Deterministic.** Subjects, their order, their keys, their beat lists and their illustrations are
pure functions of the recorded model: the same run produces the same subjects in the same order on
every read, and no function in `presentation.js` or `sequence.js` reads the clock, the network or
the DOM. Illustration geometry is computed from the recorded values with a fixed viewBox and no
time-dependent input; values and deviations are formatted to two decimals. `checkpointOf` /
`resolveCheckpoint` and `progressOf` are arithmetic over the sequence. Recording determinism itself
is the engine's guarantee (invariants I3/I4), not this layer's.

**Checked by measurement, not opinion.** Visual claims are checked three ways:

- **DOM geometry.** The journey test compares the annotation rectangle with the camera's projection
  of the recorded element rectangle and requires agreement within 2 px, then advances a subject and
  requires the annotation to be reprojected onto the tablet element, with exactly one active device.
  The runtime matrix checks containment of the journey bar, panel and rail, the reserved stage width,
  device-window occlusion, one active device, Lens containment and target-in-safe-box at four window
  sizes.
- **Decoded PNG pixels.** `render-integrity.mjs` decodes screenshots with `pngjs` and measures mean
  luminance; `scripts/phase414-evidence.py` opens every beat capture with Pillow and compares it
  against the frame decoded from the recording.
- **ffmpeg frame decode.** The capture script records what surface each beat showed, at the
  wall-clock second it was on screen, into `timeline.json`. The validator decodes the video at that
  second with `ffmpeg`, resizes only if necessary, and requires at least 95 % of pixels to agree
  within 12/255 with that beat's screenshot; the mean absolute difference is recorded per beat in
  `artifact-validation.json`.

**Not deterministic, and stated as such.** The recording is lossy video, so a decoded frame is never
byte-identical to a screenshot; the validator uses a pixel-agreement threshold, not equality. The
wall-clock `atSeconds` values are capture-session times, not engine timestamps. Raster density is
pinned to the reference toolchain (Playwright 1.56.1 / Chromium 141.0.7390.37); nothing in this
milestone claims pixel identity outside that environment.

**No vision model.** There is no vision-model review in this environment — the vision endpoint is
quota-limited (the previous milestone recorded HTTP 429) — so no claim in this document is a model's
judgement, and the evidence report must say so. The validator's own limitations list states: "No
vision model is available in this environment; every visual claim is pixel arithmetic." Human
product acceptance remains pending.

## 8. Verification

Prerequisites: `npm ci && npm run build` once. The journey test, the runtime matrix and the capture
script each spawn their own Studio on a private port, and the Studio starts the fixture server on
`127.0.0.1:4173`, which is a singleton — these gates must not run at the same time as each other or
as another audit. The two inherited gates expect a Studio already running on port 4400
(`STUDIO_URL` overrides it).

| Gate | Exact command | What it proves |
| --- | --- | --- |
| Presentation contract | `node --test --test-concurrency=1 tests/phase414-presentation.test.mjs` | 23 pure tests: the registry mirror, family resolution, beat disclosure (a beat carries no recorded value), pass/unsupported behaviour, each family's drawn marks, values withheld until compare, and five negative controls asserting the contract fails closed. |
| Sequence model | `node --test --test-concurrency=1 tests/phase414-sequence.test.mjs` | 14 pure tests: subject and continuity keys, cross-viewport order, scope denominators, single-selection status, empty scopes, dedupe, checkpoint survival and clamping, progress units, record normalisation. |
| Journey suite | `node --test --test-concurrency=1 tests/phase414-journey.test.mjs` | 7 integration tests in a real browser, each spawning its own Studio on port 4479 with a temporary runs directory: whole-run walking, one subject per property family, pass and unsupported truths, director controls and checkpoint jumps, cross-viewport reprojection, badge honesty, and scope denominators. |
| Full suite | `npm test` | `node --test --test-concurrency=1 tests/*.test.mjs`: the release gate, including the inherited 4.1–4.1.3 and HF02 suites. 44 of the declared tests are the three files above. |
| Runtime matrix | `node scripts/verify-phase414-runtime.mjs` | Spawns its own Studio on port 4471 and measures ten checks at each of four window sizes (1366×768, 1536×960, 1600×1000, 1920×1080); writes the matrix and the session outcome to `evidence/phase4.1.4/runtime-matrix.json`; exits 1 on any failure. |
| Acceptance capture | `node scripts/capture-phase414.mjs` | Spawns its own Studio on port 4472 and writes `evidence/phase4.1.4/`: one PNG per presented beat, `timeline.json`, one recording of the whole session (`video/continuous-run.webm`), which covers the continuous run and the cross-viewport pass, and `capture-manifest.json`. |
| Evidence validation | `python scripts/phase414-evidence.py` | Decodes the recording with `ffmpeg`, compares frames with Pillow, writes `artifact-validation.json` and two contact sheets, and exits 1 if any check fails. Requires `ffmpeg` and Pillow. |
| Inherited: render integrity | `node scripts/render-integrity.mjs` | PNG-level render, beat and runtime integrity with negative controls, against a Studio on port 4400. |
| Inherited: HF02 runtime | `node scripts/verify-hf02-runtime.mjs` | 15 interaction checks against a Studio on port 4400, including repeated journeys, offline replay, panel combinations and reduced motion. |

Measured while writing this document, from the same checkout: `23/23`, `14/14` and `7/7` pass (the
journey suite took 99 s and spawns its own Studio). The runtime matrix and capture results belong to
`evidence/phase4.1.4/`; the full suite is the release gate. None of those three is restated here.

## 9. Known limitations

1. **Border and typography have no illustration.** They resolve to the text family; the inspector
   states the measured value and, at compare, the expected value and deviation as text. No edge,
   guide or glyph geometry is invented. The family carries a fallback note explaining why; the
   readout prints a reason when a required record is missing, not the fallback note for every such
   subject.
2. **The box family draws the recorded border-box.** The band is derived from the recorded spacing
   value and the recorded element box, and its caption says "the padding box itself is not
   captured". It shows the affected side at a derived thickness, not a pixel-accurate nest of
   content, padding, border and margin.
3. **Colour comparison is numeric channel distance.** The comparison is the recorded channel
   distance; the caption and the readout make no contrast, legibility or perception claim.
4. **No vision-model or human review of the captures.** The environment's vision endpoint is
   quota-limited; every visual claim is DOM geometry, decoded PNG pixels or an ffmpeg-decoded frame.
   Human product acceptance is pending.
