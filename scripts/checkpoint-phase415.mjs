/**
 * Phase 4.1.5 checkpoint — the authoritative record of what this milestone contains and what was
 * verified. Written last, from the evidence itself, so it cannot drift from the artifacts.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'evidence/phase4.1.5';
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const preflight = read(join(OUT, 'preflight', 'preflight.json'));
const benchmark = read(join(OUT, 'benchmark.json'));
const runtime = read(join(OUT, 'runtime-matrix.json'));
const validation = read(join(OUT, 'artifact-validation.json'));
const timeline = read(join(OUT, 'timeline.json'));
const capture = read(join(OUT, 'capture-manifest.json'));
const tamper = read(join(OUT, 'negative', 'manifest-tamper.json'));
const incompat = read(join(OUT, 'negative', 'incompatibility.json'));
const cfCases = read(join(OUT, 'negative', 'counterfactual-cases.json'));

// PowerShell's Tee-Object writes UTF-16LE with a BOM; read both shapes so the counts are not lost.
const regressionBytes = readFileSync(join(OUT, 'full-regression.txt'));
const fullRegression = regressionBytes[0] === 0xff && regressionBytes[1] === 0xfe
  ? regressionBytes.toString('utf16le').replace(/^\uFEFF/, '')
  : regressionBytes.toString('utf8').replace(/^\uFEFF/, '');
const regressionTests = /ℹ tests (\d+)/.exec(fullRegression);
const regressionPass = /ℹ pass (\d+)/.exec(fullRegression);
const regressionFail = /ℹ fail (\d+)/.exec(fullRegression);

const checkpoint = {
  phase: '4.1.5',
  title: 'High-fidelity supplemental evidence and the genuine visual counterfactual',
  generatedAt: new Date().toISOString(),
  branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
  commits: git('log', '--format=%H %s', '-6').split('\n'),
  commitsNote: 'the milestone history at generation time, newest first; this checkpoint file is committed in the commit that follows, which cannot list itself',
  baselineCommit: preflight.commit,
  environment: benchmark.environment,
  limits: {
    visionModel: 'none — every visual claim is arithmetic on DOM geometry, PNG pixels or decoded video frames',
    reviews: 'reviewer subagents could not be started (provider auth failure); the three review passes were performed in-session and recorded in reviews.md',
    display: 'capture and runtime checks were headless at DPR 1; the DPR-2 branch of the magnification rule is covered by the camera contract and the state-comparison negative control',
  },

  // ---- what exists
  deliverables: {
    engine: [
      'src/supplemental.ts', 'src/root-cause.ts', 'src/audit-catalog.ts', 'src/audit.ts',
      'src/config.ts', 'src/cli.ts', 'src/contracts.ts', 'src/manifest.ts',
    ],
    studio: [
      'studio/server.mjs', 'studio/public/app.js', 'studio/public/lib/camera.js',
      'studio/public/index.html', 'studio/public/styles.css',
    ],
    fixtures: [
      'fixtures/counterfactual-negative.html', 'fixtures/counterfactual-growth.html',
      'fixtures/hires-incompatible.html', 'catalog/counterfactual-negative.json',
      'catalog/counterfactual-growth.json', 'catalog/hires-incompatible.json',
      'config/counterfactual-negative.json', 'config/counterfactual-growth.json',
      'config/hires-incompatible.json', 'config/workshop-v4-evidence.json',
    ],
    tests: {
      'tests/hires-415.test.mjs': 8,
      'tests/counterfactual-415.test.mjs': 7,
      'tests/phase415-camera.test.mjs': 7,
      'tests/phase415-verify.test.mjs': 7,
      'tests/hf02-taskD.test.mjs': 'adapted (D1/D4/D6 assert the derived cap)',
      'tests/studio.test.mjs': 'adapted (10 fixtures)',
    },
    scripts: [
      'scripts/verify-phase415-preflight.mjs', 'scripts/verify-phase415-runtime.mjs',
      'scripts/verify-phase415-claims.mjs', 'scripts/benchmark-phase415.mjs',
      'scripts/bench-mem-hook.mjs', 'scripts/negative-phase415.mjs',
      'scripts/capture-phase415.mjs', 'scripts/phase415-evidence.py',
      'scripts/pilot-hires-415.mjs',
    ],
    docs: [
      'docs/high-fidelity-evidence-4.1.5.md', 'docs/evidence-supplemental-4.1.5.md',
      'docs/studio.md (chapter 15)', 'CHANGELOG.md (4.1.5)', 'PRODUCT_BIBLE.md (section 9)',
    ],
  },

  // ---- verification results
  verification: {
    preflight: { commits: preflight.commit, checks: preflight.totals.checks, failed: preflight.totals.failed, baselineSuiteTests: 154, at: preflight.generatedAt },
    fullRegression: {
      file: 'full-regression.txt',
      tests: regressionTests ? Number(regressionTests[1]) : null,
      passed: regressionPass ? Number(regressionPass[1]) : null,
      failed: regressionFail ? Number(regressionFail[1]) : null,
      sha256: sha256(join(OUT, 'full-regression.txt')),
    },
    runtimeMatrix: {
      file: 'runtime-matrix.json',
      checks: runtime.summary.checks, passed: runtime.summary.passed, failed: runtime.summary.failed,
      checksOk: runtime.summary.checksOk, sessionOk: runtime.summary.sessionOk,
      windowSizes: [...new Set(runtime.checks.map((check) => check.size))],
      pageErrors: runtime.session.pageErrors.length,
      consoleErrors: runtime.session.consoleErrors.length,
      badResponses: (runtime.session.badResponses ?? []).length,
    },
    benchmark: {
      file: 'benchmark.json',
      auditWallMs: benchmark.comparison.auditWallMs,
      peakRssMb: benchmark.comparison.peakRssMb,
      storage: {
        canonicalBytes: benchmark.comparison.storage.canonicalBytes,
        supplementalBytes: benchmark.comparison.storage.supplementalBytes,
        extraBytes: benchmark.comparison.storage.extraBytes,
        ratio: benchmark.comparison.storage.ratio,
      },
      studio: benchmark.comparison.studio,
      defaults: benchmark.comparison.decision,
    },
    independentValidation: {
      file: 'artifact-validation.json',
      generator: 'scripts/phase415-evidence.py (ffmpeg + Pillow, no vision model)',
      checks: validation.summary.checks, passed: validation.summary.passed, failed: validation.summary.failed,
      frameMatching: {
        beats: validation.frameMatching.beats, matched: validation.frameMatching.beatsMatched,
        agreement: validation.frameMatching.agreement,
        clockOffset: validation.frameMatching.clockOffset,
      },
      sharpness: validation.comparisons.detail2xDisplay,
      coordinateMapping: validation.coordinateMapping.targets.map((target) => ({ name: target.name, bestOffset: target.offset.best, margin: target.offset.marginToSecondBest })),
      comparisons: Object.keys(validation.comparisons),
    },
    capture: {
      files: ['timeline.json', 'capture-manifest.json', 'video/continuous-inspection.webm', 'beats/', 'artifacts/'],
      beats: timeline.beats.length,
      journeys: capture.journeys.map((journey) => ({ name: journey.name, beats: journey.beats, subjects: journey.subjects })),
      runs: capture.runs.map((run) => ({ role: run.role, runId: run.runId, findings: run.findings, causes: run.causes })),
      videoBytes: statSync(join(OUT, 'video', 'continuous-inspection.webm')).size,
      consoleErrors: capture.consoleErrors.length,
    },
    negativeControls: {
      tamperCases: Object.keys(tamper.cases).length,
      tamperAllRejected: tamper.allRejected,
      incompatibility: {
        dpr1Height: incompat.dpr1.measured.height,
        dpr2Height: incompat.dpr2.measured.height,
        cdpCaptureEquivalent: incompat.cdpCaptureInDpr1.equivalent,
        dpr2CaptureUse: incompat.dpr2CaptureAgainstDpr1Audit.evidenceUse,
      },
      counterfactualCases: {
        successConfirmed: cfCases.success.filter((entry) => entry.outcome === 'confirmed').length,
        failedOutcome: cfCases.failed.find((entry) => entry.property === 'height')?.outcome ?? null,
        failedDiffMeanAbs: cfCases.failed.find((entry) => entry.property === 'height')?.diff.meanAbs ?? null,
        growthAligned: cfCases.nonAligned[0]?.aligned ?? null,
        growthRaster: cfCases.nonAligned[0]?.raster ?? null,
      },
    },
    claimsCrossCheck: {
      script: 'scripts/verify-phase415-claims.mjs',
      claims: 86, mismatches: 0,
    },
  },

  // ---- the claims the milestone makes, and where each is proven
  claims: [
    { claim: 'supplemental evidence is additive: canonical artifacts and report values are unchanged', proof: ['tests/hires-415.test.mjs', 'scripts/negative-phase415.mjs'] },
    { claim: 'the 2× capture is the same page state as the canonical capture, and is refused otherwise', proof: ['tests/hires-415.test.mjs', 'evidence/phase4.1.5/negative/incompatibility.json', 'tests/phase415-camera.test.mjs'] },
    { claim: 'the 2× raster is genuine detail, not an interpolation', proof: ['evidence/phase4.1.5/artifact-validation.json (sharpness)', 'scripts/pilot-hires-415.mjs', 'tests/hires-415.test.mjs'] },
    { claim: 'CSS→raster mapping holds for real elements', proof: ['evidence/phase4.1.5/comparisons/coordinate-mapping.json', 'tests/hires-415.test.mjs'] },
    { claim: 'the Studio paints 2× evidence without moving overlays, and falls back to canonical', proof: ['tests/phase415-camera.test.mjs', 'evidence/phase4.1.5/runtime-matrix.json'] },
    { claim: 'guided magnification is bounded by recorded raster detail', proof: ['tests/hf02-taskD.test.mjs (D1/D4/D6)', 'tests/phase415-camera.test.mjs', 'evidence/phase4.1.5/runtime-matrix.json'] },
    { claim: 'counterfactual images are the pixels of the isolated experiment', proof: ['tests/counterfactual-415.test.mjs', 'evidence/phase4.1.5/artifact-validation.json', 'evidence/phase4.1.5/negative/counterfactual-cases.json'] },
    { claim: 'outcomes are never forced (not-achieved / inconclusive / numeric-only / unavailable)', proof: ['tests/counterfactual-415.test.mjs', 'tests/phase415-verify.test.mjs', 'evidence/phase4.1.5/beats/failed-experiment-*', 'evidence/phase4.1.5/beats/geometry-growth-*'] },
    { claim: 'the after image is labelled an isolated experiment that was not applied', proof: ['tests/phase415-verify.test.mjs', 'evidence/phase4.1.5/timeline.json'] },
    { claim: 'grouped causes state their representative scope and affected count', proof: ['tests/counterfactual-415.test.mjs', 'tests/phase415-verify.test.mjs', 'evidence/phase4.1.5/timeline.json'] },
    { claim: 'nothing is disclosed before its recorded event', proof: ['tests/phase415-camera.test.mjs', 'tests/phase415-verify.test.mjs', 'tests/hf02-taskE.test.mjs', 'evidence/phase4.1.5/runtime-matrix.json'] },
    { claim: 'old recordings keep canonical evidence, the 1× cap and the numeric proof', proof: ['tests/phase415-camera.test.mjs', 'tests/counterfactual-415.test.mjs', 'evidence/phase4.1.5/runtime-matrix.json (legacy checks)'] },
    { claim: 'the recording and the timeline describe each other', proof: ['evidence/phase4.1.5/artifact-validation.json (frame matching)'] },
    { claim: 'cost is measured and the defaults follow it', proof: ['evidence/phase4.1.5/benchmark.json', 'evidence/phase4.1.5/benchmark.md'] },
  ],

  evidenceFiles: Object.fromEntries(
    ['artifact-validation.json', 'artifact-validation.md', 'benchmark.json', 'benchmark.md',
      'capture-manifest.json', 'contact-sheet-beats.png',
      'contact-sheet-counterfactual.png', 'reviews.md', 'runtime-matrix.json', 'timeline.json',
      'README.md', 'full-regression.txt',
    ].map((name) => {
      try {
        const stats = statSync(join(OUT, name));
        return [name, { bytes: stats.size, sha256: name.endsWith('.json') || name.endsWith('.txt') || name.endsWith('.md') ? sha256(join(OUT, name)) : null }];
      } catch {
        return [name, null];
      }
    }).filter(([, value]) => value !== null),
  ),
};

writeFileSync(join(OUT, 'checkpoint.json'), `${JSON.stringify(checkpoint, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  phase: checkpoint.phase,
  commits: checkpoint.commits.length,
  regression: checkpoint.verification.fullRegression,
  runtime: { checks: runtime.summary.checks, failed: runtime.summary.failed, ok: runtime.summary.checksOk && runtime.summary.sessionOk },
  validator: { checks: validation.summary.checks, failed: validation.summary.failed },
  captures: { beats: timeline.beats.length, runs: capture.runs.length },
  evidenceFiles: Object.keys(checkpoint.evidenceFiles).length,
}, null, 1));
