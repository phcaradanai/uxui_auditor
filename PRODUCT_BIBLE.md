# PRODUCT BIBLE — Living Inspection Studio

**Status:** living document. Maintained by every agent that changes this product.
**Version:** 1.3 (Phase 4 — root-cause intelligence) · 2026-12-11
**Evidence base:** `PROJECT_REALITY_AUDIT.md`, `FOUNDATION_ASSESSMENT.md`, and the three
phase reports.

If this document and the code disagree, the code is wrong or this document is stale —
one of them must be fixed in the same change. Do not add a feature that contradicts it.

---

## 1. Vision

A **local-first Visual UX/UI Inspection Studio** for design-system owners and the engineers
who serve them.

A person points the Studio at an interface, chooses the widths that matter, and watches a
real browser inspection happen at each of them — component by component, property by
property. They see the same element across widths, understand which defects are consistent
and which are viewport-specific, see exactly which rule judged each property, and can follow
the whole session again later. Later phases extend the same instrument to explain defects
(root cause) and correct them.

**It is not** a CSS checker with a dashboard bolted on, a report generator, an AI reviewer,
or a demo shell.

### Who it is for

1. A design-system / product owner who must judge whether their real interface holds up at
   mobile, tablet and desktop — and who does not read JSON.
2. An engineer who needs exact evidence for a defect: component, property, rule, value,
   viewport, selector and screenshot.
3. A future agent working on this repository, who needs one authoritative statement of
   intent instead of inferring it from milestone briefs.

---

## 2. Experience principles

1. **The inspected interface is the primary surface.** The page, the element, the property
   and the evidence are one connected scene.
2. **The instrument tells the truth about time.** What has happened is a recorded event;
   what is happening is the operation that started and has not completed; what comes next is
   the declared plan.
3. **Live and recorded are never confused.**
4. **Speed is honest, not theatrical.** The engine is never delayed; playback pace adapts to
   the recording, it is never faked.
5. **Identity before judgement.** An element we cannot identify reliably is never reported
   as a defect, and a property we cannot measure is never reported as a pass.
6. **Every property gets its own explanation.** Padding is a region, a border is an edge, a
   radius is a corner, typography is a guide, colour is a swatch. One generic box for every
   property is a failure to communicate.
7. **Coverage is stated, never implied.** A green run means "everything we were told to
   check passed" — never "the site is fine".
8. **Progressive disclosure.** The headline is what failed and by how much; rules, hashes,
   geometry and payloads are one deliberate action away.
9. **Motion communicates**, and reduced motion is a first-class mode.

---

## 3. Architecture (authoritative constraints)

```
L6  Studio client          projection of events + evidence (never computes results)
L5  Local server           read-only over run artifacts; SSE event stream
L4  Event log (canonical)  append-only JSONL, gap-free seq, run-scoped manifest
L3  Analysis               CSS root cause (CDP), cause grouping — IMPLEMENTED
L2  Inspection engine      plan → classify → measure properties → compare against catalog
L1  Evidence               selector identity, element identity, capture, hashing
L0  Reference toolchain    Playwright 1.56.1 / Chromium 141.0.7390.37
```

### Registries and contracts

- **Property registry** (`src/properties.ts`): the single definition of every measurable
  property — semantics, source (`rendered` | `computed`), unit, comparison, limitations.
  Adding a property is the only change that requires code.
- **Rule catalog** (`src/catalog.ts`, `catalog/*.json`): the only place that may declare
  what is correct. Versioned, `status: "confirmed"`, signed by a person, optional hash pin.
  Variants (`data-variant`), sizes (`data-size`) and viewport scopes are supported; a scoped
  rule replaces the general rule for the same property.
- **Config versions:** v1 (frozen single rule) → v2 (viewports) → v3 (catalog). The output
  version follows the config version, so a v1 config still produces a byte-identical v1
  report.
- **Report versions:** v1, v2, v3 — each with its own JSON Schema.

### Invariants (breaking one is a release blocker)

