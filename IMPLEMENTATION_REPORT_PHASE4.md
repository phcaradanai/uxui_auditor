# Phase 4 — Visual Root Cause Intelligence · Implementation Report

**Date:** 2026-12-11
**Scope delivered:** evidence-based CSS root-cause attribution via CDP, a versioned cause
model with grouping, contextual component recognition, an immersive diagnosis surface, and
chapter-based playback for large recordings.
**Not started:** automatic fixes, file writing, crawling, cloud.

---

## 1. What the engine can now answer

For every failing property, the engine answers *why* — with evidence, and without guessing:

| Question | Answer shape |
| --- | --- |
| Which declaration produced the value? | the winning declaration, its resolved value and its position |
| Where does it live? | `file:line:column`, selector, origin, layer, media conditions |
| Does it really control the value? | counterfactual: replace it in an isolated context and re-measure |
| Does it explain other findings? | a deterministic cause id grouping every affected finding |
| What if it cannot be explained? | `unsupported` (layout-derived), `ambiguous` (two declarations), `partial`, or `unattributed` |

**Attribution classes:** `verified` (one declaration, exact source range), `partial` (known
declaration, no source range), `ambiguous` (several declarations produce the same value),
`unsupported` (no declaration can explain a rendered dimension), `unattributed` (declarations
exist but none matches the computed value).

### How it works

1. `DOM.querySelector` resolves the measured element's node id.
2. `CSS.getMatchedStylesForNode` returns inline styles, matched rules with per-declaration
   source ranges, specificity, `@layer` chains and `@media` conditions; inherited styles are
   walked up the parent chain for inheritable properties.
3. Shorthands are expanded (`padding` → `padding-left`, `border-radius` → corners, `font`,
   `border`), and `var()` chains are resolved against the computed custom properties.
4. The claim is verified by **value equality** against the computed value, never by cascade
   order alone. A declaration that merely *looks* like the value is rejected.
5. `CSS.setStyleTexts` in a **fresh, isolated context** replaces the declaration with the
   confirmed expectation and re-measures; the audited pages and their evidence are untouched.

---

## 2. Verified on the workshop

`config/workshop-v4.json` adds `analysis: { rootCause: true, counterfactual: true }` on top of
the confirmed catalog. Current results:

```
viewports 3 · components 9 · checks 384 · passed 338 · failed 28 · unsupported 3
ambiguous 15 · excluded 3 · errors 0
causes 7 · verified 6 · partial 0 · ambiguous 0 · unsupported 0 · unattributed 0
grouped findings 28 · counterfactuals confirmed 7/7
```

| Cause | Kind | Location | Layer / media | Affected | Counterfactual |
| --- | --- | --- | --- | --- | --- |
| Card radius token | declared | `/workshop.css:90:5` | `base`, `var(--radius-card)` | 9 findings, 3 viewports | 10 px → 12 px ✓ |
| Secondary button height | declared | `/workshop.css:159:20` | `components` | 6 findings, 2 elements | 36 px → 40 px ✓ |
| Card team padding | declared | `/workshop.css:165:16` | `components` | 3 findings | 16 px → 20 px ✓ |
| Select height | inline-style | page, element | — | 3 findings | 38 px → 40 px ✓ |
| Terms checkbox width | embedded-stylesheet | `/workshop.html:10:14` | — | 3 findings | 16 px → 18 px ✓ |
| Footer link colour | declared | `/workshop.css:168:18` | `components` | 3 findings | `#7c3aed` → `#2563eb` ✓ |
| Email radius | declared | `/workshop.css:173:7` | `components`, `(min-width: 1024px)` | 1 finding (desktop only) | 6 px → 8 px ✓ |

The tests verify every reported location **independently of the engine**: each `file:line` is
checked against the actual source file by searching for the declaration text, and each cause
is required to appear on a line that really contains it.

### Negative tests (the important ones)

`tests/root-cause.test.mjs` builds controlled pages where a wrong answer would be tempting:

- **Layout-derived value** — no declaration sets `width`; the result is `unsupported` with
  reason `layout-derived`, and no declaration is named.
- **Decoy declaration** — a rule whose value equals the *expected* value sits next to the real
  declaration; the engine picks the real one and marks the decoy `matches: false`.
- **Genuinely ambiguous cascade** — two rules produce the same value; the engine reports
  `ambiguous` and names **no** winner.
- **Inline style precedence** — the inline declaration wins and is reported as such, with no
  invented source line.

---

## 3. Contextual component recognition

Catalog components can now describe how to read variants and sizes from the existing markup:

