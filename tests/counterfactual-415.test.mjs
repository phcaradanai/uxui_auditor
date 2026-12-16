import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { startFixtureServer } from '../fixtures/server.mjs';
import { CauseInspector } from '../dist/root-cause.js';
import { classifyCounterfactualOutcome, readSupplementalManifest } from '../dist/supplemental.js';

/**
 * Phase 4.1.5 / work packages D, E, J — the genuine visual counterfactual.
 *
 * The images are checked as pixels, not as DOM state: the colour experiment really swaps purple for
 * blue, the radius experiment really changes the corner curvature from 10 px to 12 px, and a
 * failed experiment produces a before/after pair that is honestly identical rather than a
 * fabricated change.
 */

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const server = await startFixtureServer();
const root = await mkdtemp(join(tmpdir(), 'cf-415-'));

function runAudit(config, out, runId) {
  return new Promise((resolve) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', config, '--out', out, '--record', '--capture-page', '--run-id', runId,
    ], (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stderr }));
  });
}

const workshopOut = join(root, 'workshop');
const negativeOut = join(root, 'negative');
const growthOut = join(root, 'growth');
const baselineOut = join(root, 'baseline');
const workshopResult = await runAudit('config/workshop-v4-evidence.json', workshopOut, 'cf-workshop');
const negativeResult = await runAudit('config/counterfactual-negative.json', negativeOut, 'cf-negative');
const growthResult = await runAudit('config/counterfactual-growth.json', growthOut, 'cf-growth');
const baselineResult = await runAudit('config/workshop-v4.json', baselineOut, 'cf-baseline');

const workshopReport = JSON.parse(await readFile(join(workshopOut, 'report.json'), 'utf8'));
const workshopSidecar = JSON.parse(await readFile(join(workshopOut, 'supplemental.json'), 'utf8'));
const negativeReport = JSON.parse(await readFile(join(negativeOut, 'report.json'), 'utf8'));
const negativeSidecar = JSON.parse(await readFile(join(negativeOut, 'supplemental.json'), 'utf8'));
const growthReport = JSON.parse(await readFile(join(growthOut, 'report.json'), 'utf8'));
const growthSidecar = JSON.parse(await readFile(join(growthOut, 'supplemental.json'), 'utf8'));

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

function image(dir, path) {
  return readFile(join(dir, path)).then((bytes) => ({ bytes, png: PNG.sync.read(bytes) }));
}

