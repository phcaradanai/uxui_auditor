# UX/UI Auditor — Living Inspection Studio

A local-first visual inspection instrument for interface rules. You point it at a page, watch
a real browser audit happen, and understand what was measured — by looking at the page
itself, not at a table of numbers.

The engine audits one confirmed rule today: **a regular Input must be 40 CSS px tall**. The
Studio is how you see it happen, inspect the finding, and replay the session.

| | |
| --- | --- |
| Engine | Deterministic Chromium measurement, evidence capture, JSON + offline HTML report |
| Studio | Local web workspace: page stage, overlays, inspector, execution timeline, replay |
| Event log | Append-only, versioned, gap-free; the interface is a projection of it |
| Guarantees | Stable finding identity, byte-identical normalised reports, hashed evidence |

Product direction and invariants: [`PRODUCT_BIBLE.md`](PRODUCT_BIBLE.md).
Architecture and event contract: [`docs/studio.md`](docs/studio.md).
Current state of the project as found: [`PROJECT_REALITY_AUDIT.md`](PROJECT_REALITY_AUDIT.md).

---

## Quick start

Requires Node.js `>=24.0.0 <27.0.0` (see `.nvmrc` for the reference version).

```sh
npm ci
npx playwright install chromium
npm run build
npm run studio
```

`npm run studio` starts the local fixture server (127.0.0.1:4173) and the Studio
(http://127.0.0.1:4400), and opens your browser. Use `--no-open` to skip the browser and
`--port <n>` to change the Studio port:

```sh
npm run studio -- --no-open --port 4401
```

Then: pick a fixture on the left, press **Run audit**, and watch the engine work. Use
**Replay** to watch the same recorded run at a readable pace.

---

## What you can do

- **Run a real audit from the interface.** No CLI invocation; the Studio spawns the engine.
- **See the inspected page.** A real browser-rendered snapshot at the audit viewport, with
  the measured element highlighted and the page camera focused on it.
- **Read the measurement in place.** A dimension bracket shows the measured height, a dashed
  line shows the expected height, and the delta is labelled `−2.00 px · FAIL`.
- **Inspect the evidence.** The highlighted crop the engine captured, with its SHA-256.
- **Follow the execution.** Load → Match → Measure → Evaluate → Evidence → Complete, driven
  by events; progress shows `n / m steps`, or an honest indeterminate state before the
  element count is known.
- **Replay a recorded session**, scrub it, step through it, or change the speed. Playback is
  always labelled `REPLAY`; live execution is labelled `LIVE`.
- **Verify integrity.** The Details panel lists every artifact with its size, plus any
  verification problems (missing, tampered or undeclared files).

Six fixtures cover the interesting states: baseline (38 px), correct (40 px), 39 px, 41 px,
hidden input (`display:none` → recorded as skipped), and a compact input that sits outside
the matcher.

---

## CLI (the engine on its own)

The Studio is optional; the engine is unchanged and still usable directly.

```sh
npm run fixture          # serve fixtures on 127.0.0.1:4173
npm run audit            # node dist/cli.js --config config/m1.json --out out
node scripts/with-fixture.mjs dist/cli.js --out out   # start/stop the fixture automatically
```

Exit codes: `0` no findings, `1` findings, `2` error.

Options: `--config <file>`, `--out <dir>`, `--validate-config`, and the Studio-facing
`--record`, `--capture-page`, `--run-id <id>` (default behaviour is unchanged when none are
given).

Reviewer commands:

```sh
npm run verify                              # validate a report and its offline HTML
npm run repeat -- --runs 3                  # determinism proof (fixture must be running)
npm run versions                            # Node / Playwright / Chromium versions
npm run probe                               # independent measurement of every fixture
```

---

## Testing

```sh
npm test               # 24 tests: engine, events, manifest, replay, Studio integration
npm run test:golden    # golden regression only
npm run demo           # capture the screenshots and screen recording in evidence/phase1/
```

The suite covers the measurement contract and the M1 regression matrix, the event contract
(sequence, identity, pairing), manifest tamper detection, offline replay equivalence, and an
end-to-end browser test that drives the Studio, asserts traceability of every displayed
value, and confirms the finding identity and evidence hash survive the Studio path.

### Reference environment

Pixel-level determinism is pinned by **Playwright 1.56.1 / Chromium 141.0.7390.37**, asserted
by `tests/environment.test.mjs`. Node is supported across `>=24.0.0 <27.0.0`; `.nvmrc` records
the reference version used for golden regressions in CI. Exact pixel equality is a controlled
environment guarantee, not a claim about arbitrary dynamic websites.

---

## Repository layout

```
src/            engine: cli, config, browser, selector, evidence, audit, report, events, manifest
studio/         local server + browser client for the Studio
fixtures/       six static fixtures, fixture server, independent probe
tests/          engine, event, manifest, replay and Studio integration tests
schemas/        report JSON Schema (v1)
scripts/        verify-report, repeat, versions, with-fixture, capture-studio-demo
evidence/       milestone 1 evidence (unchanged) and phase1 demo captures
docs/           contract, fixtures, report format, references, studio architecture
runs/           recorded runs (gitignored)
```

## Known limitations (Phase 1)

Single page, single viewport, one component, one property, one confirmed rule. No
multi-page auditing, responsive comparison, component catalogs, CSS root-cause attribution,
automated fixes, authentication or cloud. No navigation or control in the interface implies
those capabilities. See `PRODUCT_BIBLE.md` §6.
