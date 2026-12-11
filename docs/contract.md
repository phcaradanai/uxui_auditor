# Milestone 1 contract

The config declares one regular Input matcher and one user-confirmed height rule. The default rule expects 40 CSS px, with tolerance 0. Invalid config returns exit 2 with its field path before launching Chromium.

At 1280 × 800 CSS px with deviceScaleFactor 1, measure the rendered border-box height with getBoundingClientRect() after load and document.fonts.ready. Round to two decimal places before comparing. A non-rendered match records a skipped check with a reason and null actual/delta. Coverage counts every matched element, so checked equals passed + failed + skipped. Both arrays follow DOM order. A finding is the full failed check.

Try a unique ID, data-testid, tag and name, then a structural path using nth-of-type from the nearest identifiable ancestor. querySelectorAll must return exactly one element and its identity must equal the measured element. A selector failure exits 2. Finding identity uses the first 12 hex digits of SHA-256 over a JSON tuple of rule ID, normalized URL, selector and viewport dimensions/scale in that order.

elementRect is relative to the viewport origin in CSS px. Capture translates to document coordinates using scroll offsets, clips at page bounds and adds up to 24 CSS px around the element. highlightRect is relative to the cropped PNG origin. At 1x one CSS px maps to one PNG pixel. The overlay is baked into the PNG. Both reports share one Report object. Screenshot paths are relative to the output directory.

## File ownership

| Owner | Files |
| --- | --- |
| Haiku | fixtures/**, docs/fixture.md |
| Luna | src/report.ts, schemas/report.schema.json, tests/report.test.mjs, docs/report.md, examples/report/** |
| Sol | src/contracts.ts and other src files, config/**, package files, tsconfig.json, .nvmrc, .gitignore, scripts/**, other tests, README.md, docs/contract.md, docs/references.md, docs/backlog.md, evidence/m1/** |

## Checkpoint sequence

1. CP0 locks dependencies and verifies the build and Chromium version.
2. CP1 probes fixtures independently and verifies bad config exits.
3. CP2 measures fixtures and mutations.
4. CP3 checks selector identity, fallbacks and the error path.
5. CP4 verifies overlay geometry, PNG and pre/post measurements.
6. CP5 validates JSON schema, HTML fields and offline images.
7. CP6 compares three separate output directories.
8. CP7 hands off commands, evidence and the independent Reviewer sign-off.
