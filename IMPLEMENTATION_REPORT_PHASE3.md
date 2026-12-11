# Phase 3 — Universal Visual Inspection Engine · Implementation Report

**Date:** 2026-12-11
**Scope delivered:** a registry-driven engine inspecting 9 component types across 22
measurable properties against a confirmed rule catalog, at three viewports, on a realistic
workshop page — with property-specific visualisations, an honest coverage model, and full
backward compatibility.
**Not started:** crawling, CSS root cause, fixes, auth, cloud.

---

## 1. What changed in the engine

| Area | Delivery |
| --- | --- |
| **Property registry** | `src/properties.ts` defines all 22 properties once: semantics, `rendered` vs `computed` source, unit, comparison rule, and an explicit *limitation* for each. |
| **Rule catalog** | `src/catalog.ts` + `catalog/workshop.json`: confirmed-only, component selectors, `data-variant` / `data-size` scoping, viewport scoping, exclusions, optional SHA-256 pin. |
| **Resolution** | Filter by viewport → variant → size, then the most specific rule wins **per property**, so a large button is judged by its own height rule and never also by the regular one. |
| **Config / report v3** | `schemaVersion: "3"` config pointing at a catalog; report v3 with components, properties, per-check `ruleId`/`source`/`componentId`, and a `coverage` block. v1 and v2 paths are untouched. |
| **Status model** | `pass`, `fail`, `skipped`, `unsupported`, `ambiguous` on checks; excluded elements recorded separately; execution errors per viewport. |
| **Coverage** | The engine writes a human statement and a per-component matrix including `unruled` properties — the explicit list of what was **not** inspected. |
| **Isolation** | One evidence capture per failing element, shared by its failing properties; an evidence failure leaves the finding in place with `reason: evidence-unavailable`; a failing viewport keeps the others. |

### Adding a rule is configuration, not code

`tests/workshop.test.mjs` proves it: a copied catalog gains one `link.font-weight` rule and
the engine judges it everywhere, with no source change.

---

## 2. The workshop and its independent verification

`fixtures/workshop.html` is a production-like responsive page: header and nav, hero copy,
three cards, a checkout form (input, select, textarea, checkbox, radio group, two buttons), a
footer link — 9 component types, nested containers, typography and spacing.

It deliberately contains:

| Intent | Where | Expected engine result |
| --- | --- | --- |
| Consistent defect | `#basic-cta` height 36 px | fail at mobile, tablet, desktop |
| Consistent defect | `#card-team` padding-left 16 px | fail at mobile, tablet, desktop |
| Consistent defect | `#footer-link` colour `#7c3aed` | fail at mobile, tablet, desktop |
| **Viewport-specific defect** | `#email` radius 6 px at ≥1024 px only | fail at **desktop only** |
| Unmeasurable | `#hero-note` line-height `normal` | `unsupported` at all viewports |
| Ambiguous identity | two radios sharing `name="plan"`, one 16 px | `ambiguous`, **never a finding** |
| Excluded | `#locked` with `aria-disabled` | excluded by the catalog, not a check |
| **Valid variation** | `#team-cta` `data-size="lg"` height 48 px | pass — size rule replaces the base rule |
| **Valid viewport variation** | primary buttons 44 px on mobile only | pass — viewport-scoped rule |

`npm run probe:workshop` measures the page with its own Playwright code path (it does not
import the engine, catalog or registry) and asserts those values. `tests/workshop.test.mjs`
asserts the engine's report against the same design intent, written independently:

```
expected findings (10):
  mobile  : basic-cta height, card-team padding-left, footer-link colour
  tablet  : basic-cta height, card-team padding-left, footer-link colour
  desktop : basic-cta height, card-team padding-left, email radius, footer-link colour
```

Engine result: `{viewports: 3, components: 9, checked: 360, passed: 341, failed: 10,
unsupported: 3, ambiguous: 6, excluded: 3, errors: 0}` — exactly those ten findings and no
others. The two ambiguous radios produce **no** findings, and both valid variations pass.

---

## 3. Studio evolution

- **Components panel** — every component with element count and failure bar; clicking filters
  the findings.
- **Property table** — every applicable property for the selected element with expected,
  measured and status, plus a scope badge when the rule is variant-, size- or
  viewport-scoped.
- **Rule panel** — the exact rule that judged the selected property, including its viewport
  restriction, so "why is this 44 here and 40 there" is answerable in place.
- **Cross-viewport comparison** — the selected property at every width with a consistency
  verdict ("viewport-specific" vs "consistent defect"), restored and generalised.
- **Coverage** — the engine's own statement, displayed verbatim.
- **Property-specific visualisations** — no generic box explains a property:

| Family | Visual |
| --- | --- |
| width / height | dimension bracket with caps and value |
| padding / margin | tinted box-model region on the affected side |
| border width | thick edge bar |
| border radius | corner arc sized to the measured radius |
| typography | line guides across the text box |
| colour | measured-vs-expected swatch pair |

Measured on the real page: selecting `height` yields a bracket, `padding-left` yields a
region and **zero** brackets, `border-top-left-radius` yields an arc, `color` yields a swatch.

