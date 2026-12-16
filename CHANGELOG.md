# Changelog

All notable changes to this project are documented here. The project uses
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) structure and semantic
versioning for the tool.

## [4.1.5] — 2026-12-16

### Added

- **Supplemental high-resolution evidence (opt-in and additive).** `config.evidence` (v4) or
  `--hi-res-capture` / `--counterfactual-visuals` capture a 2× full-page PNG of every viewport in
  the *same DPR-1 page state* (CDP `Page.captureScreenshot` with `clip.scale = 2`), and a page-state
  probe records whether that capture is interchangeable with the canonical evidence. Artifacts live
  under `supplemental/`; `supplemental.json` at the run root is their only index. Canonical
  screenshots are byte-identical to a standard run; `report.json` values and schema are unchanged.
  `manifest.json` gains `supplemental-*` roles and `verifyRun()` now checks the sidecar, artifact
  hashes, canonical immutability and unreferenced supplemental files.
- **Genuine visual counterfactual evidence.** `CauseInspector.counterfactualWithVisuals()` runs the
  existing isolated experiment and also captures the before/after clip of the representative
  element at 2×, with identical clips when the geometry stays inside the margin and separately
  labelled clips when it does not. Outcomes are never forced: `confirmed`, `numeric-only`,
  `not-achieved`, `inconclusive`, `unavailable`; unstable readings confirm nothing. Grouped causes
  share one representative experiment and record `affectedCount` and
  `verificationScope: representative-element-only`. The report's counterfactual shape is untouched.
- **Resolution-aware Studio.** The page layer paints the 2× bitmap at the recorded CSS size after
  preloading it (the canonical image stays until the swap; failures fall back to canonical); a
  `Detail 2×` badge states which raster is shown. Guided magnification is derived from the recorded
  raster detail and the display DPR: `clamp(max(1, sourceDensity / displayDpr), 1, 4)` — canonical
  evidence keeps the 4.1.2 cap of 1, 2× evidence allows 2× on a DPR-1 display, manual zoom is
  unchanged. `STUDIO_EVIDENCE=canonical` restores the standard capture.
- **Visual counterfactual at the verify beat.** Original evidence / experimental result / side by
  side / interactive divider (only for pixel-aligned pairs), keyboard-operable slider, mode buttons
  and reduced-motion support. The after image is always marked as an isolated experiment that was
  not applied; grouped causes state their representative scope; `not-achieved` and non-aligned
  experiments are shown honestly. Manual inspection shows the same record when available; old
  recordings keep the numeric proof.
- **Studio fixtures** `Failed experiment` (a logical `block-size` pins the value, so the experiment
  cannot reach the expectation) and `Geometry growth` (a correction that outgrows the capture clip).
- **Verification package** under `evidence/phase4.1.5/`: runtime matrix (`scripts/verify-phase415-runtime.mjs`,
  71/71 checks at 1366×768, 1536×960, 1600×1000 and 1920×1080), benchmark
  (`scripts/benchmark-phase415.mjs`), negative controls (`scripts/negative-phase415.mjs`), capture
  (`scripts/capture-phase415.mjs`, 65 beats + a 10.2 MB continuous recording + copied run
  artifacts) and the independent ffmpeg/Pillow validator (`scripts/phase415-evidence.py`).
- **Tests**: `tests/hires-415.test.mjs` (8), `tests/counterfactual-415.test.mjs` (7),
  `tests/phase415-camera.test.mjs` (7), `tests/phase415-verify.test.mjs` (7); negative fixtures and
  configs under `fixtures/`, `catalog/`, `config/`.
- **Docs**: `docs/high-fidelity-evidence-4.1.5.md` (decisions + implementation record),
  `docs/evidence-supplemental-4.1.5.md` (format and verification), chapter 15 of
  `docs/studio.md`, section 9 of `PRODUCT_BIBLE.md`.

### Changed

- `tests/hf02-taskD.test.mjs` D4/D6 now assert the derived magnification cap
  (`min(4, sourceDensity / displayDpr)`): the workshop run's 2× evidence allows 2× on a DPR-1
  display, and the same page drops back to the 1× cap when the supplemental evidence is absent.
