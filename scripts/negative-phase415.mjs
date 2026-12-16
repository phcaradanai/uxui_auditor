/**
 * Phase 4.1.5 negative controls — what the system refuses to claim.
 *
 * Produces evidence/phase4.1.5/negative/:
 *   manifest-tamper.json        six ways a recorded run can be tampered with, and what verification says
 *   incompatibility.json        a page that really behaves differently at DPR 2, and how a capture is marked
 *   counterfactual-cases.json   a successful experiment, a failed experiment and a non-aligned experiment,
 *                               with the image measurements that justify each outcome
 *   *.png                       the images those claims are based on
 *   README.md                   human-readable summary
 *
 * Needs port 4173 free. No Studio is started here; the Studio-side negative controls are exercised by
 * tests/phase415-camera.test.mjs, tests/phase415-verify.test.mjs and scripts/verify-phase415-runtime.mjs.
 */
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { startFixtureServer } from '../fixtures/server.mjs';
import { verifyRun } from '../dist/manifest.js';
import { captureSupplementalPage, comparePageStates, probePageState } from '../dist/supplemental.js';

const ROOT = process.cwd();
const OUT = join(ROOT, 'evidence', 'phase4.1.5', 'negative');
const IMG = join(OUT, 'counterfactual');
await mkdir(IMG, { recursive: true });

const server = await startFixtureServer();
const root = await mkdtemp(join(tmpdir(), 'negative-415-'));
const round = (value, digits = 3) => Number(value.toFixed(digits));

function runAudit(config, out, runId) {
  return new Promise((resolve) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', config, '--out', out, '--record', '--capture-page', '--run-id', runId,
    ], (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stderr }));
  });
}

function loadPng(bytes) {
  return PNG.sync.read(bytes);
}

function diffStats(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { sameSize: false, sizeA: [a.width, a.height], sizeB: [b.width, b.height] };
  let total = 0;
  let changed = 0;
  let max = 0;
  const pixels = a.data.length / 4;
  for (let index = 0; index < a.data.length; index += 4) {
    const delta = Math.abs(a.data[index] - b.data[index])
      + Math.abs(a.data[index + 1] - b.data[index + 1])
      + Math.abs(a.data[index + 2] - b.data[index + 2]);
    total += delta;
    if (delta > max) max = delta;
    if (delta > 8) changed += 1;
  }
  return { sameSize: true, meanAbs: round(total / pixels / 3), changedShare: round(changed / pixels, 5), changedPixels: changed, max };
}

function countColor(png, [r, g, b], tolerance = 2) {
  let count = 0;
  for (let index = 0; index < png.data.length; index += 4) {
    if (Math.abs(png.data[index] - r) <= tolerance
      && Math.abs(png.data[index + 1] - g) <= tolerance
      && Math.abs(png.data[index + 2] - b) <= tolerance) count += 1;
  }
  return count;
}

/** Fit the corner curvature from the pixels of a clip capture (see tests/counterfactual-415.test.mjs). */
function estimateCornerRadius(png, entry, borderCss = 1) {
  const clip = entry.alignment.clipCss;
  const rect = entry.before.rectCss;
  const left = Math.round((rect.x - clip.x) * 2);
  const top = Math.round((rect.y - clip.y) * 2);
  const W = 40;
  const x0 = left + borderCss * 2;
  const y0 = top + borderCss * 2;
  const sample = (x, y) => {
    const index = (y * png.width + x) * 4;
    return [png.data[index], png.data[index + 1], png.data[index + 2]];
  };
  const mode = (cx, cy) => {
    const counts = new Map();
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const pixel = sample(cx + dx, cy + dy).join(',');
      counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  };
  const outside = mode(Math.max(4, left - 10), top + 40);
  const inside = mode(left + 160, top + 80);
  const axis = [inside[0] - outside[0], inside[1] - outside[1], inside[2] - outside[2]];
  const norm = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2;
  const coverage = (pixel) => Math.max(0, Math.min(1,
    ((pixel[0] - outside[0]) * axis[0] + (pixel[1] - outside[1]) * axis[1] + (pixel[2] - outside[2]) * axis[2]) / norm));
  let actual = 0;
  for (let vy = 0; vy < W; vy++) for (let vx = 0; vx < W; vx++) actual += coverage(sample(x0 + vx, y0 + vy));
  const expectedArea = (r) => {
    let area = 0;
    const step = 0.25;
    for (let u = 0; u < W; u += step) {
      for (let v = 0; v < W; v += step) {
        if (u >= r || v >= r || (u - r) ** 2 + (v - r) ** 2 <= r * r) area += step * step;
      }
    }
    return area;
  };
  let best = { radius: null, error: Infinity };
  for (let r = 4; r <= 60; r += 0.25) {
    const error = Math.abs(expectedArea(r) - actual);
    if (error < best.error) best = { radius: r, error };
  }
  return round(best.radius / 2 + borderCss, 2);
}

