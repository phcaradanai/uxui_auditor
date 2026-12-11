# PRODUCT BIBLE — Living Inspection Studio

**Status:** living document. Maintained by every agent that changes this product.
**Version:** 1.1 (Phase 2 — responsive inspection) · 2026-12-11
**Evidence base:** `PROJECT_REALITY_AUDIT.md`, `FOUNDATION_ASSESSMENT.md`,
`IMPLEMENTATION_REPORT_PHASE1.md`, `IMPLEMENTATION_REPORT_PHASE2.md`.

If this document and the code disagree, the code is wrong or this document is stale —
one of them must be fixed in the same change. Do not add a feature that contradicts it.

---

## 1. Vision

A **local-first Visual UX/UI Inspection Studio** for design-system owners and the
engineers who serve them.

A person points the Studio at an interface, chooses the widths that matter, and watches a
real browser inspection happen at each of them. They see the same element across widths,
understand which defects are consistent and which are viewport-specific, and can follow the
whole session again later. Later phases extend the same instrument to explain defects (root
cause) and correct them.

**It is not** a CSS checker with a dashboard bolted on, a report generator, an AI reviewer,
or a demo shell.

### Who it is for

1. A design-system / product owner who must judge whether their real interface holds up at
   mobile, tablet and desktop — and who does not read JSON.
2. An engineer who needs exact evidence for a defect at a specific width.
3. A future agent working on this repository, who needs one authoritative statement of
   intent instead of inferring it from milestone briefs.

---

## 2. Experience principles

1. **The inspected interface is the primary surface.** The page, the element, the
   measurement and the evidence are one connected scene.
2. **The instrument tells the truth about time.** What has happened is a recorded event;
   what is happening is the operation that started and has not completed; what comes next is
   the declared plan. Nothing is implied that the engine did not do.
3. **Live and recorded are never confused.** Live execution is labelled live. Playback is
   labelled recorded, with its run identity.
4. **Speed is honest, not theatrical.** The engine is never delayed. Fast audits stay fast;
   understanding them is what playback is for.
5. **Viewports are compared through identity, not through optimism.** The same element is
   followed across widths only when the engine reports a stable key. Missing or ambiguous
   correspondence is shown as such — never inferred from position or appearance.
6. **Progressive disclosure.** The headline is expected vs measured and pass/fail. Geometry,
   event payloads, hashes and per-viewport tables live one deliberate action away.
7. **Motion communicates.** Camera moves, frame resizing and annotation draw-ins exist to
   show spatial relationships and causality. Motion never pretends work is happening.
8. **Reduced motion is a first-class mode**, not a fallback.

---

## 3. Architecture (authoritative constraints)

```
L6  Studio client          projection of events + evidence (never computes results)
L5  Local server           read-only over run artifacts; SSE event stream
L4  Event log (canonical)  append-only JSONL, gap-free seq, run-scoped manifest
L3  Analysis               groups / causes / fixes — NOT IMPLEMENTED YET
L2  Inspection engine      plan(viewports) → open → match → measure → compare → evidence
L1  Evidence               selector identity, element identity, capture, hashing
L0  Reference toolchain    Playwright 1.56.1 / Chromium 141.0.7390.37
```

**Dependency rule:** upper layers read lower layers; they never influence them. The engine
cannot import Studio code, and the server cannot modify a run.

### Invariants (breaking one is a release blocker)

| # | Invariant | Enforced by |
| --- | --- | --- |
| I1 | The engine is the only authority for measurements and findings. | UI renders from events/report only; traceability test |
| I2 | Inspection is read-only. No DOM/CSS mutation during a run. | engine code + evidence geometry re-check |
| I3 | Determinism under the reference toolchain: same inputs → identical normalised report, identical evidence hashes. | `tests/golden.test.mjs` |
| I4 | Finding identity and evidence hash are stable for the reference fixture: `f_167ef3ea78d9`, `395473b2…`. | golden + studio tests (reference platform) |
| I5 | A recorded run replays offline with equivalent values and evidence. | replay test + Studio offline test |
| I6 | The CLI contract survives: exit codes 0/1/2, report schema v1 for v1 configs, default output unchanged. | CLI + report tests |
| I7 | A slow or disconnected UI cannot affect an audit. | engine runs as a child process; server drops slow clients |
| I8 | Progress is derived from completed work, or shown as honestly indeterminate. | UI progress + tests |
| I9 | Missing, invalid or inconsistent artifacts are surfaced, never ignored. | manifest verification, incl. referential integrity |
| I10 | **Every measurement, finding and evidence file belongs to exactly one viewport of one run.** | report v2 schema + `verifyRun` referential checks |
| I11 | **Cross-viewport correspondence is only claimed for stable element keys; ambiguity and absence are reported.** | `src/identity.ts` + responsive tests |

### Reference environment