- The Studio fixture list has 10 entries (the two new negative examples); "Failed experiment" is
  selected by its own label, and fixture notes avoid the word "Correct".

### Fixed

- `run.analysis.durationMs` in schema-4 reports held an epoch timestamp instead of a duration
  (pre-existing since 4.1.4). It is now measured from the first root-cause attribution through
  report assembly.
- `src/config.ts` contained a non-UTF-8 byte and is now valid UTF-8.

## [4.1.4] — 2026-12-16

### Changed

- **Continuous inspection.** A recorded run is now presented as one sequence — one finding, one
  component, one recorded cause, or the whole run — and the director walks the recorded subjects in
  viewport order without a manual selection per finding. Progress is stated as
  "subject n of m · beat i of k"; the denominator is the selected sequence, never the whole
  recording.
- **Property-family presentation.** `studio/public/lib/presentation.js` maps the engine's six
  property groups onto five renderer families: radius as corner arcs, geometry as measured bars,
  box as bands on the recorded element box, colour as swatches, and border/typography as text with a
  stated reason. Compare states draw measured and expected at one shared scale; no geometry is
  invented where the recording has none.
- **Status-aware inspector.** A pass has nothing to diagnose; a failure with a cause shows the
  recorded declaration (and the counterfactual only when one was recorded); a failure without a
  cause says so; unsupported, skipped and ambiguous checks claim no outcome and run no
  counterfactual. Only a real comparison failure is coloured as one.
- **Live, recorded, replay and guided are labelled separately.** `#mode-badge` distinguishes a run
  in progress (`LIVE`), a finished run (`RECORDED`), chronological playback (`REPLAY`) and a guided
  sequence (`GUIDED`, "nothing is being re-measured"); chronological replay never silently becomes a
  guided explanation.
- **Value-bearing beat captions removed.** The old guided-beat builder in
  `studio/public/lib/inspection.js` carried recorded values as caption strings; it was removed.
  Beats now carry titles and prose only, `presentation.js` decides disclosure, and `inspection.js`
  keeps only the chronological step and chapter directors.

### Added

- `tests/phase414-presentation.test.mjs` (24), `tests/phase414-sequence.test.mjs` (14) and
  `tests/phase414-journey.test.mjs` (7) cover the presentation contract, the sequence model and the
  running Studio; `scripts/verify-phase414-runtime.mjs`, `scripts/capture-phase414.mjs` and
  `scripts/phase414-evidence.py` produce the runtime matrix and the ffmpeg/Pillow-validated evidence
  package under `evidence/phase4.1.4/`.

## [Unreleased]

### Changed

- **Contextual inspector (HF02).** The guided journey now owns one panel surface at a time:
  measurement and its Inspection Lens, comparison and its Lens, the recorded CSS cause, the
  recorded counterfactual, and the completed summary. The floating readout, the floating
  inspection history and the Lens leader line were removed; the stage carries the evidence and
  one anchored label. The measurement is stated exactly once and the rule is not revealed before
  the comparison beat.
- **Layout-aware composition.** The panel is a *reserved* region: `chromeInsets()` subtracts it
  from the camera's safe box before framing, so the inspected element is always framed in the
  band the panel leaves free and the Lens can never cover it. This is what closes
  `4.1.3: nothing collides, with both panels open`, verified at 1366x768, 1536x960, 1600x1000
  and 1920x1080.
- **Lens illustration.** Square 120x120 frame inset by 10 px (the old one clipped its stroke and
  framed a 42 px arc in a 132 px box), one scale per beat chosen so the largest curve fills the
  frame, both curves keeping their true ratio, and a caption that says it is derived geometry,
  not a screenshot.
- **Honest magnification.** Guided beats never upscale a DPR-1 capture - `guidedMaxScale()` is
  resolved by every re-frame path (beat, camera snapshot, panel toggle, window resize). An
  explicit user zoom is still unbounded.
- **Disclosure order.** The expected curve, the expected-size ghost and the expected colour are
  withheld until the comparison beat; `observe` and `acquire` are genuinely overlay-free
  (`state.showOverlay` was written and never read); the measurement is neutral at measure and
  only turns failure-red once the rule has been compared against it.