### Two experience defects found and fixed during this phase

1. **The empty-state overlay swallowed stage clicks.** `[hidden]` lost to `display: grid`, so
   invisible overlays intercepted pointer events. Fixed with a global
   `[hidden] { display: none !important; }`.
2. **A 1 500-event run was unusable.** The timeline rebuilt every tick on every event and
   playback assumed an 18-event recording. Ticks are now appended incrementally and playback
   pace adapts to recording length, so long runs stay responsive and finish.

---

## 4. Verification

`npm test` → **55 tests, 55 passing** (~110 s).

| Area | Files |
| --- | --- |
| Original engine and M1 regression | `cli`, `measurement`, `selector`, `evidence`, `report`, `golden` |
| Config migration v1→v3 | `config` |
| Properties | `properties` (semantics, sources, units, limitations, colour comparison, rounding) |
| Catalog | `catalog` (confirmation, validation, specificity, scoping) |
| Responsive | `responsive` (independent probe agreement, partial failure, scoped rules) |
| Workshop | `workshop` (expected findings, valid variations, ambiguity, unsupported, exclusions, coverage, hash pinning, "a rule is configuration") |
| Integrity | `manifest`, `replay`, `report-v2`, `environment` |
| Studio | `studio` (multi-viewport, offline replay, single-viewport, reference identity, components and property visuals) |

**Backward compatibility:** the golden regression still produces `f_167ef3ea78d9` and
`395473b2…` for the v1 configuration; v2 reports and events are unchanged; a v1 or v2
recording still replays in the Studio.

---

## 5. Evidence

`evidence/phase3/` (13 screenshots + a 9.2 MB recording):

| File | Shows |
| --- | --- |
| `01-idle.png` | the instrument before a run, workshop fixture selected |
| `02-finding-height.png` | a failing button height with its dimension bracket |
| `03-padding-region.png` | a card's padding visualised as a box-model region |
| `04-colour-swatch.png` | a link colour as measured-vs-expected swatches |
| `05-radius-corner.png` | an input's radius as a corner arc |
| `06-typography-unsupported.png` | `line-height: normal` reported as unsupported with line guides |
| `07-components-coverage.png` | nine components and the engine's coverage statement |
| `08-inspector-rules.png` | property table, rule scope and cross-viewport comparison |
| `09-compare.png` | all three viewports side by side |
| `10-replay.png` | labelled playback |
| `11-details.png` | artifact hashes and verification problems |
| `12-compact.png` | the instrument at 1180×900 |
| `13-reduced-motion.png` | the same session with reduced motion |
| `studio-workshop-demo.webm` | end-to-end recording of the session |

**Visual acceptance is pending.** The vision-model quota on this machine remains exhausted
(resets 2026-12-15), so no model looked at these captures. Correctness was verified
programmatically — DOM assertions in the Studio tests, state assertions in the capture script
(it fails if a visualisation is missing), and pixel sampling. A human must still judge the
visual result.

---

## 6. Remaining limitations

1. **One page** per run; no crawling or multi-page grouping.
2. **22 properties, 9 components** — the registry is broad but not exhaustive (no flex/grid
   geometry, no shadows, no states such as hover/focus).
3. **No root cause.** The engine reports which rule failed and by how much; it does not say
   which declaration produced the value.
4. **Variants must be declared** by the page via `data-variant` / `data-size`; a design system
   that expresses variants only through classes cannot be scoped without markup changes.
5. **Colour comparison is exact RGB** with channel-distance tolerance; no perceptual ΔE and
   no contrast ratio yet.
6. **Backgrounds are not composited** — a transparent background is `unsupported` rather than
   resolved through ancestors.
7. **Coverage counts rules, not pages.** A green run still says nothing about the rest of the
   site, and the report says so.
8. **Playback of very large runs is fast, not comfortable** — at ~1 500 events the pace is
   functional rather than contemplative.

---

## 7. Recommendations for the next phase

1. **Human visual review of the Phase 3 captures** before any further UI work — the pending
   acceptance is the largest open question.
2. **Add root-cause attribution** next: the rule/geometry layer is now trustworthy enough to
   hang "which CSS declaration set this value" on, and the M4 brief remains a good spec.
3. **Extend the registry narrowly**: `box-shadow`, `outline`, and state-scoped rules
   (hover/focus) would add value faster than multi-page crawling.
4. **Perceptual colour and contrast** are a small, well-understood addition with high value
   for design-system owners.
5. **Keep the golden gate first.** It caught a modelling bug in Phase 1, and the v1 path is
   now three layers deep — it is the only thing proving the migrations stayed honest.

---

## 8. Commits in this phase

```
chore: version 0.4.0 and the workshop probe command
feat(engine): property registry, rule catalog and report v3
feat(studio): components, properties and property-specific visualisations
test: properties, catalog, workshop and the Phase 3 studio experience
docs: product bible 1.2, architecture and phase 3 report
evidence: phase 3 screenshots and workshop session recording
```

No history rewritten; no force push; no licence added.
