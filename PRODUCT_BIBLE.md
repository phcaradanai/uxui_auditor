# PRODUCT BIBLE — Living Inspection Studio

**Status:** living document. Maintained by every agent that changes this product.
**Version:** 1.0 · 2026-12-11
**Evidence base:** `PROJECT_REALITY_AUDIT.md` (what exists and what does not) and
`FOUNDATION_ASSESSMENT.md` (recovery findings, reusable assets, architecture).

If this document and the code disagree, the code is wrong or this document is stale —
one of them must be fixed in the same change. Do not add a feature that contradicts it.

---

## 1. Vision

A **local-first Visual UX/UI Inspection Studio** for design-system owners and the
engineers who serve them.

A person points the Studio at an interface, watches a real browser inspection happen,
and *understands* what was inspected, what was found, and why — by looking at the
interface itself rather than at a table of numbers. Later phases extend the same
instrument to explain defects (root cause) and correct them.

**It is not** a CSS checker with a dashboard bolted on, a report generator, an AI
reviewer, or a demo shell.

### Who it is for

1. A design-system / product owner who must judge whether their real interface matches
   confirmed rules, and who does not read JSON.
2. An engineer who needs exact evidence for a defect: number, selector, screenshot, hash.
3. A future agent working on this repository, who needs one authoritative statement of
   intent instead of inferring it from eight milestone briefs.

---

## 2. Experience principles

1. **The inspected interface is the primary surface.** The page, the element, the
   measurement and the evidence are one connected scene. Panels support the scene; they
   are never the product.
2. **The instrument tells the truth about time.** What has happened is a recorded event;
   what is happening is the operation that started and has not completed; what comes next
   is the declared plan. Nothing is implied that the engine did not do.
3. **Live and recorded are never confused.** Live execution is labelled live. Playback is
   labelled recorded, with its run identity, and cannot be mistaken for ongoing work.
4. **Speed is honest, not theatrical.** The engine is never delayed. When an audit
   finishes faster than a human can follow, the answer is a guided replay, not a slowed
   engine or a fake scan.
5. **Progressive disclosure.** The headline is expected vs measured and pass/fail. Exact
   geometry, event payloads, hashes and timings live one deliberate action away.
6. **Motion communicates.** Camera moves, highlight transitions and annotation draw-ins
   exist to show spatial relationships and causality. Motion that is merely decorative,
   or that pretends work is happening, is a defect.
7. **Reduced motion is a first-class mode**, not a fallback: it must remain fully usable
   with all animation removed.

---

## 3. Architecture (authoritative constraints)

```
L6  Studio client          projection of events + evidence (never computes results)
L5  Local server           read-only over run artifacts; SSE event stream
L4  Event log (canonical)  append-only JSONL, gap-free seq, run-scoped manifest
L3  Analysis               groups / causes / fixes — NOT IMPLEMENTED YET
L2  Inspection engine      match → measure → compare → evidence
L1  Evidence               selector identity, capture, hashing
L0  Reference toolchain    Playwright 1.56.1 / Chromium 141.0.7390.37
```

**Dependency rule:** upper layers read lower layers; they never influence them. The
engine cannot import Studio code, and the server cannot modify a run.

### Invariants (breaking one is a release blocker)

| # | Invariant | Enforced by |
| --- | --- | --- |
| I1 | The engine is the only authority for measurements and findings. | UI renders from events/report only; traceability test |
| I2 | Inspection is read-only. No DOM/CSS mutation during a run. | engine code + evidence geometry re-check |
| I3 | Determinism under the reference toolchain: same inputs → identical normalised report, identical evidence hashes. | `tests/golden.test.mjs` |
| I4 | Finding identity and evidence hash are stable: `f_167ef3ea78d9`, `395473b2…` for the reference fixture. | golden test |
| I5 | A recorded run replays offline with equivalent values and evidence. | replay test |
| I6 | The CLI contract survives: exit codes 0/1/2, report schema v1, default output unchanged. | CLI + report tests |
| I7 | A slow or disconnected UI cannot affect an audit. | engine runs as a child process; server drops slow clients |
| I8 | Progress is derived from completed work, or shown as honestly indeterminate. | UI progress component + tests |
| I9 | Missing, invalid or inconsistent artifacts are surfaced, never silently ignored. | manifest verification |

