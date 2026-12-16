# Supplemental evidence and visual counterfactuals

Phase 4.1.5 adds two opt-in additions to a recorded run. Nothing here replaces the canonical
evidence: a run recorded without the new options is byte-identical to 4.1.4, and a run recorded
with them keeps the canonical screenshots, findings, causes and report schema exactly as they were.

For the architecture decisions behind this, see
[high-fidelity-evidence-4.1.5.md](high-fidelity-evidence-4.1.5.md). For the Studio UI, see
chapter 15 of [studio.md](studio.md).

## 1. Turning it on

In a schema-4 config:

```json
{
  "schemaVersion": "4",
  "evidence": { "highResolution": true, "counterfactualVisuals": true }
}
```

Or on the command line, where flags win over the config:

```powershell
node dist/cli.js --config config/workshop-v4.json --out out/run \
  --record --capture-page --hi-res-capture --counterfactual-visuals
```

`highResolution` captures a 2× full-page PNG per viewport; `counterfactualVisuals` captures the
before/after clip of each counterfactual experiment. They can be enabled independently, although
visual counterfactuals are most useful with high-resolution evidence. Configs with `evidence` absent
behave exactly as before; v1/v2 configs ignore the flags with a note on stderr.

The Studio requests both for new runs. Set `STUDIO_EVIDENCE=canonical` in the Studio's environment to
record standard 4.1.4 evidence only (for example in a low-cost or legacy pipeline).

## 2. What a supplemental run writes

Only `supplemental/` and `supplemental.json` are added; everything else is unchanged.

```
run-dir/
├── report.json, report.html, events.jsonl, manifest.json   (unchanged content; manifest lists the new files)
├── viewports/<id>/page.png                                 (canonical 1× — unchanged)
├── viewports/<id>/screenshots/<finding>.png                (canonical finding captures — unchanged)
├── supplemental/
│   ├── pages/<id>@2x.png                                   (2× page capture of the same state)
│   └── counterfactual/<causeId>-before.png / -after.png    (isolated experiment clips at 2×)
└── supplemental.json                                        (the sidecar; the only index of supplemental files)
```

### 2.1 The sidecar

`supplemental.json` has `schemaVersion: "1"` and `kind: "supplemental-evidence"`. It records:

- **identity and provenance**: `runId`, `createdAt`, generator (tool/Playwright/Chromium/Node
  versions), capture method and density;
- **pages**: per viewport, the artifact path, `sha256`, byte size, CSS viewport and document
  dimensions, raster dimensions, density, capture mode and bounds, scroll position, capture origin,
  CSS→raster mapping, capture environment (DPR, reduced motion, colour scheme, locale, timezone) and
  the page-state probe (geometry hash, text hash, element count, resolution media queries, fonts,
  images, canvases, scrollbars);
- **the canonical relationship**: the path, checksum and raster size of the canonical snapshot the
  artifact describes, plus a measured `compatibility` verdict (`equivalent`, `basis`,
  `evidenceUse`, the list of checks, and any diffs);
- **counterfactuals**: one record per cause, described in section 4.

### 2.2 Why CDP clip scale, not a DPR-2 browser context

A DPR-2 context is a different page state: `window.devicePixelRatio` changes, `(min-resolution:
2dppx)` media queries flip, `srcset` candidates and canvas backing stores change. The pilot measured
this on a page built to expose it, and measured that a CDP `Page.captureScreenshot` with
`clip.scale = 2` in the canonical DPR-1 page leaves all of those untouched while producing a true
2× raster (max edge gradient 256 vs 128.5 for a bicubic upscale; box-downsampling the 2× capture
reproduces the canonical capture to within ~1/255). The pilot lives in
`evidence/phase4.1.5/pilot/`.

### 2.3 Compatibility is measured, not asserted

Before and after the capture the engine probes the page and records a state signature. A capture is
only used as inspection detail when its signature matches the canonical state of the same viewport.
`evidenceUse` is:

| value | meaning | used by the Studio? |
| --- | --- | --- |
| `interchangeable-geometry` | same state as the canonical capture | yes |
| `detail-only` | a real capture of a different state (e.g. a DPR-2 context) | no |
| `rejected` | the state probe failed | no |

The Studio checks it again at load time: the artifact must belong to the loaded run, describe the
loaded canonical snapshot's path and checksum, be marked equivalent, and satisfy
`raster = CSS × density`. Anything else is rejected, the reason is recorded in the client, and the
canonical image stays on screen.

### 2.4 Integrity

`manifest.json` gains the roles `supplemental-manifest`, `supplemental-page` and
`supplemental-counterfactual`, so every file in the run directory is covered by the existing hash
manifest. `verifyRun()` additionally checks, when a sidecar is present, that it belongs to the run,
that every artifact it lists is declared and exists with the recorded checksum, that the canonical
snapshots named in the sidecar still have their recorded checksums, and that no supplemental file is
present without being referenced. Supplemental files without a sidecar are an error.

## 3. How the Studio shows high-resolution evidence

- The page layer paints the 2× bitmap at the recorded CSS document size; the camera scales that layer
  once, exactly as before. Overlays read element geometry, never raster size, so they do not move
  when the bitmap changes (verified to 0.0 px drift in the runtime matrix).
- The canonical image stays on screen until the 2× bitmap has loaded and decoded; a failed load or a
  rejected sidecar keeps the canonical image and records the reason.
- A `Detail 2×` badge in the stage HUD states which raster is being shown. The canonical 1× capture
  remains the record in the run directory.
- **Chronological availability.** Supplemental evidence appears only after the playhead has passed
  its recorded event (`page.highres.captured`). Seeking to an earlier point in a recording shows the
  canonical capture again; a recording that predates the events has no supplemental evidence at all.
