# Project Reality Audit — `uxui_auditor`

**Audit date:** 2026-12-11 (Asia/Bangkok)
**Auditor role:** Independent senior architect / product engineer / UX auditor
**Repository:** `D:\Projects\uxui_auditor` — `main` @ `570472f` ("first commit", 2026-12-11 13:36 +07:00)
**Scope of this audit:** the working tree, its git history and remotes, all documentation and milestone briefs, the executable behaviour of the code, and the artifacts the project has produced. Nothing in the project was refactored, redesigned, or "fixed".

---

## How to read this document

Every claim carries an evidence tag and, where it matters, a severity and confidence rating.

| Tag | Meaning |
| --- | --- |
| `[EXEC]` | I ran it in this session and observed the result. |
| `[CODE]` | Established by reading source code at the cited path/line. |
| `[DOC]` | Stated by project documentation; **not** independently confirmed. |
| `[REC]` | Recovered by me from the damaged `m4-cp9-review.bundle`; not present in the working tree. |
| `[UNV]` | Could not be verified with the evidence available. |

**Severity** — S1 Critical (blocks the product's purpose, or creates false confidence) · S2 High (a major stated capability is absent or structurally unreachable) · S3 Medium (significant quality, robustness or governance gap) · S4 Low (polish/maintenance).

**Confidence** — High (directly executed or read) · Medium (strong inference from code/config) · Low (inference from documentation only).

Two environment facts affected the audit and are disclosed up front:

1. **The vision-model quota was exhausted** (`429 … quota has been exhausted`). I therefore could **not** use an image model to interpret screenshots. All UX judgements below rest on DOM/CSS measurement in Chromium, the generated HTML source, and pixel files whose dimensions and hashes I computed directly. UX findings that would normally be confirmed by looking at a screenshot are marked accordingly.
2. **The pinned environment could not be reproduced as-is.** Node `24.22.3` (the pin in `package.json` / `.nvmrc`) is not installed; the machine has Node `26.12.1`. The pinned Chromium 1194 was missing and `npx playwright install` stalled at 0 MB, so I downloaded the exact pinned build (`chromium-headless-shell` 1194) directly and installed it into the Playwright cache. Chromium then reported exactly `141.0.7390.37`, matching the project's recorded evidence.

---

## 1. Executive summary

**The single most important finding: the repository contains only Milestone 1 of a much larger, documented programme. Everything the milestone briefs, the IDE launch configuration, and the recovered git bundle describe beyond M1 is absent from this checkout and, as far as I can determine on this machine, absent from disk.**

The code that is here is small (552 lines of TypeScript), honest, and — I verified this by execution — genuinely works. It loads a page in headless Chromium, measures the border-box height of elements matching a user-confirmed CSS selector, compares against a user-confirmed rule, produces a deterministic finding ID, captures a highlighted screenshot, writes `report.json` + `report.html`, and exits 0/1/2. I reproduced its published results bit-for-bit: the same finding ID (`f_167ef3ea78d9`), the same screenshot SHA-256 (`395473b2…`), byte-identical normalised JSON and pixel-diff 0 across three runs — and I reproduced the same finding on a **real external page** (Wikipedia), proving the engine is not fixture-bound.

But the project is not a UX/UI auditor in any broad sense. It audits **one** thing: the CSS `height` of elements matching **one** selector, in **one** viewport (`1280×800 @1x`, enforced as a literal), on **one** page, against **one** rule (`regular Input = 40px`). There is no multi-page auditing, no multi-viewport testing, no component classification, no CSS root-cause attribution, no fix generation, and no application at all.

**There is no web application, no dashboard, no live audit view, and no animation.** The only visual output is a static HTML file that renders **93 dotted-path fields** (`findings.0.ruleId`, `summary.checked`, `run.configSha256`, …) with **zero scripts, zero buttons, zero links and zero navigation**. It is a schema dump, not an experience. It is not "immersive" by any definition, and there is no motion to evaluate: `src/report.ts` contains no `transition`, no `@keyframes`, and no client-side code. The only occurrence of the word `animation` in the entire source is `animations: 'disabled'` — an instruction to *suppress* motion in screenshots for determinism `[CODE: src/evidence.ts:56]`.

The "Run page" that the milestones describe — the actual immersive interface with per-property sentences, box-model overlays, measurement lines, progress events and a fixes tab — is real in the **briefs**, and `.claude/launch.json` proves a UI server was once started from this project. But `.claude/launch.json` points at `C:\Users\phcar\project_uxui_auditor\.runtime\ui\scripts\ui-server.mjs` and `…\.runtime\m6\scripts\ui-server.mjs`; **that directory does not exist**, and a filesystem search found no `ui-server.mjs` anywhere on the machine `[EXEC]`.

Equally important: **the development history has been lost.** The repository has exactly one commit, created 2026-12-11, cloned from GitHub, whose remote also has only that commit. The commits that the project's own evidence cites as reviewed and signed off (`b6471865…` for M1, `23eeba4…` for M4, `b7e4adc…` for M3, `652ce89…` for M7) **do not exist** in this repository or on the remote `[EXEC]`. No reflog, no dangling objects, no stashes. The only surviving fragment of the later work is `m4-cp9-review.bundle`, which cannot be verified because its prerequisite commit is missing; I recovered 26 of its 33 objects by hand, and those recovered logs show the M4 reviewer marking **CP6 as FAIL and CP9 as FAIL**.

**Maturity: prototype / functional vertical slice.** Measured against the project's own M10 definition of "done" (six criteria), **0 are fully met and 1 is partially met**. This is not an Alpha of the product vision; it is a proof of concept for one measurement pipeline, executed to a genuinely high standard.

**What is valuable and should be preserved:** the measurement contract, the selector-identity guarantee, the evidence capture (SHA-256 + pre/post geometry assertions), the deterministic finding identity, the strict config parser, the separate independent probe, the JSON Schema, and the 0/1/2 exit-code discipline. Those are real assets and they are better than most projects of this size.

**The decision this audit forces:** the project's next direction cannot be chosen until one question is answered — *where did milestones 2 through 9 go?* Rebuilding eight milestones from briefs is a very different investment from recovering lost branches. Section 13 lists the open questions; Section 12 lays out the options with their trade-offs.

---

## 2. Original vision versus current reality

### 2.1 The documented product vision

The vision is not in the README; it is in `milestones/` (10 Thai-language briefs, 240.9 KB) and the plan document `milestones/แผน — ตรวจและแก้ได้ทุกส่วนของเว็บ (M6–M10).md` `[DOC]`.

The M1 brief is explicit that the *product* is a **deterministic design-system conformance checker**, not an AI reviewer:

- The only thing permitted to declare an element "wrong" is a **user-confirmed rule** in the config. The checker must never guess the expected value; "unsure = not a finding", recorded as `skipped` with a reason.
- Determinism is a hard requirement: three runs must produce byte-identical normalised JSON (excluding exactly `run.id`, `run.startedAt`, `run.durationMs`) and a **pixel diff of 0**.
- Findings must carry a stable identity derived from content, not time or order.
- Evidence must be independently reproducible by a reviewer who clones a pinned commit.

The plan document states the end state (M10) as six criteria:

1. Every visible element on every (page, viewport) pair is classified — component, general element, excluded with a reason, or not scanned with a reason.
2. Rules exist for every category: size, padding, border, radius, typography, colour, states, alignment, spacing, scale conformance.
3. Every defect has a cause: `file:line:column` of the winning CSS declaration, or a stated reason it cannot be found.
4. Every cause has a **tried fix** — validated in the browser, with no new defects, writable to file only on explicit user confirmation.
5. **A "Run page" shows every rule** — highlight boxes, measurement lines, and per-property sentences such as `"padding ซ้าย วัดได้ 12 px · เกณฑ์ 16 px · ขาด 4 px"`.
6. No regressions: configs v1–v5 still produce byte-identical normalised reports.

The roadmap: M2 real page → M3 multi-page + cross-page groups → M4 CSS root cause → M5 multi-viewport → M6 all components/properties (+ the Run page UI, branch `ui`) → M7 fixes and `--apply` → M8 states and colour → M9 layout and spacing → M10 whole-site scale + severity + baselines + parallelism.

**Audience:** the project owner, plus design-system/page owners who sign answer keys, plus an independent reviewer. By M10 it is meant to run against the owner's real site end-to-end.

**Explicitly out of scope in the briefs:** crawling, login pages, dark mode, iframes/shadow DOM, runtime CSS-in-JS, Tailwind, Figma comparison, and animation.

**Notable absence:** no brief anywhere specifies AI/LLM analysis inside the product. The engine is deterministic by design; AI agents appear only as *authors and reviewers* of the work.

### 2.2 What the repository actually is

| Aspect | Documented vision (M6–M10 plan) | Reality in this checkout | Evidence |
| --- | --- | --- | --- |
| Scope | Every visible element, 4 pages × 3 viewports | One page, one viewport, `input.text-input` only | `[CODE] src/browser.ts:38-41`, `src/config.ts:60-62` |
| Properties | ~16 longhands per element | `height` only | `[CODE] src/config.ts:81` |
| Components | Button/Input/Select/Textarea/Checkbox/Radio/Switch/Link + inference | `Input` / `regular`, literal | `[CODE] src/config.ts:76-77` |
| Root cause | `file:line:column` + cascade reasoning (CDP) | **Absent** — no `root-cause` module exists | `[CODE]`, file list |
| Fixes / `--apply` | `fixes.json`, patches, confirmed apply | **Absent** | `[CODE]` |
| Pages | 3–5 per run, per-page error isolation, `run.complete` | **Absent** — single URL | `[CODE] src/contracts.ts:18` |
| Viewports | 1–4 configured, per-pair contexts | **Absent** — 1280×800×1 hard literal | `[CODE] src/config.ts:60-62` |
| Readiness | `load` → fonts → `waitForSelector` → two stable rects 500 ms apart | **Absent** — `load` + fonts only | `[CODE] src/browser.ts:28-30` |
| UI | "Run page": overlays, measurement lines, progress stream, fixes tab | **Absent** — static field dump only | `[EXEC]` DOM measurement; `[CODE] src/report.ts` |
| Tests | 36 at M4, 141 at M7 `[REC]/[DOC]` | **11** | `[EXEC]` |
| Commits | Many, per milestone, reviewed at pinned revisions | **1** | `[EXEC]` |

### 2.3 Undocumented decisions and deviations

- **A hard reset of scope with no record.** The only commit is dated **2026-12-11**, three weeks after the last documented milestone activity (M4 review recovered at 2026-11-15; M7 evidence references 2026-11-22). The snapshot therefore postdates the work it omits. Nothing in the repo explains why.
- **The README speaks only of M1** (`README.md:1`), while the repository ships briefs for M1–M9 and a bundle named `m4-cp9-review`. A reader cannot tell from the README that M2–M9 are unimplemented.
- **`docs/backlog.md` is a forward-looking wish list** (`"Multiple pages and viewports, crawling, authentication …"`), which reads as if none of it had ever been built — consistent with the checkpoint, inconsistent with the recovered evidence that it *was* built `[REC]`.
- **`.claude/launch.json` is machine-specific configuration committed to the repo**, pointing at an absolute path outside any checkout and at a Node runtime (`node-v24.22.3-win-x64`) that is also ignored by `.gitignore` (`.runtime/`). The project's execution environment was never versioned.
- **"Normalised URL" is defined only as "hash stripped."** `docs/contract.md:7` says finding identity uses a normalised URL; `src/audit.ts:16-17` sets `url.hash = ''` and nothing else. Query strings survive, so tracking/session parameters will change finding IDs between runs. The decision is reasonable but undeclared, and it contradicts the word "normalised".
- **Governance drift across milestones.** The M4 brief demanded a reviewer "not Claude or Codex" plus a **human** DevTools inspection; the recovered sign-off is authored by an AI ("Antigravity Reviewer") and records that the human step was never performed `[REC]`. The M3 brief records closure "with exception" and no independent reviewer. M6 then relaxed the rule to "agent builds and reviews". The quality bar moved without a decision record.

---

## 3. Current architecture and system map

### 3.1 Physical structure

```
uxui_auditor/
├─ src/                 552 lines TypeScript (8 files)   ← the entire product
│   cli.ts       34   entry point, arg parsing, exit codes
│   config.ts    89   hand-written strict validator (no JSON Schema for config)
│   contracts.ts 86   types; the report data model
│   browser.ts   97   Chromium launch, page open, element measurement
│   selector.ts  46   unique-selector synthesis + identity assertion
│   evidence.ts  67   highlighted PNG capture, SHA-256
│   audit.ts     82   orchestration: measure → compare → capture → Report
│   report.ts   105   JSON + static HTML serialisation
├─ tests/               336 lines, 7 files, 11 tests
├─ fixtures/            307 lines: 6 static HTML pages + 1 CSS + server + probe
├─ scripts/             136 lines: verify-report, repeat, versions, with-fixture
├─ schemas/report.schema.json   JSON Schema 2020-12 for the report
├─ examples/report/     synthetic report used by the report tests
├─ evidence/m1/         90 files, 559 KB (CP0–CP7)
├─ milestones/          10 briefs, 240.9 KB (Thai)
├─ docs/                5 short docs, 66 lines
├─ .claude/launch.json  dangling IDE config → external .runtime
├─ m4-cp9-review.bundle 17,519 B, unverifiable
└─ m4-reviewer-clone/   empty, untracked
```

Dependencies: **Playwright 1.56.1 (pinned)** at runtime; `typescript`, `ajv`, `pngjs` as dev-only. No framework, no database, no service, no network listener except the test fixture server `[CODE: package.json:18-26]`.

### 3.2 Data flow (the only real workflow in the product)

```
config/m1.json ──► cli.ts ──► config.ts (strict validate; reject unknown fields)
                                  │
                                  ▼
                            browser.ts openPage
                      chromium.launch(headless)
                      context: viewport 1280×800 @1, locale en-US,
                               timezone UTC, colorScheme light,
                               reducedMotion reduce
                      goto(url, waitUntil:'load') · must be HTTP 2xx
                      await document.fonts.ready
                                  │
                                  ▼
                     browser.ts measureInputs
        querySelectorAll(components[0].match)
        per element: getBoundingClientRect + computedStyle
          skip if ancestor display:none → 'display-none'
          skip if visibility hidden/collapse → 'visibility-hidden'
          skip if width==0 || height==0      → 'zero-size'
          else actual = round(height, 2); status = |actual-40| > tolerance
                                  │
                                  ▼
                        selector.ts uniqueSelector
        #id → [data-testid] → tag[name] → nearest stable ancestor > nth-of-type…
        assertUniqueSelector (count===1 AND same node)
                                  │
                                  ▼
                   audit.ts compare + evidence.ts capture
        fail ⇒ id = 'f_' + sha256([ruleId, url-minus-hash, selector,
                                   [w,h,dpr]])[0:12]
               screenshot: full-page clip, element ± 24 CSS px,
                           baked 2px #bd1742 frame, animations disabled,
                           caret hidden; assert geometry unchanged
                                  │
                                  ▼
                     report.ts writeReport
          out/report.json  (schema v1, validated by schemas/report.schema.json)
          out/report.html  (every leaf value as <dt>/<dd> with data-field path)
                                  │
                                  ▼
              stdout: {"checked":2,"passed":1,"failed":1,"skipped":0}
              exit 0 = no findings · 1 = findings · 2 = any error
```

### 3.3 System boundaries

- **Input boundary:** one JSON config file (`--config`) and one HTTP(S) URL. No authentication, no storage state, no cookies, no headers, no user-agent override.
- **Output boundary:** a directory of files (`--out`). No server, no API, no database, no state carried between runs.
- **Isolation:** one browser, one context, one page per run; browser always closed in `finally`.
- **Determinism controls:** pinned Playwright/Chromium, pinned viewport, pinned locale/timezone/colour-scheme/reduced-motion, animations disabled in screenshots, caret hidden, fragment stripped from the identity URL.

### 3.4 Architectural inconsistencies

1. **`audit.ts` and `browser.ts` are written for N components but structurally handle 1.** Both destructure `const [component] = config.components` and `const [rule] = component.rules` (`src/audit.ts:14-15`, `src/browser.ts:39-41`). The validator enforces exactly one of each, so this is safe today but blocks every planned extension.
2. **The report model conflates transport and presentation.** `report.ts` derives the UI by flattening the JSON to dotted paths (`src/report.ts:26-32`). There is no presentation model, so the "UI" is a mirror of the wire format. Any schema growth automatically becomes more UI text.
3. **Config validation is hand-written and duplicated against the report's JSON Schema.** The report has a formal schema; the config does not — it has 89 lines of imperative checks with literal equality. Two different validation philosophies for two halves of the same contract.
4. **Evidence is an implicit mutable directory.** No manifest, no cleanup, no ownership. Reusing `--out` leaves orphaned PNGs (verified, see F-09).

---

## 4. Feature and capability inventory

Classification uses the taxonomy requested. "Verified" means I executed it this session.

| # | Capability | Classification | Evidence | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | Headless Chromium page load | **Fully functional** | `[EXEC]` fixture + Wikipedia | Rejects non-2xx with exit 2 |
| 4.2 | Deterministic page context (locale/TZ/scheme/motion) | **Fully functional** | `[CODE] src/browser.ts:19-26` | Good discipline |
| 4.3 | Element matching by CSS selector | **Fully functional** | `[EXEC]` probe | Invalid selector → clear error |
| 4.4 | Border-box height measurement | **Fully functional** | `[EXEC]` 38.00/40.00 px | 2-dp rounding |
| 4.5 | Hidden/zero-size skip with reason | **Fully functional** | `[EXEC]` `-hidden` fixture | 3 reasons only |
| 4.6 | Unique selector synthesis + identity assertion | **Fully functional** | `[EXEC]` tests | Ambiguity → exit 2, never a wrong finding |
| 4.7 | Highlighted screenshot evidence | **Fully functional** | `[EXEC]` 368×86 PNG, hash matches | Baked overlay, layout unchanged |
| 4.8 | Deterministic finding identity | **Fully functional** | `[EXEC]` `f_167ef3ea78d9` across runs and Node versions | Query string included (risk) |
| 4.9 | JSON report + schema | **Fully functional** | `[EXEC] verify-report` | Schema 2020-12, strict |
| 4.10 | Static HTML report | **Partially implemented** | `[EXEC]` 93 fields, 0 controls | Data dump; see §6 |
| 4.11 | Exit-code contract 0/1/2 | **Fully functional** | `[EXEC]` all paths | 404 → 2, ambiguity → 2 |
| 4.12 | Repeatability proof (`scripts/repeat.mjs`) | **Fully functional** | `[EXEC]` 3 runs, diff 0 | Excludes 3 time fields |
| 4.13 | Independent probe (`fixtures/probe.mjs`) | **Fully functional** | `[EXEC]` all 6 fixtures | Separate measurement path |
| 4.14 | Multi-page auditing | **Not implemented** | `[CODE]` | M3 capability, absent |
| 4.15 | Cross-page grouping (`g_…`) | **Not implemented** | `[CODE]` | M3 capability, absent |
| 4.16 | Per-page error isolation / `run.complete` | **Not implemented** | `[EXEC]` selector failure ⇒ no report at all | M3 capability, absent |
| 4.17 | Readiness / stability sampling | **Not implemented** | `[CODE] src/browser.ts:28-30` | M2 capability, absent |
| 4.18 | Candidate classification (input/textarea/select/roles) | **Not implemented** | `[CODE]` | M2 capability, absent |
| 4.19 | Occlusion detection (`elementFromPoint`) | **Not implemented** | `[CODE]` | M2 capability, absent |
| 4.20 | Page-version check | **Not implemented** | `[CODE]` | M2 capability, absent |
| 4.21 | CSS root-cause attribution | **Not implemented** | `[CODE]` no module | M4 capability, absent |
| 4.22 | Multi-viewport testing | **Not implemented** | `[CODE] src/config.ts:60-62` | M5; viewport is a *literal* |
| 4.23 | Component/property catalogs | **Not implemented** | `[CODE] src/config.ts:76-81` | M6; three literals |
| 4.24 | Fix generation / `--apply` | **Not implemented** | `[CODE]` | M7 capability, absent |
| 4.25 | States and colour / contrast | **Not implemented** | `[CODE]` | M8 capability, absent |
| 4.26 | Layout, spacing, touch targets | **Not implemented** | `[CODE]` | M9 capability, absent |
| 4.27 | Progress events / live execution view | **Not implemented** | `[EXEC]` one line at the end | M6 capability, absent |
| 4.28 | Run page UI (overlays, measurement lines) | **Absent** | `[EXEC]` path missing; no `ui-server.mjs` on disk | M6 capability, absent |
| 4.29 | Accessibility/usability evaluation | **Not implemented** | `[CODE]` | Not in any brief either |
| 4.30 | AI-assisted analysis | **Not implemented** | `[CODE]`/`[DOC]` | Deliberately excluded by design |
| 4.31 | `examples/report/report.json` | **Mock / synthetic** | `[CODE] examples/report/create-example.mjs` | Hand-authored fixture with fake `chromiumVersion`, fake selector `#input-38`; used by report tests. Legitimate as a fixture, but it is not evidence of a real audit. |
| 4.32 | `m4-cp9-review.bundle` | **Broken / disconnected** | `[EXEC]` `git bundle verify` fails | Missing prerequisite commit |
| 4.33 | `m4-reviewer-clone/` | **Obsolete / redundant** | `[EXEC]` empty directory | Leftover from the M4 review |
| 4.34 | `.claude/launch.json` | **Broken / disconnected** | `[EXEC]` target paths do not exist | Two of two configurations dead |
| 4.35 | M2–M9 source, staging pages, staging servers | **Absent from this checkout** | `[REC]`/`[DOC]` prove they existed | See §10, F-01 |

**Coverage summary (counts, not scores):** of the 35 rows — **12 fully functional** (4.1–4.9, 4.11–4.13), **1 partially implemented** (4.10), **1 mock/synthetic** (4.31), **3 broken or dead** (4.32–4.34), **16 not implemented** (4.14–4.27, 4.29, 4.30), **1 absent** (4.28, the UI), and **1 entire class absent from the checkout** (4.35, M2–M9 source and staging).

---

## 5. Actual end-to-end workflow

This is what really happens when a user runs the product today — verified by execution, not by reading the README.

**Step 1 — configure.** The user writes `config/m1.json`: a URL, a viewport, one component with a `match` selector and one rule. The parser rejects anything else: a second component, a second rule, viewport `1279`, property `width`, or an unknown key all fail with a field path and exit 2 `[CODE] src/config.ts:48-88`.

**Step 2 — start a target.** There is no crawling and no navigation; the URL must already be served. For the fixture: `npm run fixture` (port 4173) `[CODE] fixtures/server.mjs`. I used `scripts/with-fixture.mjs` to start and stop it automatically.

**Step 3 — run.** `node dist/cli.js`. Observed sequence: Chromium launch → context creation → `goto` with a 20 s timeout → `document.fonts.ready` → `querySelectorAll` → per-element geometry and computed style → uniqueness assertion for each match → comparison → screenshot per failure → JSON + HTML write → one-line summary to stdout → exit code `[EXEC]`.

**Step 4 — observe.** The user sees **nothing during execution**. The only console output is the final `{"checked":2,"passed":1,"failed":1,"skipped":0}`. There is no progress, no log, no partial result `[EXEC]`.

**Step 5 — inspect.** Open `out/report.html` from disk. The findings panel shows the highlighted crop and 30-ish dotted-path fields; the checks panel repeats the same fields for passing elements; run details hide behind a `<details>` toggle `[CODE] src/report.ts:83-90`.

**Step 6 — verify (optional).** `node scripts/verify-report.mjs out` re-validates the schema, re-opens the HTML offline with all `http(s)` requests aborted, compares all 93 fields against the JSON, and checks each PNG's SHA-256 and natural dimensions `[EXEC]`.

**Measured cost:** 334 ms for the two-element fixture audit including browser launch; 698–2 636 ms for a real remote page; 14.8 s for the full test suite on this machine (the project's own logs recorded 127 s and 432 s on older hardware).

**What the workflow does *not* do** (all verified absent): no retry, no timeout configuration, no partial report on error, no page-state setup, no authentication, no exclusion list, no severity, no grouping, no cause, no fix, no comparison to a previous run, no concurrency, no machine-readable progress, no exit reason code beyond 0/1/2.

**Failure behaviour (all `[EXEC]`):**

| Situation | Observed | Correct per contract? |
| --- | --- | --- |
| Config missing | `ENOENT … open '…nope.json'`, exit 2 | Yes |
| Malformed config | `$: expected valid JSON`, exit 2 | Yes |
| Invalid viewport | `viewport.width: expected 1280`, exit 2 | Yes |
| Target 404 | `Page load failed: HTTP 404`, exit 2 | Yes |
| Selector becomes ambiguous | `#unstable matched 2 elements`, exit 2, **no `report.json` written** | Yes for M1; the absence of a partial report is the gap M3 was meant to close |
| Unknown CLI flag | `Unknown option '--help'`, exit 2 | Acceptable; there is no `--help` |

---

## 6. UX/UI and immersive experience assessment

### 6.1 The premise correction

The brief for this audit asks whether the experience "feels alive, coherent and continuous rather than a collection of static dashboards", and whether animations "represent actual system events or merely decorative activity". **The honest answer to both is that there is no experience to assess in those terms.** The project currently produces one static document. There is no animation, decorative or otherwise. That is not a failure of craft — it is a scope fact that must be stated plainly before any UX roadmap is drawn.

### 6.2 What the only user-facing artifact actually is

Measured in Chromium at 1280×800 `[EXEC]`:

| Property | Measured value |
| --- | --- |
| Title | `UX/UI audit report` |
| Scripts | **0** |
| Buttons / links / inputs / nav / canvas / svg / table | **0 / 0 / 0 / 0 / 0 / 0 / 0** |
| ARIA landmarks (`main, header, footer, nav, aside`) | **0** |
| `aria-live` regions | 0 |
| Data fields rendered as `<dt>/<dd>` | **93** |
| Images | 1 (368×86 finding crop) |
| Text length | 2 965 characters |
| Document height at 1280px wide | 2 425 px (≈3 screens) |
| Headings | 1 × h1, 5 × h2, 2 × h3 |
| Fonts | body 14px, h1 28px, `dt` 12px, `dd` 14px monospace |
| Horizontal overflow @375 / @768 / @1440 | none / none / none |

The first screen reads, literally:

> `UX/UI audit report` · `Schema` · `schemaVersion` · `1` · `Summary` · `summary.checked` · `2` · `summary.passed` · `1` · `summary.failed` · `1` · `summary.skipped` · `0` · `Findings (1)` · `Input · regular · height` · `Screenshot · screenshots/f_167ef3ea78d9.png` · `findings.0.ruleId` · `input.regular.height` · …

This is a **schema serialisation with headings**, produced by `flattenFields()` (`src/report.ts:26-32`). The information architecture is the JSON pointer namespace. A reader who does not already know the data model cannot answer the questions the brief demands: *what happened, why, and what next?*

### 6.3 Criterion-by-criterion assessment

| Criterion | Finding | Severity | Confidence |
| --- | --- | --- | --- |
| **Visual hierarchy** | Headings exist and the finding card has a coloured left border (red/green/amber by status `src/report.ts:69-73`), but hierarchy is inherited from the schema, not designed. The most important fact — "1 of 2 inputs is 2 px too short" — is never written as a sentence. | S2 | High `[EXEC]` |
| **Readability** | Legibility is fine: contrast of `dt` `#667085` on white computes to **4.97:1** (AA pass for normal text); body `#172033` on `#f3f5f9` computes to **14.9:1**. Monospace values are appropriate for machine data. The problem is volume, not legibility. | — | High `[EXEC]`/`[CODE]` |
| **Interaction design & navigation** | None. Zero interactive elements. No filters, no sorting, no expansion of a finding, no per-element focus, no way to jump from a finding to the element in the page. The single `<details>` (run metadata) is the only affordance. | S2 | High `[EXEC]` |
| **Motion continuity & meaningful transitions** | None exist. `src/report.ts` contains no `transition`, no `@keyframes`, no script. Not even a hover state. | S2 | High `[CODE]` |
| **Real-time visibility of audit execution** | None. One JSON line at the end `[EXEC]`. The M6 brief specifies `--progress` events consumed by a Run page; neither the flag nor the stream exists here. | S2 | High |
| **Progress transparency & causal relationships** | The report shows *that* an element is 38 px and *that* 40 px was expected. It does not show *why* (no cause), *where in CSS* (no source), or *what to do* (no fix). The causal chain stops at the number. | S1 | High `[CODE]` |
| **Responsive viewport transitions** | The report itself is responsive — no overflow at 375/768/1440 due to `grid-template-columns: repeat(auto-fit, minmax(260px,1fr))` `[EXEC]`. But the *product* has no viewport testing: the audit viewport is a literal constant, so "responsive viewport transitions" as a product capability does not exist. | S2 | High |
| **Element inspection & visual evidence** | A real, correct cropped screenshot with a baked 2px frame exists and is verified (368×86, `highlightRect` (24,24,320,38), pre/post geometry identical) `[EXEC]`. But it is a flat image: no zoom, no box model, no measurement lines, no DOM path exploration, no live re-measure. | S3 | High |
| **Feedback / loading / error / completion states** | Static file: no loading state, no error state, no completion state. Errors exist only as process exit codes and a stderr line. | S3 | High |
| **Visual consistency / design-system maturity** | The report's own CSS is a single inline block with ad-hoc values (`#d64545`, `#25835b`, `#9a6b13`, `12px`, `18px`). There is no token layer, no component library, no shared stylesheet. It is internally consistent but immature. | S4 | High `[CODE]` |
| **"Feels alive, coherent, continuous"** | No. It is a static, single-shot artifact. Coherence is high *as machine output*; as an experience it is inert. | S2 | High `[EXEC]` |
| **Animations represent real events?** | There are no animations at all. The only animation-related code **disables** animation (`animations:'disabled'`) so screenshots are deterministic `[CODE] src/evidence.ts:56`. If motion is added later, the determinism contract means it must never affect screenshots. | — | High |

### 6.4 What the screenshots can and cannot tell us

I generated `out/audit/report-page.png` (151,480 B, full-page, 1280 px wide) with `scripts/verify-report.mjs` `[EXEC]`. The vision model was unavailable (quota exhausted), so I did **not** visually interpret it. Its existence, dimensions and the DOM metrics above are the evidence. Anyone reviewing the visual impression should open `out/audit/report.html` or that PNG directly.

The finding crop itself I could verify numerically: 368×86 px = element 320×38 + 24 px padding on each side, with the `#bd1742` frame occupying exactly `highlightRect`, and >1 000 frame pixels `[CODE] tests/evidence.test.mjs:31-47` `[EXEC]`.

### 6.5 UX verdict

The artifact is **truthful but uncommunicative**. For its current audience — an engineer debugging a fixture — it is adequate and its verifiability is excellent. For the stated product audience (a design-system owner who must understand what is wrong, why, and what to do next), it fails at the first question and cannot answer questions two and three at all. The immersive experience described in the briefs is not a refinement of this artifact; it is a different product layer that has never been built in this repository.

---

## 7. Core audit engine assessment

Tracing the complete workflow from input to result, item by item, against the brief's checklist:

| Investigated capability | Implemented? | Detail | Evidence |
| --- | --- | --- | --- |
| Website/application inspection | **Partial** | Loads any HTTP(S) URL in Chromium and inspects the live DOM. No crawling, no navigation, no auth, no SPA readiness. | `[EXEC]` Wikipedia audit |
| Browser automation & rendering | **Yes** | Playwright 1.56.1 / Chromium 141.0.7390.37, headless shell, one context per run. | `[EXEC]` |
| Responsive viewport testing | **No** | Viewport is a literal: `1280`, `800`, `1` are enforced by equality; any other value is a config error. | `[CODE] src/config.ts:60-62` |
| DOM analysis | **Partial** | `getBoundingClientRect().height` + `getComputedStyle` for `display`/`visibility` only. No box model, no cascade, no inheritance. | `[CODE] src/browser.ts:54-80` |
| Visual element analysis | **No** | No pixels are analysed. Screenshots are captured, never interpreted. | `[CODE]` |
| Accessibility/usability evaluation | **No** | Nothing. Also absent from all briefs. | `[CODE]`/`[DOC]` |
| Visual evidence collection | **Yes** | Deterministic cropped PNG with baked frame, SHA-256, pre/post geometry assertion. | `[EXEC]` |
| AI-assisted analysis | **No** | Deliberately excluded: rules are user-confirmed only. | `[CODE]`/`[DOC]` |
| Finding accuracy | **Verified for the narrow rule** | Independent probe agrees on all 6 fixtures; mutation matrix (38/39/40/41/32/hidden) matches documentation exactly. | `[EXEC]` |
| Reproducibility | **Verified** | 3 runs: byte-identical normalised JSON, pixel diff 0, identical ID. Same ID reproduced on a *different Node major* and on a real remote page. | `[EXEC]` |
| Report generation | **Partial** | Complete, schema-valid, offline-safe; presentation is a field dump; no recommendations. | `[EXEC]` |
| Execution lifecycle & state sync | **Minimal** | Linear, single-shot, no state machine, no resumability, no partial results. | `[CODE]` |
| Error recovery | **Partial** | Every error is fatal with exit 2 and no report. Ambiguity is detected rather than guessed (good), but there is no isolation or retry. | `[EXEC]` |
| Incomplete-audit handling | **No** | No concept of an incomplete run; `run.complete` does not exist in schema v1. | `[CODE]` |

### 7.1 Accuracy assessment

I independently confirmed every published M1 number rather than trusting the docs `[EXEC]`:

| Fixture | Documented | Observed by probe | Observed by audit | Exit |
| --- | --- | --- | --- | --- |
| `input-height.html` | 38 / 40 px, 1 fail | 38.00 / 40.00 | same | 1 |
| `input-height-40.html` | 40 / 40, no finding | 40.00 / 40.00 | same | 0 |
| `input-height-39.html` | 39 / 40, 1 fail | 39.00 / 40.00 | same | 1 |
| `input-height-41.html` | 41 / 40, 1 fail | 41.00 / 40.00 | same | 1 |
| `input-height-hidden.html` | + `display:none` skipped | 0.00, `display=none` | same, reason `display-none` | 1 |
| `input-height-compact.html` | 32 px excluded by matcher | 32.00, `regular=false` | 2 checked only | 1 |

The measurement is exact, and the matcher/exclusion behaviour is exactly as documented. **No false positive or false negative was observed within scope.** The caveat is that the scope is two elements on a hand-built page.

### 7.2 The real-world test I added

Because the brief asks whether the engine works beyond its fixtures, I audited `https://en.wikipedia.org/wiki/Main_Page` with `match: "input#searchInput"` and the same 40 px rule `[EXEC]`:

```
{"checked":1,"passed":0,"failed":1,"skipped":0}   exit 1
id=f_e687154c0881  actual=32  selector=#searchInput  matchCount=1
elementRect=404.296875x32@(266,17)
```

Three consecutive runs produced the identical ID, value, rect and screenshot hash. So the pipeline is robust on a real site. **But it also demonstrates the product-level risk in F-18:** with no notion of which design system a page belongs to, the tool will confidently report "Input regular should be 40 px" against any page on the internet and call a 32 px Wikipedia search box a defect. Correct by rule, meaningless by product.

---

## 8. Technical debt and architectural risks

Ordered by how much they constrain the roadmap. Each finding states evidence, severity, impact and confidence.

### F-01 — The repository contains only Milestone 1; M2–M9 are absent
- **Evidence:** the entire `src/` tree is 552 lines and implements one component/one property/one page/one viewport `[CODE]`; no `root-cause`, no `group`, no `fix`, no `catalog`, no `readiness`, no `pages` module exists. The briefs describe them in detail `[DOC]`. Recovered evidence proves an M4-era build with 4 pages, 6 causes, 7 groups and 36 tests existed `[REC]`.
- **Severity:** S1. **Impact:** the gap between what the project *is* and what it *claims/plans* is eight milestones. Every roadmap conversation that assumes the advanced system exists is built on a false premise. **Confidence:** High.

### F-02 — The referenced UI is missing from the machine
- **Evidence:** `.claude/launch.json` defines `run-page` (`…\.runtime\ui\scripts\ui-server.mjs`, port 4310) and `run-page-m6` (`…\.runtime\m6\scripts\ui-server.mjs`, port 4320). `C:\Users\phcar\project_uxui_auditor` **does not exist**; a recursive filesystem search for `ui-server.mjs` found nothing `[EXEC]`.
- **Severity:** S1. **Impact:** the "Run page" — the only part of the vision that could be called an immersive experience — cannot be demonstrated, inspected, or evaluated. If it exists elsewhere, this machine cannot see it. **Confidence:** High.

### F-03 — No interactive UI exists; the report is a schema dump
- **Evidence:** 0 scripts, 0 controls, 0 landmarks, 93 dotted-path fields, 2 425 px tall for a single-finding report `[EXEC]`; `flattenFields()` is the whole presentation layer `[CODE] src/report.ts:26-32`.
- **Severity:** S2. **Impact:** the UX vision has no foothold in the current code; any attempt to "polish the UI" would be building a new application, not improving this one. **Confidence:** High.

### F-04 — Development history is destroyed; reviewed revisions cannot be checked out
- **Evidence:** one commit; `git rev-list --count HEAD` = 1; 1 commit object, 0 dangling, reflog shows only the clone; `git ls-remote origin` returns one branch at the same hash; the commits cited by the project's own evidence (`b6471865…`, `23eeba4…`, `b7e4adc…`, `652ce89…`) are absent `[EXEC]`.
- **Severity:** S1. **Impact:** no audit trail, no bisect, no rollback, and every prior review sign-off is now unverifiable. Provenance of the current files is unknown — they may or may not equal the reviewed revision. **Confidence:** High.

### F-05 — The M4 review bundle is unverifiable and mostly unrecoverable
- **Evidence:** `git bundle verify` → *"Repository lacks these prerequisite commits: 23eeba4…"*; header declares prerequisite `23eeba4` and ref `m4-cp9-review` → `a0ea05c`; pack holds 33 objects; `unpack-objects -r` recovered 26 blobs, 3 trees, 1 commit, and 3 trees were lost to unresolved deltas `[EXEC]`.
- **Severity:** S2. **Impact:** the only surviving link to the later system is a broken artifact. It should be preserved for forensics but must not be treated as evidence of a working state. **Confidence:** High.

### F-06 — The engine is structurally single-case and the config is literal-locked
- **Evidence:** `literal(viewport.width,'viewport.width',1280)`, `800`, `1`; `component:'Input'`, `size:'regular'`, `property:'height'`; `single()` requires arrays of length exactly 1; `audit.ts` and `browser.ts` destructure `[0]` `[CODE] src/config.ts:19-26,60-86; src/audit.ts:14-15; src/browser.ts:39-41`.
- **Severity:** S2. **Impact:** *root cause* of the roadmap blockage. Multi-viewport, multi-component, multi-page and multi-rule are not enhancements to this model — they require replacing the config contract, the measurement loop and the report schema. Any estimate that assumes "just add a loop" is wrong. **Confidence:** High.

### F-07 — No readiness or stability detection
- **Evidence:** `openPage` waits `load` + `document.fonts.ready` and nothing else `[CODE] src/browser.ts:28-30`. The M2 brief's contract (two rect samples 500 ms apart, `stableForMs`, page-version assertion) is absent.
- **Severity:** S2. **Impact:** on SPA/late-loading pages the measurement can race layout; results would be irreproducible. Empirically fine on the fixture and on Wikipedia, so this is a latent risk, not an observed failure. **Confidence:** Medium-High.

### F-08 — The quality gate cannot run as documented on a normal machine
- **Evidence:** `environment.test.mjs:12` asserts `process.versions.node === '24.22.3'`. On Node 26.12.1 the suite is **10/11** `[EXEC]`. The pinned runtime the project used (`…\.runtime\node-v24.22.3-win-x64`) is gone and `.runtime/` is gitignored `[EXEC]`.
- **Severity:** S2. **Impact:** `npm test` fails for any new contributor or CI runner, which will be read as "the project is broken". The pin protects determinism but is enforced in the wrong layer (a unit test rather than the toolchain). **Confidence:** High.

### F-09 — Stale evidence accumulates in reused output directories
- **Evidence:** run A (1 finding) then run B (0 findings) into the same `--out`; `f_167ef3ea78d9.png` survives; `verify-report` still passes because it only checks referenced files `[EXEC]`.
- **Severity:** S3. **Impact:** an orphaned screenshot in an evidence folder can be mistaken for current evidence. The README's mitigation ("use a fresh output directory") is advice, not enforcement. **Confidence:** High.

### F-10 — No CI, linting, formatting, licence or changelog
- **Evidence:** no `.github/`, no `Dockerfile`, no ESLint/Prettier/EditorConfig, no `LICENSE`, no `CHANGELOG.md` `[EXEC]`.
- **Severity:** S3. **Impact:** regressions are caught only if someone runs the suite locally; the project cannot be safely open-sourced or adopted without a licence; style drift is unchecked. **Confidence:** High.

### F-11 — Evidence volume overstates demonstrated breadth
- **Evidence:** 90 files / 559 KB under `evidence/m1`, of which 46 are logs and 11 are PNGs — but the 11 PNGs have only **2 distinct hashes** (9 identical copies of one 1.5 KB image) `[EXEC]`.
- **Severity:** S3. **Impact:** the appearance of a deep evidence base comes from repeating one two-element audit across eight checkpoints. The repetition is *legitimate* as determinism proof; it is misleading if read as coverage. **Confidence:** High.

### F-12 — Governance contradictions in the review trail
- **Evidence:** `evidence/m1/CP7/opus-closure.md` signs M1 closed but states it could not access the brief documents and asks the user to edit the status table manually `[CODE]`. Recovered `reviewer-sign-off.md` records **CP6 FAIL** and **CP9 FAIL** for M4, with the human DevTools inspection left unsigned, and the reviewer is an AI (`Antigravity Reviewer`) `[REC]`. The M3 brief records CP9 closed "with exception" and no independent reviewer `[DOC]`.
- **Severity:** S2. **Impact:** the project's own definition of done (independent, human-verifiable reproduction) was not consistently met, yet milestones were declared closed. Future "it's done" claims cannot be taken at face value. **Confidence:** High for the recorded facts; Medium for how to weight them.

### F-13 — Arbitrary URL fetch with no allowlist or privacy controls
- **Evidence:** `httpUrl()` accepts any HTTP(S) URL, including loopback and link-local ranges; no allowlist; screenshots and full URLs are written unredacted to disk; the report folder has no access control `[CODE] src/config.ts:40-46`.
- **Severity:** S3 (S2 if used against production systems containing PII). **Impact:** SSRF-style access to internal endpoints, and evidence folders that may contain customer data or tokens in query strings. **Confidence:** High (mechanism), Medium (real-world impact).

### F-14 — Thin observability
- **Evidence:** one `console.log(JSON.stringify(report.summary))`; errors are raw `error.message` on stderr; no run log, no structured events, no metrics, no progress `[CODE] src/cli.ts:25,31-33`.
- **Severity:** S3. **Impact:** a failed audit in CI gives one line; diagnosing a flaky real-page audit requires re-running with ad-hoc instrumentation. **Confidence:** High.

### F-15 — Volatile query strings change finding identity
- **Evidence:** identity = `sha256([ruleId, url, selector, [w,h,dpr]])`, with only `url.hash` cleared `[CODE] src/audit.ts:16-17,53-55`; `docs/contract.md:7` calls this a "normalised URL".
- **Severity:** S3. **Impact:** tracking/session parameters make the same defect change ID between runs, breaking cross-run comparison and future baselines. **Confidence:** High.

### F-16 — No error isolation; one failure destroys the whole run
- **Evidence:** a selector-ambiguity failure produced **no `report.json`** `[EXEC]` (asserted by `tests/cli.test.mjs:93`); `capture()` throws for elements outside document bounds, aborting the run `[CODE] src/evidence.ts:23-25`.
- **Severity:** S3. **Impact:** on a multi-element real page, one pathological element loses every other result. The `run.complete` mechanism designed for this (M3) is absent. **Confidence:** High.

### F-17 — Redundant browser round-trip on every failure
- **Evidence:** `assertUniqueSelector` is called twice for failing elements — once in the verification loop (`src/audit.ts:23`) and again immediately before capture (`src/audit.ts:56`).
- **Severity:** S4. **Impact:** negligible performance cost; it signals uncertainty about the invariant at the exact place where the code should be most confident. **Confidence:** High.

### F-18 — Rules are context-free, so "findings" can be arbitrary
- **Evidence:** demonstrated on Wikipedia: a 32 px search input was reported as a defect against a "regular Input = 40 px" rule `[EXEC]`. Nothing binds a rule to a design system, a page, a component class or a version.
- **Severity:** S3 (product risk; it is by design in M1). **Impact:** at scale this is a false-positive generator and will destroy trust the first time it is pointed at a site it was not configured for. **Confidence:** High.

### F-19 — Documentation does not state the project's actual state
- **Evidence:** `README.md:1` says "Milestone 1"; nothing states that M2–M9 are unimplemented, that the UI is absent, or that the bundle is broken. `docs/backlog.md` reads as a to-do list for work that (per `[REC]`) was already built once `[DOC]`.
- **Severity:** S3. **Impact:** this is the mechanism by which the project's own stakeholders over-estimate its maturity — the exact failure the audit exists to correct. **Confidence:** High.

### F-20 — One moderate dependency advisory
- **Evidence:** `npm audit` → 1 moderate: *"ajv has ReDoS when using `$data` option"* `[EXEC]`. `ajv` is a devDependency; `$data` is not used by `verify-report.mjs` or the tests.
- **Severity:** S4. **Impact:** nil in practice today; will become relevant if `ajv` moves into the runtime path. **Confidence:** High.

### F-21 — Duplicated validation philosophy for config vs report
- **Evidence:** the report has a formal JSON Schema (`schemas/report.schema.json`, 131 lines) and is validated with `ajv`; the config is validated by 89 lines of imperative literals with no schema file `[CODE]`.
- **Severity:** S4 (architectural consistency). **Impact:** config evolution (the very thing F-06 requires) has no declarative contract to evolve, and no external tool can validate a config.
- **Confidence:** High.

### 8.1 Root causes, not symptoms

| Symptom | Root cause |
| --- | --- |
| No multi-viewport / multi-component / multi-page | The config validator was written to *prove* M1 determinism by freezing values as literals. That was correct for M1 and is now the ceiling. |
| UI feels like a debug dump | The presentation layer is generated from the wire schema (`flattenFields`). There is no presentation model, so there is nothing to design against. |
| M2–M9 missing | Work happened on branches (`m1-review`, `m2`…`m7`, `ui`) that were never merged or pushed; the published repository was re-initialised from an M1 snapshot. No merge/archive policy existed. |
| Test suite fails on a normal machine | Determinism was enforced by a unit-test assertion on the Node version instead of by the toolchain (`.nvmrc` + CI + `engines` with `engine-strict`). |
| Evidence folder can contain stale images | The output directory is implicit mutable state with no manifest or cleanup step. |

---

## 9. Verified strengths and reusable assets

These are real and should not be thrown away by any future direction.

| # | Asset | Why it matters | Evidence |
| --- | --- | --- | --- |
| 9.1 | **Deterministic measurement pipeline** | Reproduced the exact published finding ID and screenshot SHA-256 on a different Node major and a different run date. Repeat proof: normalised JSON byte diff 0, pixel diff 0 across 3 runs. | `[EXEC]` |
| 9.2 | **Finding identity design** | Content-addressed (`ruleId`, URL, selector, viewport) so IDs are stable across time and order and independent of machine speed. This is the single best idea in the codebase. | `[CODE] src/audit.ts:53-55` |
| 9.3 | **Selector identity guarantee** | Tries `#id` → `[data-testid]` → `tag[name]` → nearest-anchored `nth-of-type` path, then *asserts* count===1 **and** node identity before and after use. Ambiguity becomes exit 2, never a silently misattributed finding. | `[CODE] src/selector.ts`, `[EXEC]` tests |
| 9.4 | **Evidence capture discipline** | Bakes the highlight into the PNG, clips with deterministic 24 px padding, disables animations, hides carets, and re-measures geometry before/after to prove the overlay did not perturb layout. | `[CODE] src/evidence.ts:28-60`, `[EXEC]` 368×86 |
| 9.5 | **Independent probe** | `fixtures/probe.mjs` measures with its own code path and asserts expected values, so the tested implementation is not the only witness to its own correctness. | `[EXEC]` all 6 fixtures |
| 9.6 | **Report schema + round-trip test** | JSON Schema 2020-12, offline HTML round-trip asserting **every** field, negative test that rejects an altered report. | `[EXEC] verify-report` |
| 9.7 | **Exit-code discipline** | 0 / 1 / 2, uniformly applied; documented and verified on every failure path. | `[EXEC]` |
| 9.8 | **Strict, honest config parser** | Rejects unknown fields with a precise field path before launching a browser; refuses `file://`, credentials in URLs, and any non-literal M1 value. | `[CODE] src/config.ts` |
| 9.9 | **Determinism-oriented browser context** | `locale en-US`, `timezone UTC`, `colorScheme light`, `reducedMotion reduce`, fixed viewport/DPR. Most tools forget these. | `[CODE] src/browser.ts:19-26` |
| 9.10 | **Provenance in the report** | `toolVersion`, `nodeVersion`, `playwrightVersion`, `chromiumVersion`, `configSha256` recorded per run. | `[EXEC] report.json` |
| 9.11 | **Small, readable, typed code** | 552 lines of strict TypeScript, one runtime dependency, no framework. Easy to reason about and to port. | `[CODE]` |
| 9.12 | **Mutation fixtures + documented matrix** | Six targeted fixture variants covering under/over/equal/hidden/excluded, each with a documented expected outcome. | `[EXEC]` |

**Also worth preserving, as specification rather than code:** the ten milestone briefs. They are unusually precise (exact tolerances, exact counts, exact evidence commands, explicit non-goals) and constitute a genuine, reusable product specification for eight milestones.

---

## 10. Broken, missing, simulated, and unverified functionality

### 10.1 Broken or disconnected

| Item | What is wrong | Evidence |
| --- | --- | --- |
| `.claude/launch.json` | Both configurations point at `C:\Users\phcar\project_uxui_auditor\.runtime\…` — a directory that does not exist on this machine. | `[EXEC]` |
| `m4-cp9-review.bundle` | Prerequisite commit missing; `git bundle verify` fails; 7 of 33 objects unrecoverable. | `[EXEC]` |
| `m4-reviewer-clone/` | Empty untracked directory, left over from an abandoned review flow. | `[EXEC]` |
| `npm test` as documented | Fails on any Node ≠ 24.22.3 (10/11 here). | `[EXEC]` |
| `--out` reuse | Leaves orphaned screenshots. | `[EXEC]` |

### 10.2 Missing relative to the documented plan

Multi-page auditing · cross-page grouping · per-page error isolation · `run.complete` · readiness/stability sampling · page-version assertion · candidate classification · occlusion detection · exclude lists · CSS root-cause attribution · multi-viewport · component/property catalogs · consistency/warning mode · fix generation · `--apply` · states and colour/contrast · layout/spacing/touch targets · severity levels · baseline comparison · parallelism · progress events · the **Run page** UI · `ui-acceptance` suite · all M2–M9 staging sites and servers (ports 4176/4177/4178/4180/4182) · all `evidence/m2`…`evidence/m7` directories.

### 10.3 Simulated or synthetic

| Item | Nature | Risk |
| --- | --- | --- |
| `examples/report/report.json` | Hand-authored by `create-example.mjs`: fabricated run ID, `chromiumVersion: "example-chromium-version"`, selector `#input-38`, synthetic screenshot. | Correct as a schema fixture; must never be cited as audit evidence. |
| `evidence/m1/CP5/report.html` / `report.json` | Genuine output of a real run at the time — but its `nodeVersion` (24.22.3) and machine cannot be recreated from the repo. | Historical, not reproducible. |

**Nothing in `src/` is mocked or simulated.** The measurement is real measurement. This is worth stating clearly: the project does not pretend to work; it genuinely works, on a narrow scope.

### 10.4 Unverified (and why)

| Claim | Why unverified |
| --- | --- |
| M1 was independently reviewed and closed at `b6471865…` | That commit does not exist; cannot check out, cannot re-run. `[UNV]` |
| M3 was built (4 staging pages, groups, 5 findings in 3 groups) at `b7e4adc…` | Commit absent; only the brief describes it. `[UNV]` |
| M4 root cause worked (6 causes, 7 groups, 9 findings; 1814 HTML fields) | Recovered logs report it `[REC]`, but the code, the staging site and the report do not exist here; the recovered sign-off also marks CP6/CP9 FAIL. `[UNV]` |
| M6/M7 reached 85–97 findings and 141 passing tests at `652ce89…` | Commit absent; only brief text. `[UNV]` |
| A "Run page" UI ever rendered, with overlays and measurement lines | No code, no screenshot, no server on this machine; only briefs and a dangling launch config. `[UNV]` |
| The current `main` snapshot equals any previously reviewed revision | No shared history to compare against. `[UNV]` |
| Visual quality of the report page | Vision model unavailable (quota); only DOM metrics measured. `[UNV]` |

---

## 11. Current product maturity

### 11.1 Method (stated, so it can be challenged)

Rather than inventing a percentage, I scored the project against **the project's own M10 definition of done** (six criteria, quoted in §2.1) and against the ten capability areas this audit was asked to trace (§7). Each criterion is marked Met / Partial / Not met on evidence. No weighting is applied.

### 11.2 Scorecard against the project's own definition of done

| # | M10 criterion | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Every visible element classified, every page × viewport | **Not met** | Only `input.text-input` is ever considered `[CODE]` |
| 2 | Rules for every category (size, padding, colour, states, spacing…) | **Not met** | `height` only `[CODE] src/config.ts:81` |
| 3 | Every defect has a cause (`file:line:column` or a reason) | **Not met** | No root-cause module `[CODE]` |
| 4 | Every cause has a tried fix, apply on confirmation | **Not met** | No fix/apply code `[CODE]` |
| 5 | A Run page showing every rule | **Not met** | No UI; dangling launch config `[EXEC]` |
| 6 | No regressions; v1 reports byte-identical | **Partial** | v1 repeat determinism verified; no v2–v5 generations exist to regress `[EXEC]` |

**Result: 0 fully met, 1 partially met, 5 not met** — by the project's own standard, the product vision is unstarted beyond its first slice.

### 11.3 Scorecard against the audited capability areas

| Area | Status |
| --- | --- |
| Website/application inspection | Partial (single page) |
| Browser automation & rendering | Implemented |
| Responsive viewport testing | Not implemented |
| DOM & visual element analysis | Partial (one property) |
| Accessibility & usability evaluation | Not implemented |
| Visual evidence collection | Implemented and verified |
| AI-assisted analysis | Not implemented (by design) |
| Finding accuracy & reproducibility | Implemented and verified **within scope** |
| Report generation & recommendations | Partial (no recommendations) |
| Execution lifecycle & state synchronization | Minimal |
| Error recovery & incomplete-audit handling | Partial (fail-closed, no isolation) |

**8 of 11 areas are not implemented or only partially implemented** (3 not implemented: viewport testing, accessibility evaluation, AI analysis — the last by design; 5 partial or minimal: inspection, DOM analysis, reporting, lifecycle, error recovery). **3 are complete and verified:** browser automation, visual evidence collection, and finding accuracy/reproducibility.

### 11.4 Classification

Using the requested taxonomy — *Concept · Prototype · Proof of concept · Functional MVP · Alpha · Beta · Production-ready* — with the two readings of "product" made explicit:

- **As a product against its own vision (M1–M10): Prototype.** One vertical slice is real; the defining capabilities (cause, fix, multi-page, multi-viewport, UI) do not exist here.
- **As a narrow tool ("deterministic input-height conformance check for one page"): Functional MVP, close to Alpha.** It does one job correctly, deterministically and with verifiable evidence; it fails the Alpha bar only because its quality gate cannot run on a normal machine (F-08) and it has no CI (F-10).

It is **not** Alpha, Beta or Production-ready for the intended product, because:
- the UI it is supposed to deliver does not exist here (F-02, F-03);
- its central value proposition — *explaining and fixing* defects — is absent (F-01);
- its history and prior reviews are unverifiable (F-04, F-12);
- it cannot be installed and validated by a new contributor without archaeology (F-08).

**Overall: Prototype / proof of concept of the measurement-and-evidence pipeline; a genuinely good M1, not the product.**

---

## 12. Potential development directions and their trade-offs

Presented as options, not recommendations to implement during this audit.

### Option A — Recover before rebuilding
**What:** find out whether branches `m1-review`, `m2`–`m7`, `ui` and the `.runtime` snapshots still exist (other machines, private mirror, deleted-directory recovery, GitHub forks/PRs). Preserve `m4-cp9-review.bundle` as forensic evidence.
**Cost:** Low (hours–days). **Value:** potentially 8 milestones of work recovered; without it, every downstream estimate assumes rebuild.
**Trade-off:** may yield nothing; the missing commit suggests the snapshot's base never left that machine. **Risk:** none to the current tree.
**Prerequisite for any other choice** — the answer changes every other estimate by an order of magnitude.

### Option B — Rebuild M2–M5 core on the M1 foundation
**What:** readiness/stability sampling, candidate classification, exclude lists, multi-page with per-page error isolation and `run.complete`, cross-page groups, CSS root-cause via CDP, multi-viewport. This is the engine that makes the product meaningful.
**Cost:** High — the briefs specify ~36 tests at M4 and exact evidence contracts; realistically a multi-month effort at this quality bar.
**Value:** restores the actual value proposition (audit many pages/viewports and explain *why*).
**Trade-off:** delays any user-visible UI; requires replacing the config contract (F-06) first; the root-cause work is the hardest technical bet in the whole programme.

### Option C — Build the "Run page" UI now on M1 data
**What:** an interactive viewer over `report.json` — filters, per-element highlight, side-by-side, progress streaming.
**Cost:** Medium-Low. **Value:** immediately demonstrable, makes the work legible to non-engineers.
**Trade-off:** the data model has no groups, no causes, no viewports, no fixes — so the UI would show one number per element and would need rebuilding once B lands. **High risk of building a beautiful shell around a thin engine**, which is precisely the failure mode this audit warns against.

### Option D — Narrow the product to a deterministic CI conformance gate
**What:** keep and generalise only what already works: a config-driven rules file, multi-viewport, deterministic findings, exit codes, machine-readable output; drop root-cause, fixes and the immersive UI from the near-term plan.
**Cost:** Medium. **Value:** a real, adoptable product ("fail the build when design-system dimensions drift"), buildable on the existing strengths; low legal/UX risk.
**Trade-off:** abandons the differentiating ambition (explaining and fixing); competes with existing visual-regression tools; the tool's edge becomes determinism and precision, which is a narrow but defensible niche.

### Option E — Hygiene and truth-telling, independent of direction
**What:** CI, Node range instead of an exact test assertion, remove or annotate the dangling `.claude/launch.json`, quarantine or document the bundle, add `LICENSE`/`CHANGELOG`, enforce fresh output dirs, state the real current state in the README.
**Cost:** Low (days). **Value:** high leverage on every future option; prevents the next audit from reaching the same conclusion.
**Trade-off:** delivers no new capability; purely removes risk. **Should be done regardless.**

### Option F — Reconsider "fix and apply" (M7) before investing
**What:** treat write-to-source as a separate product decision with its own risk analysis.
**Cost:** n/a (a decision). **Value:** avoids the highest-risk feature (mutating a user's stylesheets) being inherited by default from the roadmap.
**Trade-off:** if fixes are the differentiator, dropping them weakens the product; if they are not, they are an enormous distraction.

**Suggested sequencing:** E immediately (cheap, removes ambiguity) → A as the first investigation (it determines whether B is a rebuild or a restore) → then choose B vs D as the primary direction → defer C until the data model carries causes/groups/viewports → F before any M7 work.

---

## 13. Open questions requiring product-owner decisions

1. **Where are milestones 2–9?** Do branches `m2`–`m7`, `ui`, the `.runtime` snapshots and `C:\Users\phcar\project_uxui_auditor` still exist anywhere (another machine, backup, private repo, deleted-directory recovery)? This single answer determines whether the next step is *recovery* or *rebuild*.
2. **What is the product — the CLI, or the Run page, or both?** The briefs treat the CLI as the engine and the Run page as the experience. Which one are we shipping, and which is merely a developer tool?
3. **Is the repository intentionally reset to M1?** If so, why, and should the briefs for M2–M9 stay in the repo as a specification or be archived?
4. **Should the current `main` be trusted as the reviewed M1?** Nothing ties it to `b6471865`. Do we accept it, or re-baseline it with a fresh review?
5. **How strict should the environment pin be?** Exact Node `24.22.3` guarantees determinism but blocks contributors and CI; an LTS range with a pinned lockfile may be the better trade. Which do we want, and where should it be enforced (toolchain vs unit test)?
6. **Is write access to customer CSS (`--apply`) in scope at all?** If yes, under what safety contract and with what liability posture? If no, the roadmap shrinks substantially.
7. **Will this run against production sites with real user data?** If yes, we need a privacy policy for screenshots and URLs (redaction, retention, access control) before any external use.
8. **Who signs rules, and can an AI reviewer substitute for a human?** M1–M4 required a human; M6 relaxed it. The project needs one written rule.
9. **What is the acceptable evidence-volume policy?** Fresh output directory per run enforced by the tool, or documented discipline? (Today: discipline only, with observed stale artifacts.)
10. **What does "immersive" mean concretely for this product?** The current artifact contains no motion and no interaction. Before building any, we should define the minimum experience: e.g. live progress, element overlays, per-property sentences — and accept that motion must never affect screenshot determinism.

---

## 14. Supporting evidence and reproduction steps

### 14.1 Environment used

| Item | Value |
| --- | --- |
| OS | Windows (PowerShell 7) |
| Node | **v26.12.1** (project pins 24.22.3) |
| npm | 11.20.0 |
| Playwright | 1.56.1 (as pinned) |
| Chromium | **141.0.7390.37** (exactly the project's pinned build; installed by me into the Playwright cache after `npx playwright install` stalled) |
| Repo state at audit start | `main` @ `570472f`, clean, no `node_modules`, no `dist`, no `out` |

### 14.2 Commands and observed results

```powershell
# dependency + build
npm ci                                   # added 11 packages; EBADENGINE warning (node 26 vs 24.22.3)
npm run build                            # tsc, exit 0, 8 files in dist/
npm run versions                         # node 26.12.1, playwright 1.56.1, chromium 141.0.7390.37

# independent measurement (own code path)
node fixtures/probe.mjs                  # 38.00/40.00, 40/40, 39/40, 41/40, hidden 0+display:none, compact 32 excluded

# end-to-end audit
node scripts/with-fixture.mjs dist/cli.js --out out/audit
#   {"checked":2,"passed":1,"failed":1,"skipped":0}   exit 1
#   findings[0].id = f_167ef3ea78d9
#   screenshot.sha256 = 395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d
#   elementRect (120,154,320,38)  highlightRect (24,24,320,38)

# verification
node scripts/verify-report.mjs out/audit out/audit/report-page.png
#   JSON Schema: valid
#   Offline HTML: every report field matches JSON, PNG assets loaded

# repeatability
node scripts/with-fixture.mjs scripts/repeat.mjs --runs 3 --out out/repeat
#   run 1/2/3: f_167ef3ea78d9, same sha256, pixel diff 0, normalized JSON byte diff 0

# test suite
npm test                                 # tests 11 | pass 10 | fail 1
#   FAIL: environment.test.mjs — expected node '24.22.3', actual '26.12.1'

# failure paths
node dist/cli.js --help                                     # exit 2, "Unknown option '--help'"
node dist/cli.js --config nope.json                         # exit 2, ENOENT
node dist/cli.js --config <bad.json> --validate-config      # exit 2, "$: expected valid JSON"
node scripts/with-fixture.mjs dist/cli.js --config <404>.json  # exit 2, "Page load failed: HTTP 404"

# real external page
node dist/cli.js --config <wiki>.json --out …               # exit 1, 1 checked, actual 32, id f_e687154c0881
#   3 consecutive runs: identical id, actual, elementRect and screenshot hash
```

### 14.3 Git and recoverability evidence

```powershell
git rev-list --count HEAD                 # 1
git branch -a                             # main, remotes/origin/main only
git tag                                   # (none)
git ls-remote --heads origin              # one head: 570472f (== local)
git cat-file --batch-all-objects          # 1 commit, 35 trees, 129 blobs
git fsck --lost-found --dangling          # (nothing)
git reflog                                # "clone: from https://github.com/phcaradanai/uxui_auditor.git"
git bundle verify m4-cp9-review.bundle    # FAIL: prerequisite 23eeba4… missing
git bundle list-heads m4-cp9-review.bundle# a0ea05c… refs/heads/m4-cp9-review
# manual recovery: extracted pack (33 objects), `git unpack-objects -r`
#   → 26 blobs, 3 trees, 1 commit recovered; 3 trees lost to unresolved deltas
```

Recovered artifacts (now in `%TEMP%\m4evidence`, not added to the repo):
`summary.txt` (22/22 runner steps OK), `reviewer-sign-off.md` (CP6 **FAIL**, CP9 **FAIL**),
`07-test.txt` (**36 tests**, 36 pass, incl. M2/M3/M4 suites), `11-audit-m4.txt`
(`4 pages, 16 checked, 9 failed, 7 groups, 6 causes`), `12-verify-report.txt`
(`1814 fields`, schema valid), `19-match-cp7.txt` (9 finding IDs, 7 group IDs, 6 cause IDs, byte diff 0).

### 14.4 UX measurement evidence

```text
report.html: title "UX/UI audit report"
  h1=1 h2=5 h3=2 section=6 article=1 details=1 dl=6 dt=93 dd=93 img=1
  buttons=0 links=0 inputs=0 nav=0 svg=0 canvas=0 tables=0 scripts=0
  aria landmarks=0  aria-live=0  inline handlers=0
  fonts: body 14px, h1 28px, dt 12px, dd 14px
  document height @1280 = 2425px; text length = 2965 chars
  overflow @375=none @768=none @1440=none
  contrast: #667085 on #fff = 4.97:1 ; #172033 on #f3f5f9 = 14.9:1
```

### 14.5 Files cited

`src/{cli,config,contracts,browser,selector,evidence,audit,report}.ts` · `schemas/report.schema.json` ·
`tests/{cli,config,environment,evidence,measurement,report,selector}.test.mjs` ·
`scripts/{verify-report,repeat,versions,with-fixture}.mjs` · `fixtures/{server,probe}.mjs` ·
`config/m1.json` · `docs/{contract,fixture,report,references,backlog}.md` · `README.md` ·
`.claude/launch.json` · `.gitignore` · `package.json` · `package-lock.json` ·
`evidence/m1/CP0–CP7/**` · `milestones/**` (10 briefs) · `m4-cp9-review.bundle` · `m4-reviewer-clone/`.

### 14.6 Artifacts produced by this audit (not committed)

| Artifact | Location | Notes |
| --- | --- | --- |
| Live audit output | `out/audit/{report.json,report.html,screenshots/f_167ef3ea78d9.png}` | `out/` is gitignored |
| Rendered report page | `out/audit/report-page.png` | 151,480 B, full-page, 1280 px wide — **not** visually interpreted (vision quota exhausted) |
| Repeat proof | `out/repeat/runs-*/{1,2,3}/` | identical normalised JSON |
| Recovered M4 evidence | `%TEMP%\m4evidence\` | extracted from the bundle; kept outside the repo |
| Build output | `dist/` | gitignored |

`git status --short --branch` after the audit: **clean** (only ignored build output and this new, untracked report file exist). No tracked file was modified.

### 14.7 Reproduction note

Anyone re-running this must first make the environment match the pin (`node 24.22.3`) and install the pinned Chromium (`npx playwright install chromium`, or install build 1194 manually as I did). Without that, expect exactly the 10/11 test result documented in F-08.

---

## Appendix — One-paragraph answer to "where is this project?"

The project is a well-engineered, deterministic, evidence-first **single-rule CSS-height checker** with a static JSON/HTML report, sitting at Milestone 1 of a ten-milestone plan. The engineering of that slice is genuinely good and reproducible — I reproduced its published outputs bit-for-bit, including on a real website. But the product described by the project's own briefs — auditing every component and property across pages and viewports, explaining each defect's CSS cause, proposing tried fixes, and presenting it all in an interactive Run page — **is not in this repository, is not on this machine, and its history has been erased**. Before deciding what to build next, the project must establish whether eight milestones of prior work can be recovered or must be rebuilt, and must correct the record that currently implies far more capability than exists.