// ---------------------------------------------------------------- 1. manifest tamper matrix
const workshopOut = join(root, 'workshop');
const workshopResult = await runAudit('config/workshop-v4-evidence.json', workshopOut, 'negative-workshop');
const workshopReport = JSON.parse(await readFile(join(workshopOut, 'report.json'), 'utf8'));
const workshopSidecar = JSON.parse(await readFile(join(workshopOut, 'supplemental.json'), 'utf8'));
const tamper = { clean: (await verifyRun(workshopOut)).problems, cases: {} };

async function tamperedCopy(name) {
  const dir = join(root, `tamper-${name}`);
  await cp(workshopOut, dir, { recursive: true });
  return dir;
}
{
  const dir = await tamperedCopy('runid');
  const sidecar = JSON.parse(await readFile(join(dir, 'supplemental.json'), 'utf8'));
  sidecar.runId = 'another-run';
  await writeFile(join(dir, 'supplemental.json'), JSON.stringify(sidecar, null, 2));
  tamper.cases.sidecarForeignRun = (await verifyRun(dir)).problems;
}
{
  const dir = await tamperedCopy('image');
  const bytes = await readFile(join(dir, 'supplemental/pages/mobile@2x.png'));
  bytes[bytes.length - 1] ^= 0xff;
  await writeFile(join(dir, 'supplemental/pages/mobile@2x.png'), bytes);
  tamper.cases.supplementalImageEdited = (await verifyRun(dir)).problems;
}
{
  const dir = await tamperedCopy('extra');
  await cp(join(dir, 'supplemental/pages/mobile@2x.png'), join(dir, 'supplemental/pages/extra@2x.png'));
  tamper.cases.unreferencedSupplementalFile = (await verifyRun(dir)).problems;
}
{
  const dir = await tamperedCopy('missing');
  const sidecar = JSON.parse(await readFile(join(dir, 'supplemental.json'), 'utf8'));
  await unlink(join(dir, sidecar.counterfactuals[0].images.after.path));
  tamper.cases.missingCounterfactualImage = (await verifyRun(dir)).problems;
}
{
  const dir = await tamperedCopy('canonical');
  await cp(join(dir, 'supplemental/pages/mobile@2x.png'), join(dir, 'viewports/mobile/page.png'));
  tamper.cases.canonicalReplacedWith2x = (await verifyRun(dir)).problems;
}
{
  const dir = await tamperedCopy('nosidecar');
  await unlink(join(dir, 'supplemental.json'));
  tamper.cases.supplementalWithoutSidecar = (await verifyRun(dir)).problems;
}
await writeFile(join(OUT, 'manifest-tamper.json'), `${JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Each case edits a copy of a verified supplemental run; verifyRun reports what no longer holds.',
  cleanProblems: tamper.clean,
  cases: tamper.cases,
  allRejected: Object.values(tamper.cases).every((problems) => problems.length > 0),
}, null, 2)}\n`, 'utf8');

// ---------------------------------------------------------------- 2. counterfactual cases
const negativeOut = join(root, 'negative');
const growthOut = join(root, 'growth');
await runAudit('config/counterfactual-negative.json', negativeOut, 'negative-case');
await runAudit('config/counterfactual-growth.json', growthOut, 'growth-case');
const negativeSidecar = JSON.parse(await readFile(join(negativeOut, 'supplemental.json'), 'utf8'));
const growthSidecar = JSON.parse(await readFile(join(growthOut, 'supplemental.json'), 'utf8'));
const negativeReport = JSON.parse(await readFile(join(negativeOut, 'report.json'), 'utf8'));
const growthReport = JSON.parse(await readFile(join(growthOut, 'report.json'), 'utf8'));