| # | Invariant | Enforced by |
| --- | --- | --- |
| I1 | The engine is the only authority for measurements and findings. | UI renders from events/report only; traceability tests |
| I2 | Inspection is read-only. No DOM/CSS mutation during a run. | engine code + evidence geometry re-check |
| I3 | Determinism under the reference toolchain. | `tests/golden.test.mjs` |
| I4 | Finding identity and evidence hash are stable for the reference fixture. | golden + studio tests |
| I5 | A recorded run replays offline with equivalent values and evidence. | replay test + Studio offline test |
| I6 | The CLI contract survives: exit codes 0/1/2, v1 and v2 reports unchanged. | CLI + report tests |
| I7 | A slow or disconnected UI cannot affect an audit. | engine is a child process; server drops slow clients |
| I8 | Progress is derived from completed work, or shown as honestly indeterminate. | UI progress |
| I9 | Missing, invalid or inconsistent artifacts are surfaced. | manifest verification incl. referential integrity |
| I10 | Every measurement, finding and evidence file belongs to exactly one viewport of one run. | report schemas + `verifyRun` |
| I11 | Cross-viewport correspondence is only claimed for stable element keys; ambiguity and absence are reported. | `src/identity.ts` + tests |
| I12 | **Only a confirmed catalog can produce a finding.** No rule, no judgement — an unruled property is "not inspected", never "pass". | `src/catalog.ts` + coverage |
| I13 | **An ambiguous identity is never a confirmed defect**, and an unmeasurable property is `unsupported`, never a pass. | engine status model + tests |
| I14 | **A cause is claimed only when evidence establishes it.** Cascade order is not proof: the declaration's resolved value must equal the computed value, or the result is `unattributed`. A rendered dimension with no declaration is `unsupported`, never attributed to a look-alike. | `src/root-cause.ts` + negative tests |
| I15 | **Counterfactuals never touch the audited page.** Verification runs in an isolated context; the original snapshots and evidence are immutable. | counterfactual implementation + tests |
| I16 | **Findings are grouped, never merged.** A shared cause links findings; each keeps its identity, evidence and viewport. | report v4 + grouping tests |

### Reference environment

- **Node:** `>=24.0.0 <27.0.0`; `.nvmrc` records the reference `24.22.3`.
- **Pixels:** pinned by Playwright 1.56.1 / Chromium 141.0.7390.37; frozen hashes are
  asserted on the reference platform (Windows) and structural equality elsewhere.

---

## 4. Quality standards

- A claim without evidence is not a claim: findings carry component, property, rule,
  expected, actual, delta, viewport, element key, geometry and (normally) a screenshot hash.
- Uncertainty is reported, never guessed: `skipped`, `unsupported`, `ambiguous`, `excluded`,
  and incomplete runs are first-class outcomes.
- Tests are the contract. Every invariant above has an executable check, and the workshop
  fixture is verified by an independent probe that does not import the engine.
- No placeholder navigation, no decorative "scanning" animations, no fabricated previews,
  no interpolated imagery presented as evidence.
- Accessibility baseline: landmarks, keyboard-operable controls, visible focus, contrast
  ≥ 4.5:1 for body text, reduced-motion path.

---

## 5. Decisions (append-only)

