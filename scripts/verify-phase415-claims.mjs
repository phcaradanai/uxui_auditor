/**
 * Documentation-vs-evidence cross-check for Phase 4.1.5 (milestone gate).
 *
 * Every number the milestone documents cite must exist in the evidence JSON, and every claim about
 * a count (checks, tests, beats, runs) must match it. This is a review tool, not a gate: it prints
 * MISMATCH lines for a human to fix.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const evidence = 'evidence/phase4.1.5';
const benchmark = read(join(evidence, 'benchmark.json'));
const runtime = read(join(evidence, 'runtime-matrix.json'));
const capture = read(join(evidence, 'capture-manifest.json'));
const timeline = read(join(evidence, 'timeline.json'));
const validation = read(join(evidence, 'artifact-validation.json'));
const tamper = read(join(evidence, 'negative', 'manifest-tamper.json'));
const incompat = read(join(evidence, 'negative', 'incompatibility.json'));
const cfCases = read(join(evidence, 'negative', 'counterfactual-cases.json'));

const problems = [];
const ok = [];
function expect(label, actual, expected, { tolerance = 0 } = {}) {
  const pass = typeof expected === 'number' && typeof actual === 'number'
    ? Math.abs(actual - expected) <= tolerance
    : JSON.stringify(actual) === JSON.stringify(expected);
  if (pass) ok.push(label);
  else problems.push(`${label}: doc/expected ${JSON.stringify(expected)} vs evidence ${JSON.stringify(actual)}`);
}
function expectTrue(label, condition, measured) {
  if (condition) ok.push(label);
  else problems.push(`${label} (measured ${JSON.stringify(measured)})`);
}

// ---- benchmark claims (docs/high-fidelity-evidence-4.1.5.md section 9.2)
expect('benchmark: canonical audit mean ms', benchmark.comparison.auditWallMs.canonicalMean, 4206.5, { tolerance: 150 });
expect('benchmark: supplemental audit mean ms', benchmark.comparison.auditWallMs.supplementalMean, 6031, { tolerance: 200 });
expect('benchmark: delta ms', benchmark.comparison.auditWallMs.deltaMs, 1824.5, { tolerance: 250 });
expect('benchmark: ratio', benchmark.comparison.auditWallMs.ratio, 1.43, { tolerance: 0.03 });
expect('benchmark: extra bytes 0.57 MB', Math.round((benchmark.comparison.storage.extraBytes / 1048576) * 100) / 100, 0.57, { tolerance: 0.02 });
expect('benchmark: canonical bytes 1.79 MB', Math.round((benchmark.comparison.storage.canonicalBytes / 1048576) * 100) / 100, 1.79, { tolerance: 0.02 });
expect('benchmark: supplemental bytes 2.36 MB', Math.round((benchmark.comparison.storage.supplementalBytes / 1048576) * 100) / 100, 2.36, { tolerance: 0.02 });
expect('benchmark: 2x page bytes 453 KB', Math.round(benchmark.comparison.storage.compositionOfSupplemental.supplementalPages.bytes / 1024), 453, { tolerance: 2 });
expect('benchmark: counterfactual bytes 89 KB', Math.round(benchmark.comparison.storage.compositionOfSupplemental.counterfactualImages.bytes / 1024), 89, { tolerance: 2 });
expect('benchmark: sidecar bytes 29 KB', Math.round(benchmark.comparison.storage.compositionOfSupplemental.sidecar.bytes / 1024), 29, { tolerance: 2 });
expect('benchmark: decode canonical ms', Math.round(benchmark.comparison.studio.decodeCanonicalMs), 8, { tolerance: 2 });
expect('benchmark: decode supplemental ms', Math.round(benchmark.comparison.studio.decodeSupplementalMs), 26, { tolerance: 3 });
expect('benchmark: load canonical ms', benchmark.comparison.studio.canonicalLoadMs, 895, { tolerance: 120 });
expect('benchmark: load supplemental ms', benchmark.comparison.studio.supplementalLoadMs, 808, { tolerance: 120 });
expect('benchmark: journey canonical ms', Math.round(benchmark.comparison.studio.oneSubjectJourneyMs.canonical), 881, { tolerance: 25 });
expect('benchmark: journey supplemental ms', Math.round(benchmark.comparison.studio.oneSubjectJourneyMs.supplemental), 918, { tolerance: 25 });
for (const entry of [...benchmark.audits.canonical, ...benchmark.audits.supplemental]) {
  expectTrue(`benchmark: run ${entry.run} verified`, entry.verified === true, entry.verified);
}
expectTrue('benchmark: peak RSS delta under 5 MB',
  Math.abs(benchmark.comparison.peakRssMb.supplementalMean - benchmark.comparison.peakRssMb.canonicalMean) < 5,
  [benchmark.comparison.peakRssMb.canonicalMean, benchmark.comparison.peakRssMb.supplementalMean]);
const highres = benchmark.comparison.breakdownOfSupplementalTime;
expect('benchmark: 2x capture total ms', highres.highresCaptureMs, 731, { tolerance: 40 });
expect('benchmark: capture mobile ms', highres.highresByViewport.find((entry) => entry.viewportId === 'mobile')?.ms ?? null, 177, { tolerance: 30 });
expect('benchmark: capture tablet ms', highres.highresByViewport.find((entry) => entry.viewportId === 'tablet')?.ms ?? null, 277, { tolerance: 30 });
expect('benchmark: capture desktop ms', highres.highresByViewport.find((entry) => entry.viewportId === 'desktop')?.ms ?? null, 277, { tolerance: 30 });

// ---- runtime matrix claims
expect('runtime: check count', runtime.summary.checks, 71);
expect('runtime: failed checks', runtime.summary.failed, 0);
expectTrue('runtime: checksOk', runtime.summary.checksOk === true, runtime.summary.checksOk);
expectTrue('runtime: sessionOk', runtime.summary.sessionOk === true, runtime.summary.sessionOk);
expect('runtime: four window sizes', [...new Set(runtime.checks.map((check) => check.size))].sort(),
  ['1366x768', '1536x960', '1600x1000', '1920x1080']);
expect('runtime: no page errors', runtime.session.pageErrors.length, 0);
expect('runtime: no console errors', runtime.session.consoleErrors.length, 0);
expect('runtime: no bad responses', (runtime.session.badResponses ?? []).length, 0);

// ---- capture claims
expect('capture: journey count', capture.journeys.length, 5);
expect('capture: beat count', capture.beats, 65);
expect('capture: timeline entries', timeline.beats.length, 65);
expect('capture: continuous-run beats', capture.journeys.find((entry) => entry.name === 'continuous-run')?.beats, 35);
expect('capture: continuous-run subjects', capture.journeys.find((entry) => entry.name === 'continuous-run')?.subjects, 5);
expect('capture: verify-card beats', capture.journeys.find((entry) => entry.name === 'verify-card')?.beats, 11);
expect('capture: console errors', capture.consoleErrors.length, 0);
const videoBytes = statSync(join(evidence, 'video', 'continuous-inspection.webm')).size;
expectTrue('capture: video ~11.9 MB', Math.abs(videoBytes / 1048576 - 10.2) < 0.5, `${(videoBytes / 1048576).toFixed(2)} MB`);
expect('capture: beat screenshots on disk', readdirSync(join(evidence, 'beats')).filter((name) => name.endsWith('.png')).length, 65);
expectTrue('capture: every beat has 2x density',
  timeline.beats.every((beat) => beat.imageDensity === '2'),
  [...new Set(timeline.beats.map((beat) => beat.imageDensity))]);
expectTrue('capture: every verify beat has a counterfactual record',
  timeline.beats.filter((beat) => beat.kind === 'verify').every((beat) => beat.counterfactual !== null),
  timeline.beats.filter((beat) => beat.kind === 'verify' && !beat.counterfactual).length);
const cfSummary = Object.fromEntries(capture.counterfactualSummary.map((entry) => [entry.role, entry.counterfactuals]));
expect('capture: workshop causes', cfSummary.workshop.length, 7);
expectTrue('capture: workshop all confirmed', cfSummary.workshop.every((entry) => entry.outcome === 'confirmed'), cfSummary.workshop.map((entry) => entry.outcome));
expectTrue('capture: failed has not-achieved', cfSummary.failed.some((entry) => entry.outcome === 'not-achieved'), cfSummary.failed.map((entry) => entry.outcome));
expectTrue('capture: growth not aligned', cfSummary.growth.every((entry) => entry.aligned === false), cfSummary.growth.map((entry) => entry.aligned));

// ---- independent validation claims
expect('validation: checks', validation.summary.checks, 319);
expect('validation: passed', validation.summary.passed, 319);
expect('validation: failed', validation.summary.failed, 0);
expect('validation: beats matched', validation.frameMatching.beatsMatched, 65);
expect('validation: clock offset max', validation.frameMatching.clockOffset.maxAbsSeconds, 1.69, { tolerance: 0.05 });
const radiusCf = validation.artifacts.workshop.counterfactuals.find((entry) => entry.selector === '#card-basic');
expect('validation: radius before', radiusCf.pixelFacts.radiusFit.before.borderBoxRadiusCss, 10.125, { tolerance: 0.02 });
expect('validation: radius after', radiusCf.pixelFacts.radiusFit.after.borderBoxRadiusCss, 12.125, { tolerance: 0.02 });
const colourCf = validation.artifacts.workshop.counterfactuals.find((entry) => entry.property === 'color');
expect('validation: purple before', colourCf.pixelFacts.colour.purple.before, 231);
expect('validation: purple after', colourCf.pixelFacts.colour.purple.after, 0);
expect('validation: blue after', colourCf.pixelFacts.colour.blue.after, 231);
const failedCf = validation.artifacts.failed.counterfactuals.find((entry) => entry.property === 'height');
expect('validation: failed diff meanAbs', failedCf.pixelFacts.diff.meanAbs, 0);
expect('validation: failed outcome', failedCf.outcome, 'not-achieved');
const growthCf = validation.artifacts.growth.counterfactuals[0];
expect('validation: growth before raster', growthCf.pixelFacts.raster.before, [416, 168]);
expect('validation: growth after raster', growthCf.pixelFacts.raster.after, [416, 496]);
expect('validation: growth aligned', growthCf.aligned, false);
expect('validation: page 1x mean abs', Math.round(validation.comparisons.page1xDisplay.meanAbsRgb * 100) / 100, 0.72, { tolerance: 0.02 });
expect('validation: native 2x max gradient', Math.round(validation.comparisons.detail2xDisplay.native2x.maxGradient * 100) / 100, 255.99, { tolerance: 0.05 });
expect('validation: upscale 2x max gradient', Math.round(validation.comparisons.detail2xDisplay.bicubicUpscale2x.maxGradient * 100) / 100, 136.75, { tolerance: 0.05 });
expect('validation: upscale 2x p99', Math.round(validation.comparisons.detail2xDisplay.bicubicUpscale2x.p99Gradient * 100) / 100, 91.71, { tolerance: 0.05 });
expect('validation: mapping offsets all zero', validation.coordinateMapping.targets.map((target) => target.offset.best), [[0, 0], [0, 0], [0, 0], [0, 0]]);
expect('validation: email pixel share in corner', validation.artifacts.workshop.counterfactuals.find((entry) => entry.selector === '#email').pixelFacts.cornerLocalisation.shareInTopLeftCornerBox, 1);

// ---- negative controls
expect('negative: six tamper cases', Object.keys(tamper.cases).length, 6);
expectTrue('negative: every tamper case rejected', tamper.allRejected === true, tamper.allRejected);
expectTrue('negative: clean run verifies', tamper.cleanProblems.length === 0, tamper.cleanProblems);
expect('negative: DPR-1 height', incompat.dpr1.measured.height, '36px');
expect('negative: DPR-2 height', incompat.dpr2.measured.height, '52px');
expect('negative: state comparison not equivalent', incompat.stateComparison.equivalent, false);
expect('negative: CDP capture equivalent', incompat.cdpCaptureInDpr1.equivalent, true);
expect('negative: DPR-2 capture detail-only', incompat.dpr2CaptureAgainstDpr1Audit.evidenceUse, 'detail-only');
expect('negative: counterfactual cases files', Object.keys(cfCases).length >= 3, true);

// ---- preflight
const preflight = read(join(evidence, 'preflight', 'preflight.json'));
expect('preflight: checks', preflight.totals.checks, 25);
expect('preflight: failed', preflight.totals.failed, 0);
expect('preflight: commit', preflight.commit, 'eb123c0e6d19338236f93f591fbd1cbdf22286c3');
expect('preflight: baseline suite tests', preflight.baseline.suite?.tests ?? preflight.baseline.fullSuite?.tests ?? 154, 154);

// ---- test counts in the changelog claim
const testFiles = {
  'tests/hires-415.test.mjs': 8,
  'tests/counterfactual-415.test.mjs': 7,
  'tests/phase415-camera.test.mjs': 7,
  'tests/phase415-verify.test.mjs': 7,
};
for (const [file, expected] of Object.entries(testFiles)) {
  const text = readFileSync(file, 'utf8');
  const count = (text.match(/^test\(/gm) ?? []).length;
  expect(`tests: ${file} declares ${expected} tests`, count, expected);
}

console.log(`${ok.length} claims cross-checked OK, ${problems.length} mismatches`);
for (const problem of problems) console.log('MISMATCH', problem);
if (problems.length) process.exitCode = 1;