- **Reading state vs. session end.** `pause()` now freezes the beat instead of tearing it down.
  Changing the inspection subject ends the journey and clears its beats, so the banner and the
  step rail never describe a finding that is no longer selected.
- **Accessibility.** A moved-off-screen rail or inspector is `inert` and `aria-hidden`, so the
  cause and the counterfactual are no longer in the tab order or the accessibility tree before
  their beats; the panel toggle keeps `aria-pressed` honest.

### Fixed

- Optional presentation surfaces (Lens, banner, contextual region) clear a failed host with
  `replaceChildren()` and recover on the next render: a single failure no longer blanks the panel
  for the rest of the session.
- `styles.css` contained literal `\n` escapes that made the CSS parser drop five rules
  (`.insp-more > summary`, `.insp-more__body`, `.insp-meta` and friends); repaired and locked by
  a test.

### Added

- `tests/hf02-taskD.test.mjs` (6) - reserved region at four window sizes, one surface per beat,
  one primary readout, the magnification cap, a Lens-less finding still getting its readout, and
  the cap surviving a panel toggle and a resize.
- `tests/hf02-taskE.test.mjs` (6) - Lens geometry and honesty, overlay hygiene, disclosure order,
  the closed panel's accessibility, optional-surface recovery, and stylesheet integrity.
- `scripts/verify-hf02-runtime.mjs` - 15 interaction checks against the running Studio.
- `scripts/capture-hf02.mjs`, `scripts/hf02-evidence.py` - the HF02 evidence package.
- `docs/hf02-contextual-inspector.md` - the composition contract and the test-adaptation record.
- `evidence/phase4.1.3-hf02/` - seven beat captures, the both-panels acceptance frame, a contact
  sheet, the journey recording, four reference sizes, and the runtime/artifact validation JSON.

## [0.6.0] — 2026-12-15

### Changed

- **Stage-first Studio.** The inspected page now occupies 82 % of the workspace (was 59 %).
  The seven stacked panels became two rail tabs (Run; Inspect with components, findings and
  chapters), and the diagnosis panel floats over the stage instead of shrinking it.
- **Inspection camera** (`studio/public/lib/camera.js`): fit, focus, zoom (0.5—6— the fitted
  page), pan, reset, per viewport, with interruptible 520 ms exponential motion and instant
  resolution under `prefers-reduced-motion`. Overlays are projected through the camera and
  verified to 1 px at every zoom.
- **Inspection director** (`studio/public/lib/inspection.js`): the event log is presented as
  steps — observe ? focus ? measure ? compare ? diagnose ? verify — with chapters, transport,
  speed and replay. Execution progress (viewports) and playback position (events) are
  reported separately.
- **Staged diagnosis.** Measure ? rule ? cross-viewport verdict ? cause ? proof ? evidence,
  with competing declarations and affected findings behind disclosure.
- **Truthful counterfactual proof.** The proof names the representative element that was
  actually re-measured and states when one test stands for N findings.
- Property overlays gained an explicit *expected* geometry ghost, distinct from the measured
  element, and labels that stay readable at any zoom.

### Added

- `tests/studio-4.1.test.mjs`: six experience tests for stage dominance, overlay anchoring
  under zoom, camera interruption, deterministic seeking, evidence fidelity and reduced motion.
- `docs/ux-baseline-4.1.md`, `docs/inspection-presentation.md`,
  `docs/interaction-motion-4.1.md`, `docs/phase4.1-plan.md`, `docs/decisions-4.1.md`.
- `evidence/phase4.1/`: baseline and improved screenshots, four screen recordings.

### Compatibility

- Unchanged engine, report formats, golden regression and recordings. All Phase 1—4 DOM
  contracts preserved (`38.00 px` comparison formatting, consistency verdicts, replay
  labelling, offline replay, `.anno-*` overlay families).
## [0.5.0] — 2026-12-11

### Added

- **CSS root-cause attribution** (`src/root-cause.ts`) through the Chromium DevTools Protocol:
  matched styles with per-declaration source ranges, specificity, `@layer` chains and `@media`
  conditions; shorthand expansion; `var()` resolution; inheritance walking. Claims are verified
  by value equality with the computed value, never by cascade order alone.