- **Resolution-aware magnification.** Let `d` be the shown asset's density (1 canonical, 2
  supplemental) and `D` the Studio display's `devicePixelRatio`. Guided framing caps zoom at
  `clamp(max(1, d / D), 1, 4)`. At `z = d / D` one raster pixel is exactly one device pixel: the
  canonical 1× recording keeps the 4.1.2 cap of 1; 2× evidence allows 2× on a DPR-1 display; on a
  DPR-2 display the cap stays 1× but the image is sharper. Manual zoom is not bounded by this rule.
- **Old recordings.** A run without `supplemental.json` (or a canonical-only Studio run) shows the
  canonical 1× capture, no detail badge, the 1× guided cap, and the numeric counterfactual it has
  always shown.

## 4. Visual counterfactuals

For each cause the engine already ran an isolated numerical experiment: replace the winning
declaration with the expectation in a fresh browser context, re-measure, compare. With
`counterfactualVisuals` it also captures the pixels of that same experiment:

1. read the original value and document rect; capture the **before** clip (element + 24 px margin,
   2 raster px per CSS px) in the isolated context;
2. apply the experimental declaration in memory;
3. wait for layout/rendering to settle and re-read the value twice (a moving value is reported as
   unstable and confirms nothing);
4. capture the **after** clip with the same clip when the new rect still fits inside it; otherwise
   capture the after element with its own clip and mark the pair `aligned: false`;
5. dispose of the context. The audited page and its source files were never touched.

Each record in `supplemental.json` holds the cause identity, representative element/viewport,
`affectedCount`, `verificationScope: "representative-element-only"`, the declaration, the
experimental declaration, before/expected/after values and rects, stability, `confirmed`, `reason`,
`outcome`, alignment metadata, both images (path, checksum, bytes, raster), the environment and the
list of known differences. The report's own `cause.counterfactual` object is unchanged.

Outcomes:

| outcome | when | what the UI shows |
| --- | --- | --- |
| `confirmed` | value reached the expectation with stable reads and both images | before/after record, "verified · numeric + visual" |
| `not-achieved` | experiment applied, value did not reach the expectation | before/after record, "did not reach the expected value", identical images where nothing moved |
| `inconclusive` | a reading was unstable | what was observed, no success claimed |
| `numeric-only` | numeric confirmation, no usable image pair | numbers + explicit note that no visual artifact exists |
| `unavailable` | experiment could not run (no declaration, capture failure) | numeric explanation and the stated reason |

Grouped causes reuse one representative experiment; no per-finding images are duplicated. The UI
always labels the after image as an isolated experimental result that was **not applied**, and never
implies the other grouped findings were independently re-tested. The after image is revealed at the
`verify` beat of a guided journey (and in manual inspection once the playhead has passed the
recorded `cause.counterfactual.visual` event), never before.

## 5. Verification

| Check | Command | Evidence |
| --- | --- | --- |
| Engine and Studio tests | `npm test` | full suite result in `evidence/phase4.1.5/full-regression.txt` |
| Preflight (baseline gates + pre-conditions) | `node scripts/verify-phase415-preflight.mjs` | `evidence/phase4.1.5/preflight/` |
| Runtime matrix, four window sizes | `node scripts/verify-phase415-runtime.mjs` | `evidence/phase4.1.5/runtime-matrix.json` |
| Benchmark | `node scripts/benchmark-phase415.mjs` | `evidence/phase4.1.5/benchmark.json` / `.md` |
| Negative controls | `node scripts/negative-phase415.mjs` | `evidence/phase4.1.5/negative/` |
| Capture (video + beats + artifacts) | `node scripts/capture-phase415.mjs` | `evidence/phase4.1.5/{timeline.json,video,beats,artifacts}` |
| Independent evidence validator | `python scripts/phase415-evidence.py` | `evidence/phase4.1.5/artifact-validation.{json,md}`, `comparisons/`, `contact-sheet-*.png` |
| Documented-claims gate | `node scripts/verify-phase415-claims.mjs` | 86 numeric claims cross-checked against the evidence JSON |
| Authoritative checkpoint | `node scripts/checkpoint-phase415.mjs` | `evidence/phase4.1.5/checkpoint.json` |

All scripts that start a Studio own a private port; port 4173 (the fixture server) is a global
singleton and must be free. Do not run two of them at once. The bundled Python for the validator is
`C:\Users\phcar\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe` (needs Pillow);
`ffmpeg`/`ffprobe` are on PATH.

**No vision model is available in this environment.** Every visual claim in the evidence is
arithmetic: DOM measurement in the browser, pixel measurements of PNGs (Pillow / pngjs), decoded
video frames matched to beat screenshots by pixel agreement, and sha256 checks. Where a claim cannot
be established this way it is stated as a limitation rather than estimated. In particular, the
capture was produced headlessly at DPR 1; the DPR-2 display branch of the magnification rule is
tested at the camera-contract level, not on a physical DPR-2 display.

## 6. Recorded runs the Studio can open

| Recording | Behavior |
| --- | --- |
| Supplemental run (current Studio default) | 2× page layer + `Detail 2×` badge, derived guided cap, visual counterfactuals at verify, nothing before their recorded events |
| Canonical run (`STUDIO_EVIDENCE=canonical` or a 4.1.4 CLI run) | canonical 1× only, 1× cap, numeric counterfactual proof; no sidecar is invented |
| Older recording without supplemental events | same as canonical; no sidecar, no errors, no 404 noise (`GET /api/runs/:id/supplemental` returns `200 {"supplemental":null}`) |
| Tampered / foreign sidecar, bad raster metadata, changed canonical snapshot | rejected client-side with a recorded reason; canonical evidence is shown |
| Supplemental artifact that fails to load | canonical stays, reason recorded, no `Detail 2×` claim |
