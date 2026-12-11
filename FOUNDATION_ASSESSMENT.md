# Foundation Assessment — `uxui_auditor` → Visual UX/UI Inspection & Correction Studio

**Date:** 2026-12-11 (Asia/Bangkok)
**Baseline:** `PROJECT_REALITY_AUDIT.md` (same repo, same commit `570472f`). Its verified findings are treated as established fact and are not re-litigated here.
**Phase:** 0 — recovery, reuse, architecture and slice definition. **No product code was changed. No tracked file was modified.**
**Method:** every claim below is either executed (`[EXEC]`), read from code (`[CODE]`), read from recovered evidence (`[REC]`), read from documentation (`[DOC]`), or explicitly unverified (`[UNV]`).

---

## Executive answer

1. **The lost M2–M9 code is not recoverable from this machine.** I searched every plausible local store — 60 git repositories, the Recycle Bin, all agent conversation stores (including 291 zstd-compressed Codex sessions and 134 SQLite conversation databases), Claude file-history, and the filesystem for the vanished paths. The only thing that survived is a **damaged git bundle**, from which I recovered **1 commit, 3 trees and 26 blobs** — review logs, not source. Everything recovered is preserved at `D:\Projects\_recovery_uxui_auditor\` with provenance and SHA-256.
2. **What *is* reusable is substantial but narrow:** a verified, deterministic measurement-and-evidence core; a report schema with a round-trip guarantee; a selector-identity contract; and — critically — a **detailed specification of what the lost engine did**, recovered from the test names and the M4 reviewer logs. That specification is worth more than the missing source, because it tells us exactly what any rebuild must satisfy.
3. **The current engine cannot host the product without architectural change**, and the blocking constraint is small and precisely located: the config validator freezes the viewport, component, size and property as literals (`src/config.ts:60-81`), and the engine destructures exactly one component and one rule (`src/audit.ts:14-15`, `src/browser.ts:39-41`).
4. **The right direction is an event-driven architecture in which the engine is the only source of truth and the interface is a projection of a recorded event log.** That is what makes an immersive experience possible *without fabricating progress*: the UI can only display what the engine actually emitted, and a recorded run must replay to identical values offline.
5. **The recommended first step is a deliberately small vertical slice** — the existing engine, unchanged, emitting real events into a local interactive Lab over the existing fixtures — because it proves the engine↔interface contract on work that is already verified, before any capability is rebuilt.

---

## 1. Recovery findings

### 1.1 Scope of the search (bounded and non-destructive)

| Surface searched | Method | Result |
| --- | --- | --- |
| Repository history | `git rev-list`, `fsck --lost-found --dangling`, `reflog`, `cat-file --batch-all-objects`, `ls-remote` | 1 commit, 1 commit object, 0 dangling, 1 remote head. Nothing recoverable. `[EXEC]` |
| All local repositories (60 `.git` dirs on `C:` and `D:`) | `git cat-file -e <hash>^{commit}` for the five hashes cited by the project's own evidence (`23eeba4`, `b6471865`, `a0ea05c`, `b7e4adc`, `652ce89`) | **0 matches.** `[EXEC]` |
| Filesystem for the vanished project | directory search for `project_uxui_auditor`, `uxui_auditor`, `.runtime`, `reviewer-snapshots`, `workshop-m3/4/6`, `answer-keys` (depth ≤ 5) | Only `D:\Projects\uxui_auditor` (the current repo). `[EXEC]` |
| Recycle Bin | `C:\$Recycle.Bin\S-1-5-21-…-1001` | Empty except `desktop.ini`. `[EXEC]` |
| Volume Shadow Copies / restore points | `vssadmin list shadows` | **Unavailable without elevation — `[UNV]`** (the one remaining local avenue) |
| Codex agent store | decompressed and scanned **all 346** session rollouts (291 `.zst`, 510 MB compressed) for 8 distinctive tokens | 86 mention "uxui", all generic Thai UI/UX design for *other* projects (printops, ai-product-intelligence). **0** mention this project. `[EXEC]` |
| Antigravity / Gemini store | 134 SQLite databases across 9 agent stores, each copied to scratch before querying | **0 matches.** `[EXEC]` |
| Claude store (430 MB) | ripgrep over all transcripts, file-history (270 snapshots), backups | No project entry, no reference. `[EXEC]` |
| `.omp` (6.2 GB), `.zcode` (2.2 GB) | ripgrep, distinctive tokens | **0 matches.** `[EXEC]` |
| `.claude-mem`, `.hindsight`, `.trail`, `.graft`, `.agents` | ripgrep + SQLite scan | **0 matches.** `[EXEC]` |
| OneDrive | ripgrep (stalled on cloud placeholders, abandoned) | No result. `[UNV]` |
| The bundle in the repo | header parse, pack extraction, `unpack-objects -r` | **26 blobs / 3 trees / 1 commit recovered; 7 objects lost.** `[EXEC]` |

### 1.2 What the recovered fragment actually contains

The bundle declares prerequisite `23eeba4f…` (missing) and tip `a0ea05c7…` — an "M4 CP9 Reviewer sign-off" commit authored by *Antigravity Reviewer* on 2026-11-15. Its tree was partially recoverable:

| Recovered evidence | Content | What it proves |
| --- | --- | --- |
| `summary.txt` | 22-step runner, every step matched its expected exit code | A reproducible, scripted review existed |
| `reviewer-sign-off.md` | **CP6 FAIL, CP9 FAIL**; the human DevTools inspection was left unsigned | The M4 milestone was *not* accepted |
| `07-test.txt` | **36 passing tests** with full names | The engine's real capability surface (see §2.3) |
| `11-audit-m4.txt` | `complete:true, pages 4/4 ok, checked 16, passed 7, failed 9, groups 7, causes 6 (4 declared, 1 inline-style, 1 content-derived, 0 unattributed)` | Multi-page + grouping + root cause genuinely ran |
| `12-verify-report.txt` | 1 814 fields round-trip, 3 stylesheets hashed | Report v4 and its verifier existed |
| `19-match-cp7.txt` | 9 finding IDs, 7 group IDs, 6 cause IDs, byte diff 0 | Determinism held at M4 scale |
| `14-locations.txt`, `18-repeat.txt`, `10-validate-keys.txt`, `08/09-server-*.txt` | Location, repeat, answer-key and staging-server evidence for ports 4176/4177 | Two staging sites and answer keys existed |

### 1.3 Preserved artifacts

Everything recovered is isolated **outside the repository** at `D:\Projects\_recovery_uxui_auditor\` (see its `README.md`):

```
artifacts/m4-cp9-review.bundle      SHA-256 F7CFE7BC…C2947E9  (17,519 B)
artifacts/unpacked-git/             30 objects in a bare repo (parent commit missing, by design)
artifacts/evidence-text/            13 extracted logs incl. the 36-test inventory
artifacts/scans/                    codex_scan.json, sqlite_scan.json
scripts/                            re-runnable scanners
```

The repository's own copy of the bundle was left untouched; `git status` in the product repo remains clean apart from the two assessment documents.

### 1.4 Recovery verdict

**Locally exhausted.** The M2–M9 source, staging sites, answer keys, `ui` branch and `.runtime` snapshots are gone from this machine. The remaining possibilities are all external: another machine, a personal backup, a private remote that once held the branches, or an elevated restore-point inspection. Because they are cheap to ask about and enormously valuable if true, they remain **decision D1**.

What we did recover is not source but **specification**: 36 named tests and an M4 report shape. That is enough to define the contract any rebuild must meet — and it is why the loss is survivable.

---

## 2. Verified reusable assets

### 2.1 Reusable because it is executed and verified (keep as-is)

| Asset | Where | Evidence | Reuse |
| --- | --- | --- | --- |
| Border-box measurement after `load` + `fonts.ready`, 2-dp rounding | `src/browser.ts:54-88` | Probe and audit agree exactly on all 6 fixtures `[EXEC]` | Core primitive; promote to a stable interface |
| Deterministic finding identity | `src/audit.ts:53-55` | `f_167ef3ea78d9` reproduced across dates, Node majors and a real remote page `[EXEC]` | Must survive every refactor |
| Selector synthesis + identity assertion | `src/selector.ts` | Ambiguity → exit 2, never a misattributed finding `[EXEC]` | Core primitive; extend with `[aria-label]`/`[placeholder]` per the M2 brief later |
| Evidence capture (clip, baked frame, hash, geometry re-check) | `src/evidence.ts` | 368×86 PNG, `highlightRect` (24,24,320,38), hash stable, layout unchanged `[EXEC]` | Core primitive; becomes the visual evidence layer |
| Strict config parsing with field-path errors | `src/config.ts` | All invalid cases exit 2 with a precise path `[EXEC]` | **Reuse the error discipline, replace the literals** |
| Report JSON Schema (2020-12) + offline HTML round-trip | `schemas/report.schema.json`, `scripts/verify-report.mjs` | Every field round-trips; tamper is rejected `[EXEC]` | Reuse; version-bump to v2 rather than replace |
| Exit-code contract 0/1/2 | `src/cli.ts` | Verified on every failure path `[EXEC]` | Reuse unchanged |
| Deterministic browser context (locale/TZ/scheme/motion) | `src/browser.ts:19-26` | — | Reuse unchanged |
| Repeatability proof | `scripts/repeat.mjs` | byte-identical JSON, pixel diff 0 `[EXEC]` | Reuse and extend to cover events |
| Independent probe | `fixtures/probe.mjs` | Second measurement path, all fixtures `[EXEC]` | Reuse as an oracle |
| Mutation fixtures + matrix | `fixtures/*.html`, `docs/fixture.md` | 38/39/40/41/hidden/compact all behave as documented `[EXEC]` | Reuse as the Lab's demo corpus |
| 11-test suite | `tests/*.test.mjs` | 10/11 here; the 1 failure is the Node pin, not the code `[EXEC]` | Reuse; fix the pin policy |

### 2.2 Reusable because it is a formal artifact

- `schemas/report.schema.json` — a real, strict contract with `additionalProperties: false` and `unevaluatedProperties: false` on the tricky unions. Worth evolving, not discarding.
- `docs/contract.md` — the measurement/selection/evidence contract in prose; the most valuable document in the repository after the schemas.
- `config/m1.json` + `schemas` — a concrete v1 shape to migrate forward.

### 2.3 Reusable because it is recovered specification (not code)

The 36 recovered test names are a precise statement of what the lost M2–M4 engine guaranteed. They should be treated as **acceptance criteria for the rebuild**, not as history:

| Area | Recovered guarantees |
| --- | --- |
| **M2 — real page** | candidate classification for light-DOM elements and recording of inaccessible scopes; failures/passes/skips only for matched candidates; offscreen input captured with a "sticky obstruction" report without losing its PNG; generated tokens rejected in selectors and semantic attributes preferred; readiness handling storage state, repeat loads, version mismatch and unstable geometry (10 s bound) |
| **M3 — multi-page** | audits every page, isolates storage per page, groups only the *same* shared element; verifier rejects edited groups or summary values; page order does not change findings/coverage/groups; a failing page is isolated, the run is marked incomplete and ok pages keep their results; duplicate pages and paths leaving the site are rejected; answer-key validator and comparator catch a wrong key set; readiness and selector errors map to page error codes |
| **M4 — root cause** | answer keys pinned by asset hash; cause grouping matches signed keys across distinct groups; detects merges, splits, missing/duplicate occurrences and wrong group IDs; selects the reported declaration by position **and exact text**; records each check and rejects changes to other checks; correct locations, `@media` context and hashes pass; wrong line/selector/`@media`/hash fails; `<style>` blocks and inline `style` attributes located; a URL missing from `stylesheets[]` fails; **attributes verified declarations, reports uncertainty, and leaves DOM/CSS intact** |

That last clause is the single most important invariant to carry into the Studio: **inspection is read-only, and uncertainty is reported rather than guessed.**

### 2.4 Not reusable — must be treated as claims, not assets

| Item | Why |
| --- | --- |
| M1 "independent review passed" at `b6471865…` | Commit absent; unreproducible. |
| M4/M6/M7 completion claims | M4's own recovered sign-off says CP6/CP9 FAIL; M6/M7 exist only as brief text. |
| `examples/report/report.json` | Synthetic fixture (fabricated `chromiumVersion`, selector `#input-38`). Good for schema tests, never for evidence. |
| The 10 milestone briefs as an execution plan | Excellent *specification*, but the historical sequencing (M6 before M7 before M9) is not an obligation and should not be followed blindly. |
| `.claude/launch.json` | Dead configuration pointing at a path that no longer exists. |

---

## 3. Current architectural constraints

These are the specific structures that block the Studio, each with the reason it exists and what must change.

| # | Constraint | Where | Why it blocks the product | Required change |
| --- | --- | --- | --- | --- |
| C1 | Viewport frozen by literal equality (`1280`, `800`, `1`) | `src/config.ts:60-62` | No responsive comparison — the core differentiator | Range-validated viewport list |
| C2 | Component/size/property frozen by literal (`Input`, `regular`, `height`) | `src/config.ts:76-81` | One property on one component type is not an auditor | Rule/catalog driven |
| C3 | Exactly one component and one rule (`single()` arrays) | `src/config.ts:19-26` | Cannot express a real page | Arrays with schema validation |
| C4 | Engine destructures `[0]` | `src/audit.ts:14-15`, `src/browser.ts:39-41` | Silently drops everything past the first entry | Iterate a plan |
| C5 | Single URL; no page identity, no per-page error isolation | `src/contracts.ts:18` | One bad page destroys the run (verified: no report written) | `pages[]` + `run.complete` + per-page status |
| C6 | No readiness/stability sampling | `src/browser.ts:28-30` | Real pages race layout; results irreproducible | Sample until stable, record the wait |
| C7 | Report is a projection of the wire schema (`flattenFields`) | `src/report.ts:26-32` | There is no presentation model to design a UI against | Separate transport model from presentation; UI consumes events |
| C8 | Output directory is implicit mutable state | `src/report.ts:95-104` | Stale orphaned screenshots (verified) | Run-scoped directory with a manifest |
| C9 | Finding identity includes the raw query string | `src/audit.ts:16-17` | Volatile params break cross-run comparison | Documented URL normalisation policy |
| C10 | Test gate asserts the exact Node version | `tests/environment.test.mjs:12` | Suite cannot run on a normal machine or CI | Toolchain pin, not an assertion |
| C11 | No CI, lint, licence or changelog | — | Regressions undetected; not adoptable | Repo hygiene |
| C12 | No event, progress or streaming surface | `src/cli.ts:25` | Nothing for an interface to observe | Event emitter |

**Root cause, stated once:** the M1 config was written to *prove* determinism by freezing every degree of freedom. That was correct for a two-element fixture and is now the single largest obstacle. The fix is not to loosen determinism — it is to make determinism a property of the *run*, not of the *constants*.

---

## 4. Proposed product architecture

### 4.1 Principles (non-negotiable, each is testable)

| ID | Principle | Test that enforces it |
| --- | --- | --- |
| P1 | **The engine is the only source of truth.** The interface never computes or infers a measurement. | UI renders exclusively from the event log / report; a test fails if any displayed number is absent from the log |
| P2 | **Inspection never mutates and never guesses.** Read-only DOM/CSS; uncertainty is a recorded state, not a default. | DOM and stylesheet text byte-identical before/after a run (recovered M4 guarantee) |
| P3 | **Determinism is a property of the run, not of the machine's luck.** Same inputs → identical normalised report, identical evidence hashes. | Existing repeat proof, extended: 3 runs, pixel diff 0 |
| P4 | **Every claim is evidence-linked.** A finding without a screenshot hash and an event trail is not a finding. | Verifier rejects findings lacking evidence |
| P5 | **The interface is a projection and must be replayable.** A recorded run re-renders identically with no browser and no network. | Replay equality test |
| P6 | **Correction is a separate, explicit, confirmed phase.** The Studio observes; it only writes source when told to. | `--apply` is opt-in, all-or-nothing, hash-checked |
| P7 | **Extensibility by data, not by code.** New pages, viewports, components and rules are configuration. | Adding a component requires no source change |

### 4.2 Layers

```
┌──────────────────────────────────────────────────────────────────┐
│ L6  Studio client (Lab UI)      — projection of events + evidence │
├──────────────────────────────────────────────────────────────────┤
│ L5  Read-only API / server      — SSE event stream, report, PNGs  │
│                                  (never writes; never measures)   │
├──────────────────────────────────────────────────────────────────┤
│ L4  Event log (canonical)       — append-only JSONL, seq-ordered  │
├──────────────────────────────────────────────────────────────────┤
│ L3  Analysis      groups → causes → (later) fixes                │
├──────────────────────────────────────────────────────────────────┤
│ L2  Inspection    plan → readiness → classify → measure → compare │
├──────────────────────────────────────────────────────────────────┤
│ L1  Evidence      selector identity · capture · hashing · manifest│
├──────────────────────────────────────────────────────────────────┤
│ L0  Primitives    pinned Chromium · context · measurement contract│
└──────────────────────────────────────────────────────────────────┘
```

**Dependency rule:** layers point downward only. L4 may be observed by L5/L6 but never influences L0–L3. That is what makes P1 and P5 mechanically enforceable rather than aspirational.

### 4.3 Data model evolution (versioned, backwards compatible)

**Config v2** — replaces the frozen literals, keeps the strict unknown-field rejection that makes v1 pleasant:

```jsonc
{
  "schemaVersion": "2",
  "sourceRoot": "…",                       // optional; required only for --apply later
  "pages":   [{ "id": "checkout", "url": "https://…", "ready": { "stableForMs": 500 } }],
  "viewports":[{ "id": "mobile",  "width": 375,  "height": 812, "deviceScaleFactor": 1 },
               { "id": "desktop", "width": 1280, "height": 800, "deviceScaleFactor": 1 }],
  "catalog": { "path": "rules/ws.json", "sha256": "…" },   // user-confirmed rules only
  "exclude": [{ "selector": ".chat-widget", "reason": "third-party" }]
}
```

**Report v2** — adds what an interface needs and what the recovered engine already had:

```jsonc
{ "schemaVersion": "2",
  "run":  { "id", "startedAt", "durationMs", "complete", "toolchain", "configSha256", "planSha256" },
  "summary": { "pages", "pairs", "checked", "passed", "failed", "skipped", "errors" },
  "pages":   [ { "id", "url", "status": "ok|error", "errorCode", "pairs": [ { "viewportId", "checks": [] } ] } ],
  "findings": [],          // unchanged shape from v1, plus pageId/viewportId/componentId
  "groups":  [], "causes": [] }   // later layers; absent until implemented
```

v1 reports remain valid and readable; the schema keeps both as `$defs` and dispatches on `schemaVersion`.

**Events v1** — the canonical record (see §5).

### 4.4 Making the engine extensible without breaking determinism

1. **A plan is a pure function.** `plan(config) → [{pageId, viewportId, url, ready}]`. Deterministic ordering (pages in manifest order × viewports in config order) makes progress denominators real and page-order invariance testable (a recovered M3 guarantee).
2. **Measurement adapters per property.** A registry `property → (element) → {value, unit}` covering `height`, `width`, padding/border/radius, `font-size`, `line-height` first. Each adapter is a pure read of computed style/geometry — no cascade reasoning yet.
3. **Rules come from a catalog, never from the checker.** `user-confirmed` only, pinned by `sha256`, exactly as M6 specified. A draft catalog is a config error. This preserves the honesty property that makes findings trustworthy.
4. **Selector identity is a contract, not an implementation detail.** Keep the "count === 1 and same node, before and after" assertion; extend the strategy list from the recovered M2 specification.
5. **The golden-hash gate.** The strongest available regression instrument: `f_167ef3ea78d9` and PNG `395473b2…` are reproducible **today**. Any refactor must keep them byte-identical. This turns "did we break determinism?" into a one-second assertion.

### 4.5 Where root cause and correction go (deliberately last)

The recovered M4 contract is the guide: root cause via CDP (`CSS.getMatchedStylesForNode`, `CSS.getComputedStyleForNode`), cascade resolved by origin → `!important` → `@layer` → specificity → order, and **if the winning declaration's computed value does not equal the measured value, the finding is `unattributed` with a reason — never a guess.** Correction (M7) builds on causes, trials edits in the browser without writing to disk, and only writes on an explicit `--apply` with hash and position checks. Both sit above the event log and change nothing about measurement.

---

## 5. Engine-to-interface event flow

### 5.1 Event envelope

```ts
type Envelope<T> = {
  seq: number;              // monotonic per run, gap-free — the ordering authority
  type: T;
  runId: string;
  pageId?: string;
  viewportId?: string;
  ts: string;               // metadata only; never part of identity
  payload: object;          // exactly what the engine observed
};
```

### 5.2 Event catalog (v1 — the slice implements the bold ones)

| Event | Payload | Emitted by |
| --- | --- | --- |
| **`run.started`** | `configSha256`, toolchain (`node`, `playwright`, `chromium`), `plan` (pages × viewports) | `audit()` entry |
| **`page.started`** | `url`, `viewportId` | before navigation |
| **`page.ready`** | `waitedMs`, `samples`, `stable` | after readiness sampling |
| **`element.matched`** | `selector`, `index`, `total` | matcher |
| `element.classified` | `component`, `size`, `classification`, `inferredBy` | classifier (M6 layer) |
| **`element.measured`** | `selector`, `property`, `actual`, `unit` | measurement adapter |
| **`check.evaluated`** | `status` (pass/fail/skipped), `expected`, `tolerance`, `delta`, `reason` | comparator |
| **`evidence.captured`** | `findingId`, `path`, `sha256`, `elementRect`, `highlightRect` | capture |
| **`finding.recorded`** | the full finding | audit loop |
| `warning.recorded` | consistency outlier (never a finding) | M6 layer |
| **`page.completed`** | `status` (`ok`/`error`), `errorCode`, `durationMs` | page boundary |
| **`error.raised`** | `code` (`load_failed`/`version_mismatch`/`selector_ambiguous`/…), `message`, `scope` | wherever a run-stopping condition occurs — so failures are visible in the timeline as real events, not inferred from silence |
| **`run.completed`** | `summary`, `complete`, `exitCode` | `audit()` exit |

### 5.3 The four rules that make this honest

1. **Emission is inside the operation.** An event is written by the code that performed the work, on the same line, before the next step. No summary is synthesised afterwards, and no event exists for work that did not happen.
2. **Progress is division, not invention.** The Lab shows `completed units / plan units`, where the plan is declared in `run.started`. There is no fake timer, no optimistic "almost done", no spinner standing in for progress.
3. **The UI displays only what the log contains.** Measurements, deltas, hashes and statuses come from event payloads verbatim. If a value is missing, the UI shows *unknown*, not an interpolated guess.
4. **Replay is mandatory.** `--record events.jsonl` writes the log; the Lab can load it with no browser and no network and must render identical values and identical evidence hashes. If replay and live disagree, the UI is lying and the test fails.

This answers the brief's "what has happened / what is happening / what will happen next" without fabrication:

- *has happened* → the ordered prefix of the log, each entry carrying its real evidence
- *is happening* → the current `seq` and the operation that emitted it (the engine's actual position)
- *will happen* → the declared plan from `run.started`, including pages that have not been reached

### 5.4 Transport

Read-only HTTP from the same local process: `GET /events` (SSE stream of JSONL), `GET /report.json`, `GET /evidence/:id.png`, `POST /runs` (starts a run; returns `runId`). One-way streaming is sufficient and far simpler than WebSocket. The server must never measure anything and must be unable to influence a run — enforcement is structural: it only reads the log file and the report.

### 5.5 Determinism guarantees under observation

- Attaching or detaching the UI must not change a single measurement: the sink defaults to a no-op, and writes are synchronous append-only.
- `run.id`/`ts` stay outside identity, exactly as today.
- The existing normalisation contract (drop `run.id`, `run.startedAt`, `run.durationMs`) extends to `drop run.startTs/endTs`, so an events-instrumented run is provably identical in substance to a headless one.

---

## 6. Recommended vertical slice — "Living Inspection Lab v0"

**Goal:** connect the *already verified* engine to a real, interactive visual experience, with zero new auditing capability, so that the engine↔interface contract is proven before anything is rebuilt.

### 6.1 Scope

| In scope | Out of scope (explicitly) |
| --- | --- |
| The existing single-page/single-viewport/single-rule engine, **measurement code unchanged** | Multi-page, multi-viewport, catalogs, classification |
| Real run against the existing fixtures (`input-height*.html`) | Root cause, grouping, fixes, `--apply` |
| `run.started → … → run.completed` events emitted from the real code path | Any simulated/placeholder data, fake progress, scripted demo mode |
| Local read-only server + SSE | Authentication, persistence, cloud |
| Lab UI: live timeline, measured-vs-expected, evidence viewer, plan/progress, replay | Design-system theming, marketing polish |
| `--record` + offline replay | Motion beyond meaningful state transitions |

### 6.2 What the user can actually do in the Lab

1. Pick one of the six fixtures (including the hidden and compact cases, so skips and exclusions are visible as *real* states).
2. Start a run and watch the timeline populate **as the engine works**: page loaded, input matched, measured 38 px, expected 40 px, delta −2 px, finding recorded, screenshot captured (the evidence appears with its SHA-256).
3. Click any event to see its raw payload — the same bytes the CLI wrote.
4. See the plan and progress as a fraction of real, declared work.
5. Enter replay mode on a recorded run and confirm identical values with the network blocked.

### 6.3 Minimal code plan (not implemented)

| File | Change | Risk to determinism |
| --- | --- | --- |
| `src/events.ts` *(new)* | Envelope type, `EventSink` interface, no-op default, JSONL writer | None — pure observer |
| `src/audit.ts` | Accept an optional sink; emit at existing step boundaries | Low — no measurement touched; guarded by the golden-hash gate |
| `src/cli.ts` | `--record <path>`, `--json` (existing summary preserved) | None |
| `lab/server.mjs` *(new)* | Static files + SSE + POST /runs; read-only over the log | None — separate process |
| `lab/index.html`, `lab/app.js` *(new)* | The Lab client | None |
| `tests/events.test.mjs` *(new)* | Golden event sequence for the fixture run | — |
| `tests/replay.test.mjs` *(new)* | Live vs replay equality, network blocked | — |
| `tests/determinism.test.mjs` *(new)* | 3 runs with sink attached → identical normalised report | — |

The slice deliberately adds **no** dependency (Node built-ins only) and **no** change to the config or report schema. Everything the Studio needs later is layered on top of this contract.

---

## 7. Acceptance criteria and validation strategy

### 7.1 Slice acceptance criteria (each independently testable)

| # | Criterion | How it is validated |
| --- | --- | --- |
| AC1 | One command starts the Lab and a run can be triggered from the UI | manual + smoke test |
| AC2 | Every number shown in the UI exists verbatim in the event log or report | automated: assert each rendered value against the log |
| AC3 | Event sequence for the fixture run equals a golden sequence (types, order, counts) | `events.test.mjs` |
| AC4 | Replay of a recorded run renders identical values and identical evidence hashes, with the network blocked | `replay.test.mjs` |
| AC5 | Three runs with the sink attached produce byte-identical normalised reports and pixel diff 0 | extends `scripts/repeat.mjs` |
| AC6 | The golden hashes are unchanged: finding `f_167ef3ea78d9`, screenshot `395473b2…` | `determinism.test.mjs` |
| AC7 | A tampered event log is detected (edited measurement or removed evidence) | negative test |
| AC8 | The engine still runs headless-only (`--record` absent) with byte-identical output to today | regression test |
| AC9 | UI failure cannot fail an audit: server down → CLI still exits 0/1/2 correctly | integration test |
| AC10 | Accessibility baseline: landmarks, keyboard-reachable controls, contrast ≥ 4.5:1 | automated DOM assertions (same style as the existing report test) |
| AC11 | The 11 existing tests still pass (with the Node pin policy resolved) | `npm test` |

### 7.2 The validation strategy in one sentence

**Never trust the interface; always compare it to the log, and always compare the log to the golden hashes.** Three layers — golden evidence hashes (did measurement change?), event-sequence goldens (did the engine's observable behaviour change?), and replay equality (did the interface invent anything?) — catch the three distinct ways this product could become untruthful.

### 7.3 Prerequisites before the slice starts

1. **Decide the Node pin policy** (D5). Until `environment.test.mjs` passes or is reformed, no run has a trustworthy green light.
2. **Adopt the golden-hash gate** as the first CI job (D9).
3. **Preserve the recovered artifacts** (done) and record their hash in the new repo history so a future reset cannot erase them again.

---

## 8. Alternative approaches and trade-offs

| Option | What it means | Cost | Risk | Preserves current guarantees? | First user-visible value |
| --- | --- | --- | --- | --- | --- |
| **A. Recover first** | Chase external backups, other machines, private remotes, elevated restore points | Low (hours) | Low; may yield nothing | n/a | None directly, but changes every later estimate |
| **B. Incremental extension** | Add pages/viewports/catalogs to the current structures as they are | Medium | **High** — C1–C4 are structural; bolting on loops produces a config that cannot describe reality and a report that cannot be validated | Partially; determinism likely eroded | Late (after engine work) |
| **C. Selective refactoring, then extend** | Replace config v1→v2, introduce a plan, iterate; keep measurement/evidence/identity code intact | Medium | Medium — mitigated by the golden-hash gate | Yes, if the gate is enforced | Medium (engine first, UI second) |
| **D. Full rebuild** | Start from scratch with the recovered 36-test specification | High | High — discards a verified measurement core that took real discipline to get right | No (re-earned) | Very late |
| **E. Slice-first, then extend (recommended)** | Build the event contract + Lab on the verified engine, *then* do C | Low-Medium | Low — every change is bracketed by goldens | Yes | **Immediate** |
| **F. Continue the historical M1→M9 sequence** | Follow the briefs as an obligation | Very high | Very high — eight milestones of engine work before a user sees anything; the previous attempt ended here and was lost | Unknown | Very late |

**Why not B alone:** the config literals are not an oversight to be patched but a design that made M1 provable. Extending them incrementally yields a schema that is simultaneously permissive and unvalidatable — the worst of both.

**Why not D:** the measurement, selector, evidence and identity code is the part that *is* verified (reproduced bit-for-bit, including on a live remote page). Rebuilding it re-introduces the exact risks the golden hashes currently rule out.

**Why E:** it is the only option that produces something a person can see and judge in days rather than months, while touching the least code — and its output (the event contract) is the dependency for every later capability, so nothing is wasted.

**Dependencies between options:** A should be answered first because it could turn C/E into a restore. E produces the event contract that B/C/D all need. C follows E. F is rejected regardless of A.

**Guarantees that must survive every option:** finding identity (`f_167ef3ea78d9`), evidence hash (`395473b2…`), selector uniqueness assertion, read-only inspection (P2), 0/1/2 exit codes, offline report, and per-field schema validation.

---

## 9. Decisions requiring product-owner approval

| # | Decision | Options | Why it blocks progress |
| --- | --- | --- | --- |
| **D1** | Do we accept that M2–M9 are lost locally, or authorise an external recovery attempt first (other machine, backup, private remote, elevated restore-point inspection)? | accept / attempt recovery | Changes later estimates by an order of magnitude; also determines whether the recovered 36-test spec is a rebuild target or a merge target |
| **D2** | Is the product **engine + event log + interface**, or is the CLI the product and the Lab a demo? | inspect-first / CLI-first | Determines whether the event contract is core architecture or a side feature |
| **D3** | Approve the **event log as the single source of truth** (P1/P5), accepting that the UI may never compute progress or measurements itself | approve / propose alternative | This is the mechanism that prevents fabricated progress; retrofitting it later is expensive |
| **D4** | Approve the **vertical slice scope**: fixture-only, no new auditing capability | approve / require multi-viewport in slice 1 | Scope creep here reintroduces the config refactor before the contract is proven |
| **D5** | **Node/toolchain pin policy**: exact `24.22.3` vs an LTS range with a pinned lockfile; enforced by `.nvmrc`/CI rather than a unit test | exact / range | The suite currently fails on any other Node, so no green light is trustworthy |
| **D6** | Does **correction (`--apply`, writing source files)** remain in the product? | in / out of scope | Determines whether L3 exists at all and how much risk the product carries |
| **D7** | Is **replay/auditability** a first-class product feature (a recorded run you can review later) or only a dev tool? | feature / dev-only | Affects storage, privacy, retention and the UI's information architecture |
| **D8** | What is the **audience and deployment**: owner-only local tool, or shared for design-system owners? | local / shared | Determines auth, privacy and hosting decisions that are cheap now and expensive later |
| **D9** | Adopt the **golden-hash regression gate** as non-negotiable CI | yes / no | Without it, determinism claims are unenforceable |
| **D10** | Approve **repo hygiene** now (CI, licence, changelog, remove dead `.claude/launch.json`, quarantine the bundle) | now / later | Cheap now; every future audit otherwise re-discovers the same ambiguities |
| **D11** | Confirm that the **historical milestone sequence is reference material, not an obligation** | confirm | Prevents the next phase from inheriting M2→M9 ordering by default |

### Open questions that are not blocking but should be answered before the first real-site run

- Privacy/retention policy for screenshots and URLs (they can contain PII or tokens).
- Whether the Lab is allowed to open a real customer page at all during evaluation.
- Who signs rule catalogs, and whether an AI reviewer may substitute for a human (the M1–M4 rule was "human"; M6 relaxed it).

---

## 10. Summary of what this phase establishes

1. **The loss is confirmed and bounded.** The M2–M9 code does not exist on this machine in any recoverable form; only review logs survived. Local recovery is exhausted; external avenues remain untested and are decision D1.
2. **The foundation is real but narrow.** Twelve capabilities are verified by execution, including a bit-reproducible finding identity and evidence hash — worth more than the missing code, because they are the guarantees the Studio must not break.
3. **The blocking constraint is precisely located and small:** frozen config literals plus single-element destructuring. The measurement, selector, evidence and schema layers do not need replacing.
4. **The product architecture that makes an immersive interface honest is an event-driven projection** with four enforceable rules: emit inside the operation, derive progress from the declared plan, display only what the log contains, and require offline replay equality.
5. **The first step should be the smallest one that proves the contract** — the existing engine, unchanged, emitting real events into a local Lab — not a rebuild of eight milestones and not a decorative dashboard over static JSON.