```jsonc
"identify": {
  "variant": [
    { "attribute": "data-variant" },
    { "className": "btn-primary", "value": "primary" },
    { "className": "btn-secondary", "value": "secondary" }
  ],
  "size": [{ "attribute": "data-size" }, { "className": "btn-lg", "value": "lg" }]
}
```

- Attributes are authoritative; classes and selectors are fallbacks, so no markup change is
  required to adopt the instrument.
- When an attribute and a class **disagree**, the element is reported `ambiguous` with reason
  `classification-ambiguous` — its checks are recorded but never become findings
  (`#legacy-cta` in the workshop).
- A button with no attribute but with `btn-primary` is correctly recognised as `primary`
  (`#inferred-cta`) and passes.

Confirmed rules remain the only source of judgement; recognition never invents a violation.

---

## 4. Immersive visual diagnosis (Studio)

Selecting a finding now shows, in order:

1. **What** — the property row with expected, measured and status.
2. **Why** — a plain sentence: *"border-top-left-radius is 10px because of
   `border-radius: var(--radius-card);` at /workshop.css:90:5 in layer 'base' through
   --radius-card."*
3. **Where** — the declaration, the file:line:column, the selector, and badges for layer,
   `!important`, media conditions, specificity, the variable chain and the counterfactual
   result (`counterfactual ✓ 10px → 12px`).
4. **What else** — competing declarations (behind disclosure) with the winner highlighted, and
   the affected findings list, each of which jumps to that element at that viewport.
5. **Raw evidence** — the full event payload and artifact hashes stay in the Details panel.

**Chapters** replace raw event scrubbing for large recordings: Run → Viewport → Component →
Element → Finding → Cause, with counts, click-to-seek, and `«`/`»` transport buttons that step
between chapters. The raw event rail is still there; every event is preserved.

---

## 5. Verification

`npm test` → **63 tests, 63 passing** (~3 min).

| Area | Coverage |
| --- | --- |
| Root cause | 7 tests: layout-derived, decoy, ambiguity, inline precedence, workshop locations, grouping/determinism, recognition |
| Workshop engine | expected findings, valid variations, ambiguity, unsupported, exclusions, coverage, hash pinning |
| Properties / catalog | semantics, units, limitations, comparison, specificity, scoping |
| Responsive / report / manifest / replay | unchanged from Phase 3 and still green |
| Studio | 6 browser tests including the cause journey, property visuals, compare, offline replay |

**Backward compatibility:** the golden regression still produces `f_167ef3ea78d9` and
`395473b2…`; v1, v2 and v3 configurations still produce byte-identical v1/v2/v3 reports (the
workshop v3 report is unchanged by the addition of v4); existing recordings replay.

---

## 6. Evidence

`evidence/phase4/` — screenshots and a screen recording of the complete diagnosis journey:
finding → measurement → rule → declaration → cascade context → counterfactual → affected
elements → chapters → replay.

**Visual acceptance is pending.** The vision-model quota on this machine remains exhausted
(resets 2026-12-15), so no model has judged these captures. Correctness is verified
programmatically (DOM assertions, state assertions that fail the capture if a panel is
missing, and pixel sampling), but aesthetic and immersive quality still need a human review.

---

## 7. Remaining limitations

1. **Attribution covers findings only** (as specified), not passing checks.
2. **Shorthand and inheritance support is practical, not exhaustive** — `grid`, `flex` and
   `transform` interactions are not modelled; `content-derived` sizes are reported as
   layout-derived rather than decomposed.
3. **Counterfactuals are bounded** to 12 causes per run and one representative element each.
4. **Constructed stylesheets and cross-origin sheets** cannot expose source ranges; they
   surface as `partial`.
5. **Chapters are capped at 240 rendered entries** for very large runs; the remainder stays
   reachable through the raw timeline.
6. **No fixes.** The engine explains; it never writes.

---

## 8. Recommendations

1. **Human review of the Phase 4 captures** before further UI investment — still the largest
   open question.
2. **Extend attribution to passing checks** so the instrument can explain *why something is
   correct*, which is often the more useful question for a design-system owner.
3. **Add contrast and perceptual colour** on top of the colour cause model.
4. **Keep the golden gate first**; the v1→v4 ladder is now four layers deep and only that gate
   proves the migrations stayed honest.

---

## 9. Commits in this phase

```
feat(engine): evidence-based CSS root-cause attribution
feat(engine): contextual component recognition and classification ambiguity
feat(studio): root-cause panel and chapter-based playback
test: root-cause attribution, negatives, grouping and the diagnosis journey
docs: product bible 1.3, cause model and phase 4 report
evidence: phase 4 screenshots and root-cause session recording
```

No history rewritten; no force push; no licence added.