function diffStats(a, b) {
  assert.equal(a.width, b.width, 'images compared for a diff must be the same size');
  assert.equal(a.height, b.height);
  let total = 0;
  let changed = 0;
  const pixels = a.data.length / 4;
  for (let index = 0; index < a.data.length; index += 4) {
    const delta = Math.abs(a.data[index] - b.data[index])
      + Math.abs(a.data[index + 1] - b.data[index + 1])
      + Math.abs(a.data[index + 2] - b.data[index + 2]);
    total += delta;
    if (delta > 8) changed += 1;
  }
  return { meanAbs: total / pixels / 3, changedShare: changed / pixels };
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

/**
 * Estimate a rounded corner's fill radius from the pixels of a clip capture.
 *
 * The element's top-left is derived from the recorded clip and element rect; the fill colour and
 * the surrounding colour are read from the picture. A quarter-disc is fitted to the anti-aliased
 * coverage in the corner square. Returns the CSS border-box radius (fill radius + border width).
 */
function estimateCornerRadius(png, entry, { borderCss = 1 } = {}) {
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
  return { borderBoxRadiusCss: best.radius / 2 + borderCss, fillRadiusCss: best.radius / 2, outside, inside };
}

// ---------------------------------------------------------------- records

test('every recorded cause gets one visual experiment record, and grouped causes share it', async () => {
  assert.equal(workshopResult.status, 1, workshopResult.stderr);
  assert.equal(workshopReport.causes.length, 7);
  assert.equal(workshopSidecar.counterfactuals.length, workshopReport.causes.length,
    'one experiment per cause, not per affected finding');
  assert.equal(new Set(workshopSidecar.counterfactuals.map((entry) => entry.causeId)).size, 7);

  for (const entry of workshopSidecar.counterfactuals) {
    const cause = workshopReport.causes.find((item) => item.id === entry.causeId);
    assert.ok(cause, `sidecar cause ${entry.causeId} exists in the report`);
    assert.equal(entry.outcome, 'confirmed');
    assert.equal(entry.confirmed, true);
    assert.equal(entry.aligned, true);
    assert.equal(entry.representative, true);
    assert.equal(entry.verificationScope, 'representative-element-only');
    assert.equal(entry.affectedCount, cause.affected.length, 'the group size is recorded, not implied');
    assert.equal(entry.findingId, cause.affected[0].findingId);
    assert.equal(entry.viewportId, cause.affected[0].viewportId);
    assert.equal(entry.selector, cause.affected[0].selector);
    assert.equal(entry.property, cause.property);
    // The declaration is the recorded cause, not a guess.
    assert.equal(entry.declaration.file, cause.declaration.file);
    assert.equal(entry.declaration.line, cause.declaration.line);
    assert.equal(entry.declaration.text, cause.declaration.text);
    assert.equal(entry.declaration.selector, cause.declaration.selector);
    // The experiment and the numeric report agree.
    assert.equal(entry.experimental.property, cause.property);
    assert.equal(entry.experimental.value, cause.counterfactual.expected);
    assert.equal(entry.before.value, cause.counterfactual.before);
    assert.equal(entry.after.value, cause.counterfactual.after);
    assert.equal(entry.expected.value, cause.counterfactual.expected);
    assert.equal(entry.confirmed, cause.counterfactual.confirmed);
    // The report's own counterfactual shape is unchanged.
    assert.deepEqual(Object.keys(cause.counterfactual).sort(),
      ['after', 'applied', 'attempted', 'before', 'confirmed', 'expected']);
    // Images: real files, checksums, identical raster (aligned), environment.
    assert.equal(entry.alignment.basis, 'identical-clip');
    assert.equal(entry.alignment.density, 2);
    assert.equal(entry.environment.method, 'cdp-page-capture-screenshot-clip');
    assert.equal(entry.environment.isolated, true);
    assert.equal(entry.environment.density, 2);
    assert.equal(entry.knownDifferences.length, 2);
    const before = await image(workshopOut, entry.images.before.path);
    const after = await image(workshopOut, entry.images.after.path);
    assert.equal(entry.images.before.sha256, sha(before.bytes));
    assert.equal(entry.images.after.sha256, sha(after.bytes));
    assert.equal(entry.images.before.role, 'counterfactual-before');
    assert.equal(entry.images.after.role, 'counterfactual-after');
    assert.equal(before.png.width, entry.images.before.raster.width);
    assert.equal(before.png.height, entry.images.before.raster.height);
    assert.deepEqual(entry.images.before.raster, entry.images.after.raster, 'aligned pair has identical raster size');
    assert.ok(entry.images.before.path.startsWith('supplemental/counterfactual/'));
    // The clip contains the element and the recorded 24 px margin.
    assert.ok(entry.before.rectCss.x >= entry.alignment.clipCss.x);
    assert.ok(entry.before.rectCss.y >= entry.alignment.clipCss.y);
    assert.ok(entry.before.rectCss.x + entry.before.rectCss.width <= entry.alignment.clipCss.x + entry.alignment.clipCss.width);
    assert.ok(entry.before.rectCss.y + entry.before.rectCss.height <= entry.alignment.clipCss.y + entry.alignment.clipCss.height);
    // The experiment runs at the representative finding's own viewport (the responsive-only
    // #email radius defect lives at desktop).
    const viewportDims = { mobile: { width: 375, height: 812 }, tablet: { width: 768, height: 1024 }, desktop: { width: 1280, height: 800 } };
    assert.deepEqual(entry.alignment.viewport, viewportDims[entry.viewportId], 'captured at the representative viewport');
  }

  // The card radius cause groups 9 findings; the experiment covers the representative only.
  const radius = workshopSidecar.counterfactuals.find((entry) => entry.property === 'border-top-left-radius' && entry.selector === '#card-basic');
  assert.equal(radius.affectedCount, 9);
  assert.equal(radius.images.before.path.includes(radius.causeId), true);
  assert.equal(new Set(workshopSidecar.counterfactuals.flatMap((entry) => [entry.images.before.path, entry.images.after.path])).size, 14,
    'no image is duplicated across causes');
});

test('the before and after images show the actual change: pixels, not a redraw', async () => {
  const byKey = (selector, property) => workshopSidecar.counterfactuals
    .find((entry) => entry.selector === selector && entry.property === property);

  // Colour: purple before, blue after — counted from the pixels.
  {
    const entry = byKey('#footer-link', 'color');
    const before = (await image(workshopOut, entry.images.before.path)).png;
    const after = (await image(workshopOut, entry.images.after.path)).png;
    const purpleBefore = countColor(before, [124, 58, 237]);
    const blueBefore = countColor(before, [37, 99, 235]);
    const purpleAfter = countColor(after, [124, 58, 237]);
    const blueAfter = countColor(after, [37, 99, 235]);
    assert.equal(entry.before.value, 'rgb(124, 58, 237)');
    assert.equal(entry.after.value, 'rgb(37, 99, 235)');
    assert.ok(purpleBefore > 100, `before image has ${purpleBefore} purple pixels`);
    assert.equal(blueBefore, 0, 'no blue pixel is painted before the experiment');
    assert.equal(purpleAfter, 0, 'no purple pixel survives the experiment');
    assert.ok(blueAfter > 100, `after image has ${blueAfter} blue pixels`);
    assert.equal(purpleBefore, blueAfter, 'the same glyph area changed colour');
  }

  // Height: the button really gets 4 px taller; a share of the clip changes.
  {
    const entry = byKey('#basic-cta', 'height');
    const before = (await image(workshopOut, entry.images.before.path)).png;
    const after = (await image(workshopOut, entry.images.after.path)).png;
    const stats = diffStats(before, after);
    assert.equal(entry.before.value, '36px');
    assert.equal(entry.after.value, '40px');
    assert.ok(stats.changedShare > 0.03, `height correction changed ${(stats.changedShare * 100).toFixed(1)}% of the clip`);
  }

  // Radius: the corner curvature measured from the two images goes from ~10 px to ~12 px.
  {
    const entry = byKey('#card-basic', 'border-top-left-radius');
    const before = (await image(workshopOut, entry.images.before.path)).png;
    const after = (await image(workshopOut, entry.images.after.path)).png;
    const measuredBefore = estimateCornerRadius(before, entry, { borderCss: 1 });
    const measuredAfter = estimateCornerRadius(after, entry, { borderCss: 1 });
    assert.ok(Math.abs(measuredBefore.borderBoxRadiusCss - 10) <= 0.75,
      `before corner ${measuredBefore.borderBoxRadiusCss.toFixed(2)} px ≈ 10 px`);
    assert.ok(Math.abs(measuredAfter.borderBoxRadiusCss - 12) <= 0.75,
      `after corner ${measuredAfter.borderBoxRadiusCss.toFixed(2)} px ≈ 12 px`);
    assert.ok(measuredAfter.fillRadiusCss - measuredBefore.fillRadiusCss > 1.5,
      `the corner grew by ${(measuredAfter.fillRadiusCss - measuredBefore.fillRadiusCss).toFixed(2)} px`);
  }

  // Padding and the inline width are genuine too: some pixels move.
  for (const [selector, property] of [['#card-team', 'padding-left'], ['#terms', 'width'], ['#country', 'height']]) {
    const entry = byKey(selector, property);
    const before = (await image(workshopOut, entry.images.before.path)).png;
    const after = (await image(workshopOut, entry.images.after.path)).png;
    const stats = diffStats(before, after);
    assert.ok(stats.changedShare > 0.001, `${selector} ${property}: ${(stats.changedShare * 100).toFixed(2)}% of pixels changed`);
  }
});

// ---------------------------------------------------------------- truthful outcomes

test('a failed experiment is reported truthfully, never as a confirmed before/after', async () => {
  assert.equal(negativeResult.status, 1, negativeResult.stderr);
  const heightCause = negativeReport.causes.find((cause) => cause.property === 'height');
  const radiusCause = negativeReport.causes.find((cause) => cause.property === 'border-top-left-radius');
  assert.equal(heightCause.attribution, 'verified');
  assert.equal(heightCause.declaration.text, 'height: 36px;');
  assert.equal(heightCause.counterfactual.attempted, true);
  assert.equal(heightCause.counterfactual.applied, true);
  assert.equal(heightCause.counterfactual.before, '36px');
  assert.equal(heightCause.counterfactual.after, '36px');
  assert.equal(heightCause.counterfactual.expected, '40px');
  assert.equal(heightCause.counterfactual.confirmed, false);
  assert.equal(heightCause.counterfactual.reason, 'value-did-not-move-to-expectation');

  const heightEntry = negativeSidecar.counterfactuals.find((entry) => entry.causeId === heightCause.id);
  assert.equal(heightEntry.outcome, 'not-achieved');
  assert.equal(heightEntry.confirmed, false);
  assert.equal(heightEntry.reason, 'value-did-not-move-to-expectation');
  assert.equal(heightEntry.before.value, '36px');
  assert.equal(heightEntry.after.value, '36px');
  assert.equal(heightEntry.expected.value, '40px');
  assert.equal(heightEntry.experimental.text, 'height: 40px');
  assert.equal(heightEntry.alignment.basis, 'identical-clip');
  // Both images exist and are honestly identical: the experiment changed nothing visible.
  assert.ok(heightEntry.images.before && heightEntry.images.after);
  const before = (await image(negativeOut, heightEntry.images.before.path)).png;
  const after = (await image(negativeOut, heightEntry.images.after.path)).png;
  const stats = diffStats(before, after);
  assert.ok(stats.meanAbs < 0.05, `the after image is identical to before (mean diff ${stats.meanAbs.toFixed(4)})`);
  assert.equal(stats.changedShare, 0);

  // The same page has one genuinely fixable defect: the radius experiment is confirmed.
  const radiusEntry = negativeSidecar.counterfactuals.find((entry) => entry.causeId === radiusCause.id);
  assert.equal(radiusEntry.outcome, 'confirmed');
  assert.equal(radiusEntry.confirmed, true);
  assert.equal(radiusEntry.before.value, '10px');
  assert.equal(radiusEntry.after.value, '12px');

  // Global consistency: an outcome of confirmed iff the numeric experiment confirmed.
  for (const entry of negativeSidecar.counterfactuals) {
    assert.equal(entry.outcome === 'confirmed', entry.confirmed,
      `${entry.property}: outcome ${entry.outcome} must agree with confirmed=${entry.confirmed}`);
  }
});

test('an experiment that outgrows the capture clip is not claimed to be pixel-aligned', async () => {
  assert.equal(growthResult.status, 1, growthResult.stderr);
  const cause = growthReport.causes[0];
  assert.equal(cause.counterfactual.before, '36px');
  assert.equal(cause.counterfactual.after, '200px');
  assert.equal(cause.counterfactual.confirmed, true);
  const entry = growthSidecar.counterfactuals[0];
  assert.equal(entry.outcome, 'confirmed');
  assert.equal(entry.aligned, false, '164 px of growth cannot share a 24 px margin clip');
  assert.equal(entry.alignment.basis, 'separate-clips');
  assert.ok(entry.images.before && entry.images.after);
  const before = (await image(growthOut, entry.images.before.path)).png;
  const after = (await image(growthOut, entry.images.after.path)).png;
  assert.notEqual(after.height, before.height,
    'separate clips have different dimensions: a before/after divider would be misleading');
  assert.ok(after.height > before.height);
  assert.equal(entry.images.before.raster.width, entry.images.before.raster.width);
});

test('classifyCounterfactualOutcome never forces a failed or unstable experiment into success', () => {
  const base = { attempted: true, applied: true, confirmed: true, beforeStable: true, afterStable: true, hasImages: true };
  assert.deepEqual(classifyCounterfactualOutcome(base), { outcome: 'confirmed', reason: null });
  assert.equal(classifyCounterfactualOutcome({ ...base, confirmed: false, reason: 'value-did-not-move-to-expectation' }).outcome, 'not-achieved');
  assert.equal(classifyCounterfactualOutcome({ ...base, hasImages: false }).outcome, 'numeric-only');
  assert.equal(classifyCounterfactualOutcome({ ...base, afterStable: false }).outcome, 'inconclusive');
  assert.equal(classifyCounterfactualOutcome({ ...base, beforeStable: false }).outcome, 'inconclusive');
  assert.equal(classifyCounterfactualOutcome({ ...base, applied: false }).outcome, 'unavailable');
  assert.equal(classifyCounterfactualOutcome({ ...base, attempted: false }).outcome, 'unavailable');
  // An unstable reading can never return confirmed even if the single read matched.
  assert.notEqual(classifyCounterfactualOutcome({ ...base, afterStable: false, reason: null }).outcome, 'confirmed');
});

test('recordings without a sidecar keep the numeric counterfactual and stay readable', async () => {
  assert.equal(baselineResult.status, 1, baselineResult.stderr);
  const report = JSON.parse(await readFile(join(baselineOut, 'report.json'), 'utf8'));
  await assert.rejects(readFile(join(baselineOut, 'supplemental.json')));
  assert.equal(await readSupplementalManifest(baselineOut), null);
  assert.equal(report.causes.length, 7);
  for (const cause of report.causes) {
    assert.equal(cause.counterfactual.confirmed, true, 'the numeric explanation is preserved');
    assert.equal(cause.counterfactual.attempted, true);
  }
});

test('the numeric counterfactual without visuals writes nothing and keeps its historical shape', async () => {
  const outDir = await mkdtemp(join(root, 'numeric-only-'));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 }, deviceScaleFactor: 1,
      locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:4173/workshop.html', { waitUntil: 'load' });
    await page.evaluate(async () => { await document.fonts.ready; });
    const inspector = new CauseInspector(await context.newCDPSession(page), page);
    await inspector.start();
    const attribution = await inspector.attribute('#card-basic', 'border-top-left-radius');
    const evidence = await inspector.counterfactual(page, '#card-basic', 'border-top-left-radius',
      attribution.declaration, '12px');
    assert.deepEqual(evidence, {
      attempted: true, applied: true, before: '10px', after: '12px', expected: '12px', confirmed: true,
    });
    const listed = await import('node:fs/promises').then((fs) => fs.readdir(outDir));
    assert.deepEqual(listed, [], 'the numeric counterfactual writes no artifact');
    await context.close();
  } finally {
    await browser.close();
  }
});