### Reference environment

- **Supported Node:** `>=24.0.0 <27.0.0` (LTS lines). `.nvmrc` records the reference
  version `24.22.3`; CI runs tests on 24 and 26, and the **golden regression only on the
  reference toolchain**.
- **Pixel determinism is pinned by Playwright 1.56.1 / Chromium 141.0.7390.37**, not by an
  exact Node patch. Node patch does not change rendered pixels; the browser does.
- **Context is pinned in code:** viewport 1280×800 @1 dpr, `en-US`, `UTC`, light scheme,
  reduced motion, animations disabled in captures.

---

## 4. Quality standards

- A claim without evidence is not a claim: findings carry a selector, geometry, a
  screenshot hash and an event trail.
- Uncertainty is reported, never guessed (`skipped` with a reason, `unattributed` when
  implemented).
- Tests are the contract. Every invariant above has an executable check.
- No placeholder navigation, no disabled-looking features that imply capability, no
  decorative "scanning" animations, no fabricated previews.
- The interface must remain responsive while the engine runs; a stalled UI is a bug.
- Accessibility baseline: landmarks, keyboard-operable controls, visible focus,
  contrast ≥ 4.5:1 for body text, and a reduced-motion path.

### What "done" means for a phase

Runnable through one documented command · verified by executing it · covered by automated
tests · documented in the same change · reproducible by someone else from a clean clone.

---

## 5. Decisions (append-only)

| # | Decision | Rationale | Date |
| --- | --- | --- | --- |
| D-01 | Rebuild forward from the M1 engine; do not chase the lost M2–M9 code. | Recovery exhausted locally; only review logs survived. | 2026-12-11 |
| D-02 | The event log is the canonical record; the UI is a projection. | Only mechanism that prevents fabricated progress. | 2026-12-11 |
| D-03 | Engine runs as a child process of the Studio server. | Structural isolation: a slow client cannot stall a run. | 2026-12-11 |
| D-04 | Node supported as an LTS range; browser pinned exactly. | Contributors can build; pixels stay reproducible. | 2026-12-11 |
| D-05 | Report schema stays v1; events carry a separate version. | Backwards compatibility with the verified M1 contract. | 2026-12-11 |
| D-06 | Scope for Phase 1: one page, one viewport, one rule, existing fixtures. | Prove the experience before expanding the engine. | 2026-12-11 |
| D-07 | No navigation or control that implies an unimplemented capability. | A truthful instrument never lies about what it can do. | 2026-12-11 |
| D-08 | No software licence chosen. | Owner approval required. | 2026-12-11 |

---

## 6. Non-goals

**Explicitly out of scope for Phase 1** (do not implement, do not scaffold, do not imply):

- Multi-page auditing, crawling, authentication.
- Multi-viewport / responsive auditing.
- Component catalogs, classification, variant inference.
- CSS root-cause attribution.
- Automated fixes, `--apply`, writing to source files.
- Baselines, severity levels, consistency/warning mode.
- Cloud infrastructure, accounts, sharing, persistence beyond the local run directory.
- Any LLM/AI analysis inside the product.

**Out of scope permanently unless the owner decides otherwise:** fabricated or simulated
inspection results, decorative scan animations, and any UI that advances progress on a
timer rather than on a real event.

---

## 7. Roadmap shape (not commitments)

Phase 1 proves the instrument on one page. Later phases may add: more pages, more
viewports, more properties/components via a user-confirmed catalog, root-cause
attribution, and correction — **each only after the previous one is verified end to end**.
The historical M2–M9 briefs are reference specifications, not an obligation or a sequence.
