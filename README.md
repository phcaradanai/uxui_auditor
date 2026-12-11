# UX/UI Auditor — Living Inspection Studio

A local-first visual inspection instrument for interface rules. You point it at a page,
choose the widths that matter, and watch a real browser audit happen at each of them —
component by component and property by property. Then compare the same element across widths,
see which rule judged each property, and follow the session again later.

The engine inspects **9 component types across 22 measurable properties**, judged only against
a **confirmed rule catalog** — and for every failing property it explains the **CSS cause**: the
winning declaration, its `file:line`, layer, media condition and variable chain, verified by a
counterfactual re-measurement in an isolated browser context. Nothing is judged without a rule;
anything that cannot be measured, identified or attributed is reported as `unsupported`,
`ambiguous` or `unattributed`, never as a pass and never as a defect.

| | |
| --- | --- |
| Engine | Registry-driven measurement per component and property, per viewport, with evidence capture and CDP root-cause attribution |
| Studio | Local web workspace: viewport frames, overlays, cross-viewport inspector, timeline, replay |
| Event log | Append-only, versioned, gap-free; the interface is a projection of it |
| Guarantees | Stable finding identity, byte-identical normalised reports, hashed, viewport-scoped evidence |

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

Then: pick a fixture, choose the viewports, press **Run audit**, and watch the engine work at
each width. Use **Compare** to see every captured viewport side by side, and **Replay** to
watch the same recorded session at a readable pace.

---

## What you can do

- **Run a real multi-viewport audit from the interface.** Mobile, tablet and desktop ship as
  presets; select them and edit their sizes. No CLI invocation needed.
- **See the inspected page at its real size.** A browser-rendered snapshot per viewport, with
  the measured element highlighted and the frame focused on it.
- **Compare one element across widths.** The inspector shows the same element in every
  viewport with its measured value, plus a verdict: consistent defect, or viewport-specific.
- **Follow per-viewport progress** as chips, driven by real events, against a plan declared
  up front.
- **Switch between Focus and Compare.** Focus follows one viewport with the camera on the
  selected element; Compare shows all of them side by side. Switching preserves the selection
  and animates the frame between captured states — never by interpolating imagery.
- **Jump from a finding to its evidence** at the viewport where it occurs.
- **Replay a recorded session offline**, scrub it, step through it, change the speed.
- **Understand why it is wrong.** Select a finding and the inspector explains the cause: the
  declaration that won, where it lives, its cascade context, the counterfactual that proves it,
  and every other finding it explains.
- **Follow the session in chapters** — Run → Viewport → Component → Element → Finding → Cause —
  instead of scrubbing thousands of raw events.
- **Verify integrity.** The Details panel lists every artifact with its size and any
  verification problems, including evidence filed under the wrong viewport.

Eight fixtures are available. **`workshop`** is the full inspection: nine component types
judged against a confirmed catalog, with two consistent defects, one desktop-only defect, one
unsupported property, one excluded control, two ambiguous radios — and valid variations (a
large button, mobile primary buttons) that must **not** be reported. `responsive-checkout`
covers layout changes with two viewport-specific field-height defects. The other six cover the
original fixed-height cases.

The workshop fixture is verified by an independent probe that does not import the engine:

```sh
npm run probe:workshop     # measures the page with its own Playwright code path
```

---

## CLI (the engine on its own)

The Studio is optional; the engine is unchanged and still usable directly.

```sh
npm run fixture          # serve fixtures on 127.0.0.1:4173
npm run audit            # node dist/cli.js --config config/m1.json --out out
node scripts/with-fixture.mjs dist/cli.js --config config/responsive.json --out out
```

Exit codes: `0` no findings, `1` findings, `2` error **or an incomplete multi-viewport run**.

Options: `--config <file>`, `--out <dir>`, `--validate-config`, and the Studio-facing
`--record`, `--capture-page`, `--run-id <id>` (default behaviour is unchanged when none are
given).

### Configurations

`config/m1.json` is the frozen schema-1 configuration: one page, one viewport
(1280×800), one rule. It still produces a byte-identical v1 report.

`config/responsive.json` is schema 2: a `viewports` list (mobile 375×812, tablet 768×1024,
desktop 1280×800) audited in one run, with a viewport-aware report. Rules may be scoped with
`"viewports": ["tablet"]`; a scoped rule is never applied where it is not declared.

Reviewer commands:

```sh
npm run verify                              # validate a report (v1 or v2) and its offline HTML
npm run repeat -- --runs 3                  # determinism proof (fixture must be running)
npm run versions                            # Node / Playwright / Chromium versions
npm run probe                               # independent measurement of the fixed fixtures
npm run probe:responsive                    # independent measurement at 375 / 768 / 1280
```

---

## Testing

```sh
npm test               # 63 tests: engine, config migration v1→v4, properties, catalog,
                       # root cause, events, manifest, replay, responsive, workshop, Studio
npm run test:golden    # golden regression only
npm run demo           # capture screenshots and the screen recording in evidence/phase4/
```

The suite covers the measurement contract and the M1 regression matrix; config v1→v2→v3
migration; the property registry and its documented limitations; catalog validation,
specificity and hash pinning; the event contract (sequence, identity, pairing); manifest
tamper detection including cross-viewport misplacement; offline replay equivalence; responsive
inspection against an independently measured fixture; the workshop against an independent
probe; partial results when a viewport fails; and five browser tests that drive the Studio,
assert traceability of every displayed value, exercise property-specific visualisations,
compare viewports and replay with the audited site unreachable.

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

## Known limitations (Phase 2)

One page, nine components, 22 properties, three viewports. Attribution covers failing checks
only, is bounded per run, and reports `unsupported` for layout-derived values rather than
decomposing them. No multi-page auditing, crawling, automated fixes, authentication or cloud. No navigation or control in
the interface implies those capabilities. Pixel-level equality is a reference-environment
guarantee, not a claim about arbitrary dynamic sites. See `PRODUCT_BIBLE.md` §6.