- **Counterfactual verification**: the winning declaration is replaced with the confirmed
  expectation in an isolated browser context and the property re-measured. The audited pages and
  their evidence are never touched.
- **Cause model and grouping** (report schema v4): deterministic cause ids derived from the
  declaration position and value, `affected` findings across elements and viewports, competing
  declarations, and a counterfactual record. Findings are grouped, never merged.
- **Attribution classes**: verified, partial, ambiguous, unsupported (layout-derived),
  unattributed — each with an explanation.
- **Contextual component recognition**: catalogue components declare `identify` rules using
  attributes, classes or selectors. Attributes win; conflicting sources make the element
  `ambiguous` rather than silently resolving it.
- **Root-cause panel** in the Studio: the explanation first, then the declaration with
  `file:line:column`, layer/media/specificity/variable badges, the counterfactual result,
  competing declarations and the affected findings (each navigable).
- **Chapter playback**: the raw event stream is grouped as Run → Viewport → Component → Element
  → Finding → Cause, with counts, click-to-seek and chapter stepping — so a 1 500-event
  recording is navigable without watching every event. Raw events are still preserved.
- `cause.attributed` and `cause.counterfactual` events.

### Changed

- The workshop now uses cascade layers, a radius token, an embedded stylesheet, an inline style
  and a shared-cause declaration; it produces 28 findings across 7 verified causes.
- The Studio runs schema-4 configurations for catalogue fixtures.

### Compatibility

- v1, v2 and v3 configurations still produce their original report versions; the golden
  regression still yields `f_167ef3ea78d9` and `395473b2…`; existing recordings still replay.

## [0.4.0] — 2026-12-11

### Added

- **Registry-driven inspection engine.** 22 measurable properties (geometry, box, border,
  radius, typography, colour) defined once with their semantics, source (rendered vs
  computed), unit, comparison method and limitations; 9 component types (Input, Button,
  Select, Textarea, Checkbox, Radio, Link, Card, Prose). Adding a *rule* is configuration.
- **Versioned rule catalog** (`catalog/*.json`): confirmed-only, component selectors,
  variant and size scoping, viewport-scoped rules, exclusions, and an optional hash pin.
  A draft catalog is a configuration error and a hash mismatch refuses to run.
- **Config schema v3** pointing at a catalog, and **report schema v3** with components,
  properties, per-property coverage and an explicit coverage statement.
- **Distinct result statuses**: pass, fail, skipped, unsupported, ambiguous, excluded —
  plus execution errors. An element with an ambiguous identity is never reported as a
  confirmed defect.
- **Coverage model** listing which components and properties were inspected, excluded or
  unsupported, and which supported properties have no confirmed rule and were therefore
  **not inspected**.
- **Inspection workshop**: a production-like responsive page with nine component types, two
  intentional defects that are consistent across viewports, one desktop-only defect, one
  unsupported property, one excluded control, two ambiguous radios, and valid variations
  that must not be reported. Verified by an independent probe (`npm run probe:workshop`).
- **Property-specific visualisations** in the Studio: dimension brackets, box-model regions,
  border edge highlighting, corner radius arcs, typography line guides and colour swatch
  comparisons — the same generic box is no longer used for every property.
- Component list with per-component status, property table with rule scope badges
  (base / variant / size / viewport), and cross-viewport comparison of the selected property.

### Changed

- The Studio's inspector now leads with the selected property and lists every applicable
  rule for the element; coverage text is taken from the engine's report, not recomputed.
- Timeline ticks are appended incrementally and playback pace adapts to the recording
  length, so a 1 500-event run stays responsive and finished in reasonable time.

### Fixed

- `[hidden]` now overrides layout rules, so the empty-state overlay no longer intercepts
  pointer events over the stage.
- Evidence and snapshot paths are viewport-scoped in schema 3 and verified as such.

### Compatibility

- v1 and v2 configurations, reports, exit codes, finding identity and evidence hashes are
  unchanged; the golden regression still yields `f_167ef3ea78d9` and `395473b2…`.

