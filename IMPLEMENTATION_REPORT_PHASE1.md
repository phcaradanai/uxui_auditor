# Phase 1 — Living Inspection Studio · Implementation Report

**Date:** 2026-12-11
**Scope delivered:** one complete vertical slice — the existing verified M1 engine connected to
an interactive visual inspection workspace, driven by a real event log.
**Out of scope and not started:** multi-page, multi-viewport, component catalogs, root-cause
attribution, automated fixes, authentication, cloud.

---

## 1. What was built

| Area | Delivered |
| --- | --- |
| **Engine events** | `src/events.ts` — typed, versioned envelope with gap-free `seq`, stable `id`, `operationId`, and `phase: started \| completed \| instant`. Emitted from inside the operations themselves. |
| **Engine instrumentation** | `src/browser.ts` split into `matchElements` / `measureElement` / `pageDocumentSize`; `src/audit.ts` emits matched → measure.started → measured → evaluated → evidence.started → captured → finding, plus run/page lifecycle. Measurement code itself untouched. |
| **Page snapshot** | `src/evidence.ts` captures a real full-page Chromium screenshot (`target/page.png`) at the audit viewport, hashed and recorded as `page.captured`. |
| **Run manifest** | `src/manifest.ts` — hashes every artifact, records `eventCount`/`lastSeq`, and `verifyRun()` detects missing, tampered, undeclared and inconsistent artifacts. |
| **CLI** | `--record`, `--capture-page`, `--run-id`. Default behaviour, exit codes and report schema unchanged. |
| **Studio server** | `studio/server.mjs` — serves the client, spawns the engine as a **child process**, tails `events.jsonl` and streams it over SSE with `Last-Event-ID` reconnection, drops slow clients, serves artifacts read-only. |
| **Studio client** | `studio/public/` — device stage over the real page snapshot, camera focus, element overlays, dimension bracket, expected line, delta chip, inspector with expected/measured/evidence, execution strip, progress, event timeline with scrubbing, replay transport, details panel. |
| **Foundation** | Node LTS range + browser-pinned reference environment, CI workflow, `CHANGELOG.md`, `PRODUCT_BIBLE.md`, `docs/studio.md`, golden regression suite. |
| **Evidence** | 7 screenshots and a screen recording in `evidence/phase1/`. |

---

## 2. Acceptance criteria — verification

| # | Criterion | Status | How it was verified |
| --- | --- | --- | --- |
| 1 | Studio launches and runs through a single documented command | **Met** | `npm run studio` (after `npm ci && npx playwright install chromium && npm run build`); the command is in `README.md`; the demo script and the integration test both launch it this way. |
| 2 | A user can perform a genuine audit without the CLI | **Met** | `tests/studio.test.mjs` clicks a fixture and **Run audit**, and the run completes; the demo recording shows the same. |
| 3 | Page, element, measurement and finding are visually connected | **Met** | Same test: one overlay per measured element, the inspector shows the focused element's value, the stage shows the page snapshot; the skipped fixture asserts a skipped state reaches the inspector with its reason. |
| 4 | Every displayed measurement and status is traceable to engine output | **Met** | Test parses the inspector's displayed value and compares it to `report.json`, and asserts every overlay chip has a matching `element.matched` event. The client renders only event payloads; missing data renders as `—`. |
| 5 | The user can understand the inspection without reading raw JSON | **Met** | Expected vs measured with a delta chip and a plain-language sentence; raw payloads are behind the **Details** disclosure (hidden by default, asserted in the test). |
| 6 | Live execution and recorded playback are clearly distinguishable | **Met** | Mode badge states `IDLE / LIVE / RECORDED / REPLAY / FAILED`; `LIVE` pulses while the engine runs; playback is labelled `REPLAY` and cannot be entered during a live run. |
| 7 | The recorded session replays offline with equivalent results and evidence | **Met** | `tests/replay.test.mjs` reconstructs findings from `events.jsonl` with no browser and no network, compares them field by field to `report.json`, and re-hashes every referenced artifact. |
| 8 | Missing, invalid or inconsistent artifacts are detected | **Met** | `tests/manifest.test.mjs`: edited artifact, missing artifact, undeclared artifact, event gap, event-count mismatch, interrupted run. Problems are surfaced in the Details panel and in `/api/runs/:id/status`. |
| 9 | CLI, report contracts and measurement behaviour remain compatible | **Met** | All original tests still pass unmodified; exit codes verified; `report.json` is schema v1 and byte-compatible. |
| 10 | Golden fixture tests preserve finding identity, normalised report and evidence hashes | **Met** | `tests/golden.test.mjs` — `f_167ef3ea78d9`, screenshot `395473b2…`, byte-identical normalised report across two runs and against `tests/golden/m1-normalized.json`, plus a frozen event sequence. |
| 11 | UI observation does not alter measurement results or target-page behaviour | **Met** | The Studio-driven run asserts the same finding id, the same evidence hash and the same summary as the headless CLI run. The page snapshot is captured with the same deterministic context; `animations: disabled`, `caret: hide`. |
| 12 | Verified through real browser interaction, screenshots and a recording | **Met** | `tests/studio.test.mjs` drives the real interface; `npm run demo` produced `evidence/phase1/01…07.png` and `studio-demo.webm` (1.6 MB). |