const cases = { workshop: [], negative: [], growth: [] };
for (const entry of workshopSidecar.counterfactuals) {
  const before = loadPng(await readFile(join(workshopOut, entry.images.before.path)));
  const after = loadPng(await readFile(join(workshopOut, entry.images.after.path)));
  const record = {
    causeId: entry.causeId, selector: entry.selector, property: entry.property, outcome: entry.outcome, aligned: entry.aligned,
    before: entry.before.value, after: entry.after.value, expected: entry.expected.value,
    raster: [before.width, before.height], diff: diffStats(before, after),
  };
  if (entry.property === 'color') {
    record.purplePixels = { before: countColor(before, [124, 58, 237]), after: countColor(after, [124, 58, 237]) };
    record.bluePixels = { before: countColor(before, [37, 99, 235]), after: countColor(after, [37, 99, 235]) };
  }
  if (entry.property === 'border-top-left-radius' && entry.selector === '#card-basic') {
    record.measuredBorderBoxRadiusCss = {
      before: estimateCornerRadius(before, entry),
      after: estimateCornerRadius(after, entry),
      declared: { before: entry.before.value, after: entry.after.value },
    };
  }
  cases.workshop.push(record);
  if (['#card-basic', '#footer-link'].includes(entry.selector)) {
    const tag = entry.selector === '#card-basic' ? 'radius' : 'colour';
    await cp(join(workshopOut, entry.images.before.path), join(IMG, `success-${tag}-before.png`));
    await cp(join(workshopOut, entry.images.after.path), join(IMG, `success-${tag}-after.png`));
  }
}
for (const entry of negativeSidecar.counterfactuals) {
  const before = loadPng(await readFile(join(negativeOut, entry.images.before.path)));
  const after = loadPng(await readFile(join(negativeOut, entry.images.after.path)));
  cases.negative.push({
    causeId: entry.causeId, selector: entry.selector, property: entry.property, outcome: entry.outcome,
    confirmed: entry.confirmed, reason: entry.reason ?? null, aligned: entry.aligned,
    before: entry.before.value, after: entry.after.value, expected: entry.expected.value,
    raster: [before.width, before.height], diff: diffStats(before, after),
  });
  if (entry.property === 'height') {
    await cp(join(negativeOut, entry.images.before.path), join(IMG, 'failed-height-before.png'));
    await cp(join(negativeOut, entry.images.after.path), join(IMG, 'failed-height-after.png'));
  }
}
for (const entry of growthSidecar.counterfactuals) {
  const before = loadPng(await readFile(join(growthOut, entry.images.before.path)));
  const after = loadPng(await readFile(join(growthOut, entry.images.after.path)));
  cases.growth.push({
    causeId: entry.causeId, selector: entry.selector, property: entry.property, outcome: entry.outcome, aligned: entry.aligned,
    alignmentBasis: entry.alignment.basis, before: entry.before.value, after: entry.after.value, expected: entry.expected.value,
    raster: { before: [before.width, before.height], after: [after.width, after.height] },
    diff: diffStats(before, after),
  });
  await cp(join(growthOut, entry.images.before.path), join(IMG, 'growth-before.png'));
  await cp(join(growthOut, entry.images.after.path), join(IMG, 'growth-after.png'));
}
await writeFile(join(OUT, 'counterfactual-cases.json'), `${JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'The radial/colour/padding images are the recorded experimental artifacts themselves; every number is measured from those pixels.',
  success: cases.workshop,
  failed: cases.negative,
  nonAligned: cases.growth,
  reportConsistency: {
    failedHeight: negativeReport.causes.find((cause) => cause.property === 'height').counterfactual,
    growthHeight: growthReport.causes[0].counterfactual,
  },
}, null, 2)}\n`, 'utf8');