- **Supported Node:** `>=24.0.0 <27.0.0` (LTS lines). `.nvmrc` records the reference
  version `24.22.3`; CI runs tests on 24 and 26, golden regression on the reference toolchain.
- **Pixel determinism is pinned by Playwright 1.56.1 / Chromium 141.0.7390.37.** Frozen pixel
  hashes are asserted on the reference platform (Windows); elsewhere structure is asserted
  and pixel constants are skipped.
- **Context is pinned in code:** `en-US`, `UTC`, light scheme, reduced motion, animations
  disabled in captures; viewport and DPR come from the configuration.

---

## 4. Quality standards

- A claim without evidence is not a claim: findings carry a selector, an element key,
  geometry, a screenshot hash and an event trail.
- Uncertainty is reported, never guessed (`skipped` with a reason, `ambiguous`/`missing`
  identities, incomplete runs).
- Tests are the contract. Every invariant above has an executable check.
- No placeholder navigation, no disabled-looking features that imply capability, no
  decorative "scanning" animations, no fabricated previews, no interpolated imagery
  presented as captured evidence.
- The interface must remain responsive while the engine runs.
- Accessibility baseline: landmarks, keyboard-operable controls, visible focus, contrast
  ≥ 4.5:1 for body text, reduced-motion path.

### What "done" means for a phase

Runnable through one documented command · verified by executing it · covered by automated
tests · documented in the same change · reproducible by someone else from a clean clone.

---

## 5. Decisions (append-only)

| # | Decision | Rationale | Date |
| --- | --- | --- | --- |
| D-01 | Rebuild forward from the M1 engine; do not chase the lost M2–M9 code. | Recovery exhausted locally. | 2026-12-11 |
| D-02 | The event log is the canonical record; the UI is a projection. | Only mechanism that prevents fabricated progress. | 2026-12-11 |
| D-03 | Engine runs as a child process of the Studio server. | Structural isolation from slow clients. | 2026-12-11 |
| D-04 | Node supported as an LTS range; browser pinned exactly. | Contributors can build; pixels stay reproducible. | 2026-12-11 |
| D-05 | Report schema version follows the config version. | v1 configs keep a byte-identical v1 report; v2 configs get a viewport-aware report. | 2026-12-11 |
| D-06 | Phase 2 scope: responsive widths on one page, one component, one property. | Prove responsive inspection before expanding the engine. | 2026-12-11 |
| D-07 | No navigation or control that implies an unimplemented capability. | A truthful instrument never lies about what it can do. | 2026-12-11 |
| D-08 | No software licence chosen. | Owner approval required. | 2026-12-11 |
| D-09 | Viewports are configuration, not code: a list of `{id,label,width,height}`, validated and carried through plan, events, report and artifacts. | The engine must not have a hard-coded idea of "mobile". | 2026-12-11 |
| D-10 | Element identity is attribute-first (`id` → `data-testid` → `name` → `aria-label`), structural only as a last resort and marked unstable. | Cross-viewport claims must rest on something the page author controls. | 2026-12-11 |
| D-11 | Duplicate element keys are marked `ambiguous` and never merged. | Two identical ids are not proof of one element. | 2026-12-11 |
| D-12 | A failing viewport is isolated: the run keeps the other viewports' results, is marked `complete: false`, and exits 2. | Partial truth beats a discarded run, as long as the incompleteness is stated. | 2026-12-11 |
| D-13 | Artifacts are viewport-scoped: `viewports/<id>/page.png` and `viewports/<id>/screenshots/<findingId>.png`. | A file that cannot be attributed to a viewport cannot be trusted as evidence. | 2026-12-11 |
| D-14 | Animated viewport transitions only ever cross-fade real captured frames; imagery is never interpolated. | A transition must never be mistaken for measurement evidence. | 2026-12-11 |

---

## 6. Non-goals

**Explicitly out of scope for Phase 2** (do not implement, do not scaffold, do not imply):

- Multi-page auditing, crawling, authentication.
- Component catalogs, classification, variant inference.
- CSS root-cause attribution.
- Automated fixes, `--apply`, writing to source files.
- Baselines, severity levels, consistency/warning mode.
- Cloud infrastructure, accounts, sharing, persistence beyond the local run directory.
- Any LLM/AI analysis inside the product.
- Viewport-specific *rules* are supported by the schema, but no rule set is bundled beyond
  the single confirmed height rule.

**Out of scope permanently unless the owner decides otherwise:** fabricated or simulated
inspection results, decorative scan animations, progress that advances on a timer, and
imagery interpolated between captured states.

---

## 7. Roadmap shape (not commitments)

Phase 1 proved the instrument on one page. Phase 2 made it responsive. Later phases may add
more pages, more properties/components via a user-confirmed catalog, root-cause attribution,
and correction — each only after the previous one is verified end to end. The historical
M2–M9 briefs are reference specifications, not an obligation or a sequence.
