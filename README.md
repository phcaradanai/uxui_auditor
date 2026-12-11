# UX/UI Auditor · Milestone 1

Audit one page for the confirmed regular Input rule of 40 CSS px. The main fixture yields one finding for `#regular-first` at 38 CSS px and one explicit pass for `[data-testid=regular-second]` at 40 CSS px.

## Setup and run

Install Node.js 24.22.3 (also pinned in `.nvmrc` and `package.json`) and run these commands in the project directory.

```sh
npm ci
npx playwright install chromium
npm run build
npm run versions
npm test
```

The npm lock pins Playwright 1.56.1, which installs Chromium 141.0.7390.37 (Playwright revision 1194). On a supported Linux machine that needs browser system libraries, use `npx playwright install --with-deps chromium`. The tests use port 4173, so stop any manually started fixture server before running them.

In the Codex Windows sandbox, Chromium may fail to open the fixture at `127.0.0.1:4173` with `net::ERR_NETWORK_ACCESS_DENIED`. Run the fixture probe, audit and tests in a local terminal that can access loopback, or use an authorized loopback execution in Codex.

With port 4173 free, run `node fixtures/probe.mjs` for an independent measurement. For manual viewing run `npm run fixture` and open [the fixture](http://127.0.0.1:4173/input-height.html).

Run the audit while the fixture server is running.

```sh
npm run audit
```

Or let one command start and stop the fixture for the audit.

```sh
node scripts/with-fixture.mjs dist/cli.js
```

Exit codes are 0 for no findings, 1 for findings, and 2 for errors. The default fixture is expected to exit 1. Open `out/report.html` directly from disk with its `screenshots/` directory beside it. The CLI also accepts `--config <file>`, `--out <directory>` and `--validate-config`. Use a fresh output directory for independent results and a custom config to point at a mutation fixture.

## Reviewer commands

```sh
node scripts/verify-report.mjs out
npm run repeat -- --runs 3
```

Run the repeat command with `npm run fixture` already running. Alternatively, with port 4173 free use `node scripts/with-fixture.mjs scripts/repeat.mjs --runs 3`. Each invocation creates a fresh set of run directories in `out/repeat`. The script removes only the three volatile run fields from its JSON comparison and compares RGBA pixels for each finding.

| Evidence | Location |
| --- | --- |
| Pin and build logs | `evidence/m1/CP0/` |
| Probe and invalid config cases | `evidence/m1/CP1/` |
| Main and mutation audit outcomes | `evidence/m1/CP2/` |
| Selector identity and forced ambiguity | `evidence/m1/CP3/` |
| Overlay geometry and PNG | `evidence/m1/CP4/` |
| Real offline report, rendered page and schema checks | `evidence/m1/CP5/` |
| Three runs, normalized JSON and pixel comparison | `evidence/m1/CP6/` |
| Reviewer handoff | `evidence/m1/CP7/reviewer.md` |

The scope is one static page, one viewport, one regular Input matcher, one height rule, light mode and Chromium. Repeatability is assessed on the same machine with the same config, pinned browser and fonts. See [contract and file ownership](docs/contract.md), [fixture and mutations](docs/fixture.md), [report example](docs/report.md), and [public references](docs/references.md).