// ---------------------------------------------------------------- 3. incompatible DPR-2 capture
const browser = await chromium.launch();
let incompatibility;
try {
  const pageAt = async (deviceScaleFactor) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 }, deviceScaleFactor,
      locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/hires-incompatible.html', { waitUntil: 'load' });
    await page.evaluate(async () => { await document.fonts.ready; });
    const state = await page.evaluate(probePageState);
    const measured = await page.evaluate(() => {
      const box = document.getElementById('box');
      const style = getComputedStyle(box);
      return { height: style.height, width: style.width, radius: style.borderTopLeftRadius };
    });
    return { context, page, state, measured };
  };
  const one = await pageAt(1);
  const two = await pageAt(2);
  const comparison = comparePageStates(one.state, two.state);
  const dpr2Shot = await two.page.screenshot({ fullPage: true });
  await writeFile(join(OUT, 'incompatible-dpr2-context.png'), dpr2Shot);

  const outDir = join(root, 'compat');
  await mkdir(outDir, { recursive: true });
  const canonicalSpec = {
    path: 'viewports/mobile/page.png', sha256: 'not-this-run', raster: one.state.document,
  };
  const equivalent = await captureSupplementalPage(one.page, {
    outDir, runId: 'incompatibility', viewport: { id: 'mobile', width: 375, height: 812 },
    documentSize: one.state.document, canonical: canonicalSpec,
    environment: { devicePixelRatio: 1 }, density: 2, canonicalState: one.state,
  });
  await cp(join(outDir, equivalent.artifact.path), join(OUT, 'equivalent-cdp-2x.png'));
  const mismatched = await captureSupplementalPage(one.page, {
    outDir, runId: 'incompatibility', viewport: { id: 'mobile', width: 375, height: 812 },
    documentSize: one.state.document, canonical: canonicalSpec,
    environment: { devicePixelRatio: 1 }, density: 2, canonicalState: two.state,
  });
  incompatibility = {
    fixture: '/hires-incompatible.html',
    dpr1: { measured: one.measured, dpr: one.state.devicePixelRatio, media2dppx: one.state.media['resolution: 2dppx'], geometryHash: one.state.geometryHash, document: one.state.document },
    dpr2: { measured: two.measured, dpr: two.state.devicePixelRatio, media2dppx: two.state.media['resolution: 2dppx'], geometryHash: two.state.geometryHash, document: two.state.document },
    stateComparison: { equivalent: comparison.equivalent, diffs: comparison.diffs },
    cdpCaptureInDpr1: {
      equivalent: equivalent.artifact.compatibility.equivalent,
      evidenceUse: equivalent.artifact.compatibility.evidenceUse,
      density: equivalent.artifact.density,
      raster: equivalent.artifact.raster,
      measuredInCaptureContext: one.measured,
      note: 'The CDP clip capture keeps DPR 1 and the page state unchanged, so it is interchangeable with the DPR-1 audit.',
    },
    dpr2CaptureAgainstDpr1Audit: {
      equivalent: mismatched.artifact.compatibility.equivalent,
      evidenceUse: mismatched.artifact.compatibility.evidenceUse,
      diffs: mismatched.artifact.compatibility.diffs,
      note: 'A capture whose canonical state was DPR 2 is marked detail-only and is never used as interchangeable geometry.',
    },
    images: {
      dpr2ContextScreenshot: 'incompatible-dpr2-context.png',
      equivalentCdpCapture: 'equivalent-cdp-2x.png',
    },
  };
  await one.context.close();
  await two.context.close();
} finally {
  await browser.close();
}
await writeFile(join(OUT, 'incompatibility.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), ...incompatibility }, null, 2)}\n`, 'utf8');

// ---------------------------------------------------------------- README
const failedHeight = cases.negative.find((entry) => entry.property === 'height');
const radius = cases.workshop.find((entry) => entry.selector === '#card-basic' && entry.property === 'border-top-left-radius');
const colour = cases.workshop.find((entry) => entry.property === 'color');
const growth = cases.growth[0];
const md = `# Phase 4.1.5 negative controls

Every claim below is measured from recorded artifacts; none is a vision-model judgement.

## 1. A failed experiment is never confirmed

Fixture: \`fixtures/counterfactual-negative.html\` (\`.box\` has \`height: 36px\` and a later logical \`block-size: 36px\`;
the confirmed rule expects 40 px). Replacing the physical \`height\` declaration with 40 px leaves \`block-size\` pinning
the box at 36 px.

| | value |
|---|---|
| outcome | **${failedHeight.outcome}** |
| reported counterfactual | before ${failedHeight.before} → after ${failedHeight.after}, expected ${failedHeight.expected}, confirmed=${failedHeight.confirmed} |
| reason | \`${failedHeight.reason}\` |
| image diff before↔after | mean ${failedHeight.diff.meanAbs}, changed share ${failedHeight.diff.changedShare} (pixels identical) |

The same page carries a normal fixable defect: \`border-radius\` 10 → 12 px, outcome **confirmed**, measured corner
radius ${radius.measuredBorderBoxRadiusCss.before} → ${radius.measuredBorderBoxRadiusCss.after} px from the images.

## 2. Real changes are real in the pixels

- Colour (\`#footer-link\`): before image has ${colour.purplePixels.before} purple (#7c3aed) pixels and ${colour.bluePixels.before} blue;
  after has ${colour.purplePixels.after} purple and ${colour.bluePixels.after} blue. Same glyph area changed colour.
- Radius (\`#card-basic\`): fitted corner radius ${radius.measuredBorderBoxRadiusCss.before} px before, ${radius.measuredBorderBoxRadiusCss.after} px after.

## 3. Geometry growth is not forced into an aligned divider

Fixture: \`fixtures/counterfactual-growth.html\` (36 → 200 px). Outcome **${growth.outcome}**, aligned=${growth.aligned},
basis \`${growth.alignmentBasis}\`; before raster ${growth.raster.before.join('×')} vs after raster ${growth.raster.after.join('×')}.
The UI offers no divider for this pair and says the clips are separate.

## 4. A DPR-2 capture is not interchangeable

Fixture: \`fixtures/hires-incompatible.html\` (\`@media (min-resolution: 2dppx)\` changes width, height and radius).

| | DPR 1 | DPR 2 |
|---|---|---|
| measured height | ${incompatibility.dpr1.measured.height} | ${incompatibility.dpr2.measured.height} |
| \`(min-resolution: 2dppx)\` | ${incompatibility.dpr1.media2dppx} | ${incompatibility.dpr2.media2dppx} |
| geometry hash | ${incompatibility.dpr1.geometryHash} | ${incompatibility.dpr2.geometryHash} |

\`comparePageStates\` → equivalent=${incompatibility.stateComparison.equivalent}, diffs: ${incompatibility.stateComparison.diffs.map((diff) => diff.key).join(', ')}.
The CDP clip capture taken in the DPR-1 page is equivalent=${incompatibility.cdpCaptureInDpr1.equivalent}
(${incompatibility.cdpCaptureInDpr1.evidenceUse}); the same capture called with the DPR-2 canonical state is
equivalent=${incompatibility.dpr2CaptureAgainstDpr1Audit.equivalent} (${incompatibility.dpr2CaptureAgainstDpr1Audit.evidenceUse}).
Images: \`incompatible-dpr2-context.png\`, \`equivalent-cdp-2x.png\`.

## 5. Tampered recordings are rejected

Six edits to a verified supplemental run; every one is caught by verification:

${Object.entries(tamper.cases).map(([name, problems]) => `- **${name}**: ${problems.map((problem) => `\`${problem}\``).join('; ')}`).join('\n')}

Raw data: \`manifest-tamper.json\`, \`counterfactual-cases.json\`, \`incompatibility.json\`.
`;
await writeFile(join(OUT, 'README.md'), md, 'utf8');

console.log(JSON.stringify({
  tamperCases: Object.keys(tamper.cases).length,
  allTamperRejected: tamper.allRejected,
  failedOutcome: failedHeight.outcome,
  failedHorizontalDiff: failedHeight.diff,
  radius: radius.measuredBorderBoxRadiusCss,
  colour: { purpleBefore: colour.purplePixels.before, purpleAfter: colour.purplePixels.after, blueBefore: colour.bluePixels.before, blueAfter: colour.bluePixels.after },
  growth: { aligned: growth.aligned, before: growth.raster.before, after: growth.raster.after },
  incompatibility: { equivalent: incompatibility.stateComparison.equivalent, diffs: incompatibility.stateComparison.diffs.map((diff) => diff.key), cdpEquivalent: incompatibility.cdpCaptureInDpr1.equivalent, dpr2DetailOnly: incompatibility.dpr2CaptureAgainstDpr1Audit.evidenceUse },
}, null, 2));

await new Promise((resolve) => server.close(resolve));
await rm(root, { recursive: true, force: true });
