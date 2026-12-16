# Phase 4.1.5 evidence package — high-fidelity evidence and visual counterfactual

Every claim in this package is arithmetic: DOM measurements in the running Studio, pixel
measurements of PNGs, decoded video frames matched to beat screenshots, and sha256 checks. There is
no vision model in this environment, so nothing here is a model's opinion of a picture. Where a
claim cannot be established that way it is stated as a limitation.

Implementation report: [`docs/high-fidelity-evidence-4.1.5.md`](../../docs/high-fidelity-evidence-4.1.5.md) (§9).
Format and commands: [`docs/evidence-supplemental-4.1.5.md`](../../docs/evidence-supplemental-4.1.5.md).

## Index

| Requirement | Evidence |
| --- | --- |
| Preflight report (baseline at `eb123c0`) | [`preflight/preflight.md`](preflight/preflight.md), [`preflight/preflight.json`](preflight/preflight.json) — 25/25 checks; baseline suite 154/154; inherited gates under `preflight/gates/` |
| Full-run sequence completion | `preflight/preflight.json` → `traversal`: the whole-run journey auto-completes 28/28 recorded subjects in recorded order (196 progress positions), final subject `desktop|#email|border-top-left-radius`, ends RECORDED; findings-only 28 vs exhaustive 408 checks / 1439 events |
| High-resolution benchmark | [`benchmark.json`](benchmark.json), [`benchmark.md`](benchmark.md) |
| Canonical vs supplemental at identical display scales | `comparisons/page-1x-display.png` (1× display), `comparisons/detail-2x-display.png` (2× display), `comparisons/*.json` |
| Coordinate-mapping validation | `comparisons/coordinate-mapping.json`; `artifact-validation.json` → mapping checks |
| Actual counterfactual before/after artifacts | `artifacts/workshop/supplemental/counterfactual/*.png` (7 causes), `artifacts/failed/…` (`not-achieved`), `artifacts/growth/…` (separate clips) |
| Visual comparison screenshots | `beats/verify-card*.png` (side, after, before, divider 30% / 50%), `beats/verify-colour*.png`, `beats/failed-experiment-*.png`, `beats/geometry-growth-*.png`, `comparisons/*.png` |
| Successful experiment example | `beats/verify-card.png` + `artifacts/workshop` (`#card-basic` radius 10→12 px; pixel-fit 10.13→12.13 px) and the colour cause (231 purple → 231 blue pixels) |
| Unsuccessful / non-aligned experiment examples | `beats/failed-experiment-b3-verify.png` (`not-achieved`, identical pixels), `beats/geometry-growth-b3-verify.png` (`aligned:false`, separate rasters) |
| Continuous inspection recording with high-res evidence | `video/continuous-inspection.webm` — 10.2 MB, continuous; `timeline.json` `continuous-run` (35 beats, 5 subjects; every beat recorded at `imageDensity: "2"`, `Detail 2×`) |
| Visual counterfactual recording | the same video, `verify-card` / `verify-colour` / `failed-experiment` / `geometry-growth` segments; `timeline.json` carries outcome, values, alignment and mode per entry |
| Contact sheets | `contact-sheet-beats.png`, `contact-sheet-counterfactual.png` |
| Negative-control results | [`negative/README.md`](negative/README.md), `negative/manifest-tamper.json` (6 tamper cases rejected), `negative/incompatibility.json` (DPR-2 state incompatible; CDP capture equivalent), `negative/counterfactual-cases.json`, `negative/*.png` |
| Runtime validation (four window sizes) | [`runtime-matrix.json`](runtime-matrix.json) — 71/71 checks, `checksOk: true`, `sessionOk: true` at 1366×768, 1536×960, 1600×1000, 1920×1080 |
| Artifact validation (independent ffmpeg/Pillow pass) | [`artifact-validation.md`](artifact-validation.md), [`artifact-validation.json`](artifact-validation.json) |
| Full regression results | [`full-regression.txt`](full-regression.txt) |
| Review record (engineering / UX / QA findings and fixes) | [`reviews.md`](reviews.md) |
| Documentation-vs-evidence claims gate | `scripts/verify-phase415-claims.mjs` — 86 documented numbers cross-checked against the evidence JSON, 0 mismatches |
| Implementation report | `docs/high-fidelity-evidence-4.1.5.md` §9; `docs/evidence-supplemental-4.1.5.md`; `docs/studio.md` ch. 15; `CHANGELOG.md` 4.1.5; `PRODUCT_BIBLE.md` §9 |
| Authoritative checkpoint | [`checkpoint.json`](checkpoint.json) — commits, gates, counts, file checksums, claim→proof map (`scripts/checkpoint-phase415.mjs`) |

## Captured runs

| Role | Run | Fixture | Findings / causes | Notes |
| --- | --- | --- | --- | --- |
| workshop | see `capture-manifest.json` | `workshop.html` | 28 / 7 | 3 viewports; 7 confirmed visual experiments; 2× page evidence for all three viewports |
| failed | see `capture-manifest.json` | `counterfactual-negative.html` | 2 / 2 | `#dup height` → `not-achieved` (36 px stays 36 px against 40 px); `#dup border-radius` → confirmed 10→12 px |
| growth | see `capture-manifest.json` | `counterfactual-growth.html` | 1 / 1 | `#grow height` → confirmed 36→200 px; the pair outgrows the 24 px margin (`aligned: false`, rasters 416×168 vs 416×496) |

Full run directories (config, report, events, manifest, canonical and supplemental images) are copied
under `artifacts/{workshop,failed,growth}/` so the validator re-reads them independently of the
Studio or the engine.

## What is intentionally not here

- No LLM/vision judgements, no "looks good" claims.
- No physical DPR-2 display run: the DPR-2 branch of the magnification rule is verified at the
  camera-contract level (`displayDpr = 2`, 1.25, 1) and via state comparison; capture and runtime
  checks were headless at DPR 1.
- No run-wide counterfactual verification: grouped causes share one representative experiment; this
  is stated in the UI, the sidecar and the docs.
- `preflight/` is the pre-implementation record at `eb123c0`; post-implementation regression is in
  `full-regression.txt` and `runtime-matrix.json`.