## [0.3.0] — 2026-12-11

### Added

- **Responsive inspection.** One audit now runs across up to six configurable viewports;
  each viewport gets its own browser context, snapshot, checks, findings and evidence
  directory. Mobile, tablet and desktop ship as presets and their sizes are editable in
  the Studio.
- **Config schema v2** with a `viewports` list and optional viewport-scoped rules. Schema v1
  is migrated on parse and still produces a byte-identical v1 report.
- **Report schema v2** (`schemas/report-v2.schema.json`) with per-viewport results, a
  `complete` flag and an error count. `verifyRun` now also checks referential integrity:
  every check, finding, snapshot and evidence file must belong to its viewport and run.
- **Cross-viewport element identity** (`src/identity.ts`): attribute-first keys, ambiguity
  reported, structural paths marked unstable, absence reported rather than guessed.
- **Comparison experience**: a Focus/Compare switch, a per-viewport progress strip, an
  inspector table showing the same element at every width with a consistency verdict, and
  finding-to-evidence navigation.
- **Coordinated viewport transitions**: the device frame resizes and real captured frames
  cross-fade; imagery is never interpolated.
- A controlled responsive fixture (`responsive-checkout.html`) with two genuine defects,
  each in exactly one viewport, plus an independent probe (`npm run probe:responsive`).
- A failure-injection fixture and tests proving one failing viewport preserves the others.

### Changed

- The audit engine plans over viewports instead of a single hard-coded one; the browser is
  launched once per run and a fresh context is opened per viewport.
- Element identity and viewport ids are carried through events, the report and artifact
  paths.
- The Studio layout gives the inspected page more room and drops the six-segment stage strip
  in favour of per-viewport progress.

### Compatibility

- v1 configurations, v1 reports, exit codes, finding identity and evidence hashes are
  unchanged; the golden regression proves the reference fixture still yields
  `f_167ef3ea78d9` and `395473b2…`.

## [0.2.0] — 2026-12-11

### Added

- Living Inspection Studio (`npm run studio`): a local-first visual inspection
  workspace that drives the real audit engine, streams its events, and renders
  the audited page, element, measurement and evidence in one connected surface.
- Versioned, typed event contract (`schemaVersion: "1"`) emitted from inside real
  engine operations, with separate `*.started` / completion pairs, gap-free
  sequence numbers and stable event identities.
- Run-scoped artifact manifest with SHA-256 hashes and a `lastSeq` / `eventCount`
  record, so missing, invalid or inconsistent artifacts are detectable.
- `--record`, `--run-id` and `--capture-page` CLI flags. Default CLI behaviour is
  unchanged when none of them are passed.
- Recorded-session replay: a completed run can be replayed offline from
  `events.jsonl` with equivalent values and evidence.
- Guided playback with explicit `REPLAY` labelling, speed control, scrubbing and
  step navigation. Execution speed is never delayed to match presentation.
- Golden regression test locking the finding identity, evidence hash, normalised
  report and measurement values under the reference environment.
- CI workflow (build + test on Node 24 and 26, golden regression on the reference
  toolchain) and `CHANGELOG.md`, `PRODUCT_BIBLE.md`, `docs/studio.md`.

### Changed

- `engines.node` now expresses a supported LTS range (`>=24.0.0 <27.0.0`) instead
  of a single patch version. Pixel-level determinism stays pinned to Playwright
  1.56.1 / Chromium 141.0.7390.37 and is asserted by tests rather than by an
  exact Node patch assertion.
- `src/browser.ts` exposes element matching and per-element measurement as
  separate operations so the audit loop can emit real events in execution order.
  Measurement values are unchanged.

### Compatibility

- Report schema v1, exit codes 0/1/2, finding identity and evidence hashes are
  unchanged. The golden test proves this on the reference fixture.

## [0.1.0] — 2026-12-11

### Added

- Evidence-based project assessment (`PROJECT_REALITY_AUDIT.md`) and Phase 0
  foundation assessment (`FOUNDATION_ASSESSMENT.md`).

### Notes

- Existing Milestone 1 audit engine (single page, single viewport, single
  component, single property) preserved unchanged.