**All twelve criteria are met within the Phase 1 scope.**

---

## 3. The invariants that survived

Measured, not asserted from documentation:

```
finding id           f_167ef3ea78d9                                   (unchanged from M1)
evidence sha256      395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d
summary              {checked:2, passed:1, failed:1, skipped:0}
exit code            1
report schema        v1 (unchanged)
event sequence       18 events, gap-free, stable
```

These hold on three paths: CLI with no observer, CLI with `--record --capture-page`, and the
full Studio UI run.

---

## 4. Test suite

`npm test` → **24 tests, 24 passing** (~31 s on this machine).

| File | Covers |
| --- | --- |
| `tests/cli.test.mjs`, `config`, `measurement`, `selector`, `evidence`, `report` | the original M1 contract (unchanged) |
| `tests/environment.test.mjs` | Node inside `engines.node`; Playwright and Chromium pinned exactly |
| `tests/golden.test.mjs` | identity, evidence hash, normalised report, event sequence, manifest verification, failed-run recording |
| `tests/manifest.test.mjs` | tamper detection and interrupted runs |
| `tests/replay.test.mjs` | offline replay equivalence and sequence strictness |
| `tests/studio.test.mjs` | end-to-end interface: run, traceability, determinism, replay, details, no console errors |

The golden suite caught a real modelling bug during development: `page.ready` was originally
emitted as a second `completed` event for `op:page`, which the pairing invariant rejected.
That is the kind of defect the contract exists to catch.

---

## 5. Evidence

| File | What it shows |
| --- | --- |
| `evidence/phase1/01-idle.png` | the instrument before any run; honest empty state |
| `evidence/phase1/02-finding-focus.png` | baseline run complete: page stage, highlighted element, dimension bracket, expected line, delta chip, inspector |
| `evidence/phase1/03-inspector.png` | inspector detail: expected 40.00, measured 38.00, `−2.00 px · FAIL`, evidence thumbnail and hash |
| `evidence/phase1/04-replay.png` | guided playback of the same recorded session, labelled `REPLAY` |
| `evidence/phase1/05-details.png` | progressive disclosure: raw event payload, artifact list with hashes |
| `evidence/phase1/06-skipped-state.png` | the hidden-input fixture: a real skipped state with its `display-none` reason |
| `evidence/phase1/07-compact-viewport.png` | the instrument at 1180 × 900 |
| `evidence/phase1/studio-demo.webm` | end-to-end screen recording of the session above |

**Disclosure:** the vision-model quota on this machine was exhausted, so the screenshots were
**not** interpreted by an image model. Their correctness was verified programmatically: DOM
assertions in the integration test, state assertions in the demo script (e.g. the skipped
pill and reason must be present or capture fails), and pixel sampling confirming the rendered
stage contains the page and the expected fail/pass accent colours. A human should still open
them to judge aesthetics.

---

## 6. Limitations (honest)

1. **One page, one viewport, one rule.** The Studio renders exactly the single audit the engine
   performs; the plan structure is there for more, but nothing else is implemented.
2. **Live runs are faster than the eye.** A fixture audit completes in a few hundred
   milliseconds, so live mode mostly shows the finished state. Playback is the way to follow
   it — this is by design (the engine is never delayed), but it means "watch it happen" is
   brief.
3. **The stage is a snapshot, not a live page.** It shows the pixels the engine inspected.
   That is what makes replay possible and honest, but it means no interaction with the target
   page inside the Studio.
4. **The skipped element has no drawable box.** A `display:none` element has zero geometry; the
   state is carried by the inspector and the timeline rather than by an overlay.
5. **Single-run focus.** Opening a recorded run replaces the current view; there is no
   side-by-side comparison.
6. **Pixel equality is environment-scoped.** Golden hashes hold under Playwright 1.56.1 /
   Chromium 141.0.7390.37 with the pinned context; they are not a claim about arbitrary sites.
7. **No licence chosen** (owner decision, as instructed). No git history rewrite, no force push.

---

## 7. Recommendations for the next phase

1. **Approve the event contract as frozen API.** Everything else depends on it; changes now are
   cheap, later they are migrations.
2. **Add multi-viewport before multi-page.** The event envelope already carries `viewportId`
   and the plan already declares viewports; it is the smallest change that makes the Studio
   dramatically more useful (compare the same element across widths).
3. **Keep the golden gate green as the first CI job.** It is the only thing standing between
   "we improved the UI" and "we silently changed a measurement".
4. **Do not add navigation or controls ahead of capability.** The temptation to fill a sidebar
   with Pages/Components/Rules/Findings tabs is strong; each would be a lie until implemented.
5. **Consider a "recorded run" library** as the next real feature — runs are already on disk
   with manifests and full playback; surfacing comparison between two runs is a natural,
   honest extension.
6. **Human review of the visual design** is still required; the automated checks prove
   correctness and traceability, not beauty.

---

## 8. Commits in this phase

```
chore: establish reproducible foundation (LTS range, reference env, CI, changelog, bible)
feat(engine): typed event contract, page snapshot and run manifest
feat(studio): living inspection studio — server, client and event projection
test: golden identity, manifest integrity, replay and studio integration
docs: studio architecture, README and product bible alignment
evidence: phase 1 screenshots and end-to-end recording
```

No history was rewritten; no force push; no licence added.