| # | Decision | Rationale | Date |
| --- | --- | --- | --- |
| D-01 | Rebuild forward from the M1 engine; do not chase the lost M2–M9 code. | Recovery exhausted locally. | 2026-12-11 |
| D-02 | The event log is the canonical record; the UI is a projection. | Prevents fabricated progress. | 2026-12-11 |
| D-03 | Engine runs as a child process of the Studio server. | Structural isolation from slow clients. | 2026-12-11 |
| D-04 | Node supported as an LTS range; browser pinned exactly. | Contributors can build; pixels stay reproducible. | 2026-12-11 |
| D-05 | Report version follows config version. | v1 configs keep a byte-identical v1 report. | 2026-12-11 |
| D-06 | Phase scopes are additive and verified before expanding. | Prove each layer end to end. | 2026-12-11 |
| D-07 | No navigation or control that implies an unimplemented capability. | A truthful instrument never lies. | 2026-12-11 |
| D-08 | No software licence chosen. | Owner approval required. | 2026-12-11 |
| D-09 | Viewports are configuration, not code. | The engine must not hard-code "mobile". | 2026-12-11 |
| D-10 | Element identity is attribute-first; structural paths are marked unstable. | Cross-viewport claims need author-controlled anchors. | 2026-12-11 |
| D-11 | Duplicate element keys are marked ambiguous and never merged. | Two identical ids are not proof of one element. | 2026-12-11 |
| D-12 | A failing viewport is isolated; the run keeps other results and is marked incomplete. | Partial truth beats a discarded run. | 2026-12-11 |
| D-13 | Artifacts are viewport-scoped. | A file that cannot be attributed to a viewport is not evidence. | 2026-12-11 |
| D-14 | Transitions only cross-fade real captured frames. | A transition must never be mistaken for a measurement. | 2026-12-11 |
| D-15 | Properties are a registry with documented semantics, source and limitations. | One place to define, one place to change. | 2026-12-11 |
| D-16 | Only a confirmed catalog may judge. A draft catalog is a configuration error. | The instrument must never invent a standard. | 2026-12-11 |
| D-17 | Variants and sizes are declared by the page (`data-variant`, `data-size`) and scoped in the catalog; a scoped rule replaces the general rule for that property. | Explicit beats inferred, and large/primary variants need their own truth. | 2026-12-11 |
| D-18 | Ambiguous identity downgrades a failing comparison to `ambiguous`; unmeasurable values become `unsupported`. | Never dress uncertainty as a defect or a pass. | 2026-12-11 |
| D-19 | Coverage is computed by the engine and states what was **not** inspected. | A green run must not imply a green site. | 2026-12-11 |
| D-20 | Attribution uses CDP matched styles and is verified by value equality, not by cascade order. | The browser knows the cascade; we only claim what the value proves. | 2026-12-11 |
| D-21 | Counterfactuals run in isolated contexts and are bounded per run. | Proof without contaminating the evidence it proves. | 2026-12-11 |
| D-22 | Cause identity is derived from the declaration position and value, so it is stable across runs and shared across affected findings. | Grouping must be reproducible. | 2026-12-11 |
| D-23 | Component variants may be inferred from classes or selectors when the attribute is absent; conflicting sources make the element ambiguous. | Adopt the instrument without changing the inspected application, without guessing when sources disagree. | 2026-12-11 |

---

## 6. Non-goals (Phase 3)

- Multi-page crawling, authentication, cloud, sharing.
- Automated correction: the engine explains causes and never writes source files.
- Automated fixes or writes to source files.
- Severity levels, baselines, consistency/warning mode.
- Any LLM/AI analysis inside the product.
- Component catalogs beyond the confirmed workshop system, and properties beyond the
  registry's current set.

**Out of scope permanently unless the owner decides otherwise:** fabricated or simulated
results, decorative scan animations, progress on a timer, interpolated imagery presented as
evidence, and any claim of coverage that the engine cannot support.

---

## 7. Roadmap shape (not commitments)

Phases 1–4 established the instrument: one page, real browser rendering, responsive
viewports, components and properties driven by a confirmed catalog, and evidence-based CSS
root causes with verified counterfactuals. Later phases may
add root-cause attribution, correction, more pages and more rule systems — each only after
the previous one is verified end to end. The historical M2–M9 briefs remain reference
material, not an obligation.

---

## 8. Continuous inspection (Phase 4.1.4)

A recorded run is inspected as one continuous sequence instead of a list of findings chosen one by
one. The reader starts at one finding, one component, one recorded cause or the whole run, and the
Studio walks the recorded subjects — one property of one element in one viewport — in recorded
order, so the same element and property move mobile → tablet → desktop before the sequence moves on.

1. **A subject is a recorded inspection.** A multi-subject sequence presents the recorded findings;
   a single selection presents whatever status that check has, including a pass, an unsupported
   check or an ambiguous identity.
2. **The explanation is chosen by the recorded property group and labelled.** Radius is a corner
   arc, spacing a band on the recorded element box, geometry a bar, colour a swatch; border and
   typography are stated as text because the recording carries no geometry to draw. An illustration
   is a derived drawing, never a screenshot.
3. **Disclosure belongs to the contract.** A beat carries no value; the rule is named and drawn only
   at the comparison beat; a pass has nothing to diagnose; an unsupported or ambiguous check claims
   no outcome and runs no counterfactual.
4. **Progress is stated in the sequence's own units** — subject n of m, beat i of k — never as a
   fabricated percentage; engine execution progress (viewports) stays in the run bar.
5. **Live, recorded, replay and guided look different.** A guided journey explains a finished
   recording and says nothing is being re-measured; chronological replay is playback, not an
   explanation, and never becomes one silently.
6. **The evidence rules still apply.** The engine remains the only authority; the presentation reads
   recorded evidence, and visual claims are checked by DOM geometry and decoded pixels, not by a
   vision model.

## 9. High-fidelity evidence and the visual counterfactual (Phase 4.1.5)

The recording gains sharper inspection detail and a visible before/after record of the isolated
experiment the engine already runs. Both are additions; neither replaces or rewrites the canonical
evidence, and an old recording keeps working without them.

1. **Canonical evidence remains the record; supplemental evidence is an additive sidecar.**
   Supplemental artifacts live under `supplemental/` and are indexed only by `supplemental.json`.
   Report schemas v1–v4, canonical screenshots and the manifest's canonical-hash guarantees are
   unchanged; verification covers the sidecar's identity, hashes and canonical immutability.
2. **High resolution must be the same page state, or it is not interchangeable.** A 2× capture is
   produced from the canonical DPR-1 page with a CDP clip scale, and a page-state probe records
   whether it describes the same state as the canonical snapshot. A state mismatch (for example a
   page whose media queries change at DPR 2) is marked and refused; the client validates it again.
3. **Magnification is derived from recorded detail, never chosen by taste.** The guided cap is
   `clamp(max(1, sourceDensity / displayDpr), 1, 4)`: canonical 1× evidence keeps the 4.1.2 cap of 1,
   2× evidence allows 2× on a DPR-1 display, a DPR-2 display gets sharpness without extra zoom, and
   manual zoom remains unbounded. Switching assets moves no overlay because the layout stays in CSS
   pixels; the canonical bitmap stays on screen until the sharper one has decoded.
4. **The counterfactual is an experiment, not a fix.** Before and after images come from the same
   isolated context in which the declaration is changed in memory and then disposed. The audited
   page and its source files are never modified; the Studio marks the after image as an experimental
   result that was not applied, in the image stamp, caption and note.
5. **Outcomes are never forced.** A cause is `confirmed` only when the value moved to the
   expectation with stable reads and a usable image pair; `not-achieved`, `inconclusive`,
   `numeric-only` and `unavailable` are first-class outcomes with honest wording. When the geometry
   outgrows the capture margin the pair is marked non-aligned and shown as separate images without a
   pixel-aligned divider.
6. **Scope is stated.** Grouped causes share one representative experiment; the record states the
   representative element, the number of affected findings and that the others were not
   independently re-tested. The UI never implies a run-wide verification.
7. **Old recordings stay first-class.** A run without a sidecar shows canonical 1× evidence, the 1×
   guided cap and the numeric counterfactual it always had. Supplemental evidence is opt-in for the
   CLI/config and on by default only in new Studio runs, with `STUDIO_EVIDENCE=canonical` as the
   documented opt-out; the choice follows the benchmark, not preference.
8. **No vision model judges the pictures.** Every visual claim is arithmetic on DOM geometry, PNG
   pixels or decoded video frames, re-checked independently by the ffmpeg/Pillow validator. What
   cannot be established that way is stated as a limitation instead of estimated.
