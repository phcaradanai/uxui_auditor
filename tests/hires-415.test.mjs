import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { startFixtureServer } from '../fixtures/server.mjs';
import { verifyRun } from '../dist/manifest.js';
import { parseConfig } from '../dist/config.js';
import { captureSupplementalPage, comparePageStates } from '../dist/supplemental.js';

/**
 * Phase 4.1.5 / work packages A, B, J — supplemental high-resolution evidence.
 *
 * The contract under test:
 *   - additive: a supplemental run leaves the report and every canonical artifact unchanged;
 *   - complete: the sidecar records identity, checksum, source, CSS and raster dimensions,
 *     density, bounds, scroll, origin, mapping, environment, state and canonical relation;
 *   - genuine: the 2× capture is real raster detail, not an interpolation, in the same page state;
 *   - compatible: a capture of a different page state is marked and never interchangeable;
 *   - optional: old recordings have no sidecar and stay readable; the CLI/config default is off.
 */

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readPng = (bytes) => PNG.sync.read(bytes);

const server = await startFixtureServer();
const root = await mkdtemp(join(tmpdir(), 'hires-415-'));

function runAudit(config, out, runId, extra = []) {
  return new Promise((resolve) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', config, '--out', out, '--record', '--capture-page', '--run-id', runId, ...extra,
    ], (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }));
  });
}

async function walk(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await walk(join(dir, entry.name), rel));
    else files.push(rel);
  }
  return files.sort();
}

const baselineOut = join(root, 'baseline');
const evidenceOut = join(root, 'evidence');
const incompatibleOut = join(root, 'incompatible');
const baselineResult = await runAudit('config/workshop-v4.json', baselineOut, 'hires-baseline');
const evidenceResult = await runAudit('config/workshop-v4-evidence.json', evidenceOut, 'hires-evidence');
const incompatibleResult = await runAudit('config/hires-incompatible.json', incompatibleOut, 'hires-incompatible');
const evidenceReport = JSON.parse(await readFile(join(evidenceOut, 'report.json'), 'utf8'));
const evidenceSupplemental = JSON.parse(await readFile(join(evidenceOut, 'supplemental.json'), 'utf8'));

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------- additive contract

test('supplemental evidence is additive: every canonical artifact and the report stay identical', async () => {
  assert.equal(baselineResult.status, 1, baselineResult.stderr);
  assert.equal(evidenceResult.status, 1, evidenceResult.stderr);

  // Canonical screenshots and page snapshots are byte-identical between the two runs.
  const canonicalFiles = async (dir) => (await walk(dir)).filter((file) => file.startsWith('viewports/'));
  const filesA = await canonicalFiles(baselineOut);
  const filesB = await canonicalFiles(evidenceOut);
  assert.deepEqual(filesB, filesA, 'both runs produce the same canonical artifact set');
  for (const file of filesA) {
    assert.equal(
      sha(await readFile(join(evidenceOut, file))), sha(await readFile(join(baselineOut, file))),
      `canonical artifact changed by supplemental capture: ${file}`,
    );
  }

  // The report differs only in run identity, timing and the config hash.
  const strip = (report) => {
    const copy = JSON.parse(JSON.stringify(report));
    delete copy.run.id;
    delete copy.run.startedAt;
    delete copy.run.durationMs;
    delete copy.run.configSha256;
    delete copy.run.analysis.durationMs;
    return copy;
  };
  assert.deepEqual(strip(evidenceReport), strip(JSON.parse(await readFile(join(baselineOut, 'report.json'), 'utf8'))),
    'the report schema and values are unchanged by supplemental evidence');

  // The sidecar is the only addition.
  await assert.rejects(readFile(join(baselineOut, 'supplemental.json')), 'a standard run writes no sidecar');
  assert.equal(evidenceSupplemental.schemaVersion, '1');
  assert.equal(evidenceSupplemental.kind, 'supplemental-evidence');
  assert.equal(evidenceReport.schemaVersion, '4');
  assert.equal(evidenceReport.checks.length, 408);
  assert.equal(evidenceReport.findings.length, 28);
});

test('the sidecar records identity, checksum, source, geometry, density, mapping, state and canonical relation', async () => {
  const report = evidenceReport;
  const sidecar = evidenceSupplemental;
  assert.equal(sidecar.runId, 'hires-evidence');
  assert.equal(sidecar.capture.method, 'cdp-page-capture-screenshot-clip');
  assert.equal(sidecar.capture.density, 2);
  assert.equal(sidecar.capture.densityUnit, 'rasterPxPerCssPx');
  assert.equal(sidecar.capture.canonicalDensity, 1);
  assert.equal(sidecar.capture.canonicalReplaced, false);
  assert.equal(sidecar.capture.sidecarOnly, true);
  assert.equal(sidecar.capture.highResolution, true);
  assert.equal(sidecar.capture.counterfactualVisuals, true);
  assert.equal(sidecar.capture.analysisCounterfactual, true);
  for (const key of ['toolVersion', 'node', 'playwright', 'chromium']) {
    assert.ok(sidecar.generator[key], `generator.${key} is recorded`);
  }
  assert.equal(sidecar.pages.length, 3);
  assert.deepEqual(sidecar.pages.map((page) => page.viewportId), ['mobile', 'tablet', 'desktop']);

  for (const page of sidecar.pages) {
    const reportViewport = report.viewports.find((viewport) => viewport.id === page.viewportId);
    const bytes = await readFile(join(evidenceOut, page.path));
    assert.equal(page.sha256, sha(bytes), `${page.id}: checksum matches the file`);
    assert.equal(page.bytes, bytes.length);
    assert.equal(page.runId, 'hires-evidence');
    assert.equal(page.role, 'page-snapshot-2x');
    assert.ok(page.path.startsWith('supplemental/pages/'));
    assert.equal(page.density, 2);
    assert.deepEqual(page.css.viewport, { width: reportViewport.width, height: reportViewport.height });
    assert.deepEqual(page.css.document, reportViewport.snapshot.documentSize);
    const png = readPng(bytes);
    assert.deepEqual(page.raster, { width: png.width, height: png.height }, 'recorded raster matches the PNG');
    assert.equal(page.raster.width, page.css.document.width * 2);
    assert.equal(page.raster.height, page.css.document.height * 2);
    assert.deepEqual(page.capture.boundsCss, { x: 0, y: 0, ...page.css.document });
    assert.deepEqual(page.capture.originCss, { x: 0, y: 0 });
    assert.deepEqual(page.capture.scroll, { x: 0, y: 0 });
    assert.equal(page.capture.mode, 'full-page');
    assert.equal(page.capture.mapping.scaleX, 2);
    assert.equal(page.capture.mapping.scaleY, 2);
    assert.equal(page.capture.mapping.rasterToCss, 'css = raster / 2');
    assert.equal(page.environment.devicePixelRatio, 1, 'the page is captured at its canonical DPR');
    assert.equal(page.environment.chromium, report.run.chromiumVersion);
    assert.equal(page.state.devicePixelRatio, 1);
    assert.match(page.state.geometryHash, /^[0-9a-f]{8}$/);
    assert.match(page.state.textHash, /^[0-9a-f]{8}$/);
    assert.equal(page.state.media['resolution: 2dppx'], false);
    assert.equal(page.state.media['max-width: 900px'], page.viewportId !== 'desktop');
    assert.ok(page.state.elementCount > 40);
    // relationship to the canonical artifact
    assert.equal(page.canonical.path, reportViewport.snapshot.path);
    assert.equal(page.canonical.sha256, reportViewport.snapshot.sha256);
    assert.deepEqual(page.canonical.raster, page.css.document);
    // compatibility is measured, not asserted
    assert.equal(page.compatibility.equivalent, true, `${page.id}: same state as canonical`);
    assert.equal(page.compatibility.basis, 'same-page-state-probe');
    assert.equal(page.compatibility.evidenceUse, 'interchangeable-geometry');
    assert.deepEqual(page.compatibility.diffs, []);
    assert.ok(page.compatibility.checks.includes('geometryHash'));
    assert.ok(page.compatibility.checks.includes('media'));
  }
  const verified = await verifyRun(evidenceOut);
  assert.deepEqual(verified.problems, []);
  assert.ok(verified.manifest.artifacts.some((artifact) => artifact.role === 'supplemental-manifest'));
  assert.equal(verified.manifest.artifacts.filter((artifact) => artifact.role === 'supplemental-page').length, 3);
});

test('the high-resolution capture is real raster detail, not an interpolation', async () => {
  const page = evidenceSupplemental.pages.find((entry) => entry.viewportId === 'mobile');
  const big = readPng(await readFile(join(evidenceOut, page.path)));
  const small = readPng(await readFile(join(evidenceOut, page.canonical.path)));

  // Same picture: box-downsampling the 2x capture reproduces the canonical capture.
  let total = 0;
  let count = 0;
  for (let y = 0; y < small.height; y++) {
    for (let x = 0; x < small.width; x++) {
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          sum += big.data[((y * 2 + dy) * big.width + (x * 2 + dx)) * 4 + channel];
        }
        total += Math.abs(sum / 4 - small.data[(y * small.width + x) * 4 + channel]);
        count += 1;
      }
    }
  }
  const meanDifference = total / count;
  assert.ok(meanDifference < 2.0, `downsampled 2x vs canonical mean difference ${meanDifference.toFixed(3)}`);

  // Sharper: a button-label crop at 2x has edges the bicubic upscale of the canonical image cannot
  // produce. Compare the strongest luminance edge and the 99th percentile.
  const button = evidenceReport.checks.find((check) => check.viewportId === 'mobile'
    && check.selector === '#basic-cta' && check.property === 'height');
  const rect = button.elementRect;
  const sharpness = (png, x0, y0, w, h) => {
    const lum = (px, py) => {
      const index = (py * png.width + px) * 4;
      return 0.2126 * png.data[index] + 0.7152 * png.data[index + 1] + 0.0722 * png.data[index + 2];
    };
    const gradients = [];
    let max = 0;
    for (let y = y0; y < y0 + h - 1; y++) {
      for (let x = x0; x < x0 + w - 1; x++) {
        const magnitude = Math.hypot(lum(x + 1, y) - lum(x, y), lum(x, y + 1) - lum(x, y));
        gradients.push(magnitude);
        if (magnitude > max) max = magnitude;
      }
    }
    gradients.sort((a, b) => a - b);
    return { max, p99: gradients[Math.floor(gradients.length * 0.99)] };
  };
  const upscaled = new PNG({ width: small.width * 2, height: small.height * 2 });
  for (let y = 0; y < upscaled.height; y++) {
    for (let x = 0; x < upscaled.width; x++) {
      const sx = x / 2; const sy = y / 2;
      const x0 = Math.floor(sx); const y0 = Math.floor(sy);
      const x1 = Math.min(small.width - 1, x0 + 1); const y1 = Math.min(small.height - 1, y0 + 1);
      const fx = sx - x0; const fy = sy - y0;
      for (let channel = 0; channel < 4; channel++) {
        const at = (px, py) => small.data[(py * small.width + px) * 4 + channel];
        const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
        const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
        upscaled.data[(y * upscaled.width + x) * 4 + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  const real = sharpness(big, rect.x * 2, rect.y * 2, rect.width * 2, rect.height * 2);
  const fake = sharpness(upscaled, rect.x * 2, rect.y * 2, rect.width * 2, rect.height * 2);
  assert.ok(real.max > fake.max * 1.4,
    `real 2x edge ${real.max.toFixed(1)} must be far sharper than the bicubic upscale ${fake.max.toFixed(1)}`);
  assert.ok(real.p99 > fake.p99 * 1.3,
    `real 2x p99 edge ${real.p99.toFixed(1)} vs upscale ${fake.p99.toFixed(1)}`);
  // A genuine capture also carries more intensity levels in the text area than the 1x image does.
  const levels = (png, x0, y0, w, h) => {
    const seen = new Set();
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const index = (y * png.width + x) * 4;
        seen.add(Math.round(0.2126 * png.data[index] + 0.7152 * png.data[index + 1] + 0.0722 * png.data[index + 2]));
      }
    }
    return seen.size;
  };
  const bigLevels = levels(big, rect.x * 2, rect.y * 2, rect.width * 2, rect.height * 2);
  const smallLevels = levels(small, rect.x, rect.y, rect.width, rect.height);
  assert.ok(bigLevels > smallLevels * 1.5, `2x crop has ${bigLevels} luminance levels vs ${smallLevels} at 1x`);
});

test('the CSS-to-raster mapping holds for real elements', async () => {
  const page = evidenceSupplemental.pages.find((entry) => entry.viewportId === 'mobile');
  const big = readPng(await readFile(join(evidenceOut, page.path)));
  const at = (png, cssX, cssY) => {
    const x = Math.round(cssX * 2);
    const y = Math.round(cssY * 2);
    const index = (y * png.width + x) * 4;
    return [png.data[index], png.data[index + 1], png.data[index + 2]];
  };
  const card = evidenceReport.checks.find((check) => check.viewportId === 'mobile'
    && check.selector === '#card-basic' && check.property === 'border-top-left-radius');
  const button = evidenceReport.checks.find((check) => check.viewportId === 'mobile'
    && check.selector === '#basic-cta' && check.property === 'height');
  const rect = card.elementRect;
  // centre of the card is its white fill
  assert.deepEqual(at(big, rect.x + rect.width / 2, rect.y + rect.height / 2), [255, 255, 255]);
  // 8 CSS px left of the card is the page canvas
  assert.deepEqual(at(big, rect.x - 8, rect.y + rect.height / 2), [241, 245, 249]);
  // the secondary button's fill (#e2e8f0) at its centre
  assert.deepEqual(at(big, button.elementRect.x + button.elementRect.width - 12, button.elementRect.y + button.elementRect.height / 2), [226, 232, 240]);
  // the card's bottom-right corner is white inside the rect and canvas outside it
  assert.deepEqual(at(big, rect.x + rect.width - 6, rect.y + rect.height - 6), [255, 255, 255]);
  assert.deepEqual(at(big, rect.x + rect.width + 10, rect.y + rect.height + 10), [241, 245, 249]);
});

// ---------------------------------------------------------------- compatibility

test('a capture of a different page state is marked incompatible and is not interchangeable', async () => {
  const browser = await chromium.launch();
  try {
    const stateOf = async (deviceScaleFactor) => {
      const context = await browser.newContext({
        viewport: { width: 375, height: 812 }, deviceScaleFactor,
        locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      await page.goto('http://127.0.0.1:4173/hires-incompatible.html', { waitUntil: 'load' });
      await page.evaluate(async () => { await document.fonts.ready; });
      const state = await page.evaluate(await import('../dist/supplemental.js').then((module) => module.probePageState));
      const measured = await page.evaluate(() => {
        const box = document.getElementById('box');
        return { height: getComputedStyle(box).height, width: getComputedStyle(box).width };
      });
      return { context, page, state, measured };
    };
    const canonical = await stateOf(1);
    const dense = await stateOf(2);
    assert.equal(canonical.state.devicePixelRatio, 1);
    assert.equal(dense.state.devicePixelRatio, 2);
    assert.equal(canonical.state.media['resolution: 2dppx'], false);
    assert.equal(dense.state.media['resolution: 2dppx'], true);
    assert.equal(canonical.measured.height, '36px');
    assert.equal(dense.measured.height, '52px', 'the page really behaves differently at DPR 2');
    const comparison = comparePageStates(canonical.state, dense.state);
    assert.equal(comparison.equivalent, false);
    assert.ok(comparison.diffs.some((diff) => diff.key === 'devicePixelRatio'));
    assert.ok(comparison.diffs.some((diff) => diff.key === 'media'));
    assert.ok(comparison.diffs.some((diff) => diff.key === 'geometryHash'));

    // A 2x capture in the DPR-1 page is equivalent; the same call with a canonical state that
    // belongs to the DPR-2 page is marked detail-only, never interchangeable.
    const outDir = await mkdtemp(join(tmpdir(), 'hires-compat-'));
    try {
      const sameState = await captureSupplementalPage(canonical.page, {
        outDir, runId: 'compat', viewport: { id: 'mobile', width: 375, height: 812 },
        documentSize: canonical.state.document,
        canonical: { path: 'viewports/mobile/page.png', sha256: '0'.repeat(64), raster: canonical.state.document },
        environment: { devicePixelRatio: 1 }, density: 2, canonicalState: canonical.state,
      });
      assert.equal(sameState.artifact.compatibility.equivalent, true);
      assert.equal(sameState.artifact.compatibility.evidenceUse, 'interchangeable-geometry');
      assert.equal(sameState.artifact.raster.width, canonical.state.document.width * 2);
      const otherState = await captureSupplementalPage(canonical.page, {
        outDir, runId: 'compat', viewport: { id: 'mobile', width: 375, height: 812 },
        documentSize: canonical.state.document,
        canonical: { path: 'viewports/mobile/page.png', sha256: '0'.repeat(64), raster: canonical.state.document },
        environment: { devicePixelRatio: 1 }, density: 2, canonicalState: dense.state,
      });
      assert.equal(otherState.artifact.compatibility.equivalent, false,
        'a capture whose canonical state was DPR 2 is not interchangeable with the DPR-1 audit');
      assert.equal(otherState.artifact.compatibility.evidenceUse, 'detail-only');
      assert.ok(otherState.artifact.compatibility.diffs.includes('media'));
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
    await canonical.context.close();
    await dense.context.close();
  } finally {
    await browser.close();
  }
});

test('the incompatible fixture still audits at DPR 1 with an equivalent supplemental capture', async () => {
  assert.equal(incompatibleResult.status, 1, incompatibleResult.stderr);
  const report = JSON.parse(await readFile(join(incompatibleOut, 'report.json'), 'utf8'));
  const supplemental = JSON.parse(await readFile(join(incompatibleOut, 'supplemental.json'), 'utf8'));
  const heights = report.findings.filter((finding) => finding.property === 'height').map((finding) => finding.actual.value);
  assert.deepEqual(heights, [36], 'the audit measures the DPR-1 state, not the DPR-2 one');
  assert.equal(supplemental.pages[0].compatibility.equivalent, true);
  assert.equal(supplemental.pages[0].state.media['resolution: 2dppx'], false);
  assert.deepEqual((await verifyRun(incompatibleOut)).problems, []);
});

// ---------------------------------------------------------------- integrity

async function tamperedCopy(name) {
  const target = join(root, `tamper-${name}`);
  await cp(evidenceOut, target, { recursive: true });
  return target;
}

test('manifest verification covers the sidecar, its artifacts and the canonical originals', async () => {
  assert.deepEqual((await verifyRun(evidenceOut)).problems, []);

  // 1. sidecar runId mismatch
  {
    const dir = await tamperedCopy('runid');
    const sidecar = JSON.parse(await readFile(join(dir, 'supplemental.json'), 'utf8'));
    sidecar.runId = 'another-run';
    await writeFile(join(dir, 'supplemental.json'), JSON.stringify(sidecar, null, 2));
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes('belongs to run another-run')), problems.join('\n'));
  }
  // 2. an edited supplemental image
  {
    const dir = await tamperedCopy('image');
    const bytes = await readFile(join(dir, 'supplemental/pages/mobile@2x.png'));
    bytes[bytes.length - 1] ^= 0xff;
    await writeFile(join(dir, 'supplemental/pages/mobile@2x.png'), bytes);
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes('artifact hash mismatch: supplemental/pages/mobile@2x.png')), problems.join('\n'));
    assert.ok(problems.some((problem) => problem.includes('supplemental artifact hash mismatch: supplemental/pages/mobile@2x.png')), problems.join('\n'));
  }
  // 3. an extra file dropped into supplemental/
  {
    const dir = await tamperedCopy('extra');
    await cp(join(dir, 'supplemental/pages/mobile@2x.png'), join(dir, 'supplemental/pages/extra@2x.png'));
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes('undeclared artifact: supplemental/pages/extra@2x.png')), problems.join('\n'));
    assert.ok(problems.some((problem) => problem.includes('not referenced by supplemental.json')), problems.join('\n'));
  }
  // 4. a missing counterfactual image
  {
    const dir = await tamperedCopy('missing');
    const sidecar = JSON.parse(await readFile(join(dir, 'supplemental.json'), 'utf8'));
    const path = sidecar.counterfactuals[0].images.after.path;
    await unlink(join(dir, path));
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes(`missing artifact: ${path}`)), problems.join('\n'));
    assert.ok(problems.some((problem) => problem.includes(`supplemental artifact not in manifest: ${path}`)), problems.join('\n'));
  }
  // 5. the canonical snapshot replaced with the 2x file
  {
    const dir = await tamperedCopy('canonical');
    await cp(join(dir, 'supplemental/pages/mobile@2x.png'), join(dir, 'viewports/mobile/page.png'));
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes('artifact hash mismatch: viewports/mobile/page.png')), problems.join('\n'));
    assert.ok(problems.some((problem) => problem.includes('supplemental canonical artifact changed: viewports/mobile/page.png')), problems.join('\n'));
  }
  // 6. sidecar removed but supplemental images left behind
  {
    const dir = await tamperedCopy('nosidecar');
    await unlink(join(dir, 'supplemental.json'));
    const { problems } = await verifyRun(dir);
    assert.ok(problems.some((problem) => problem.includes('supplemental artifacts exist without supplemental.json')), problems.join('\n'));
  }
});

// ---------------------------------------------------------------- configuration

test('supplemental capture is opt-in through the existing config and CLI conventions', async () => {
  const plain = parseConfig(await readFile('config/workshop-v4.json', 'utf8'));
  assert.equal(plain.evidence, undefined, 'the existing v4 config requests no supplemental capture');
  const withEvidence = parseConfig(await readFile('config/workshop-v4-evidence.json', 'utf8'));
  assert.deepEqual(withEvidence.evidence, { highResolution: true, counterfactualVisuals: true });

  // Invalid evidence blocks are configuration errors, not silent defaults.
  const base = JSON.parse(await readFile('config/workshop-v4.json', 'utf8'));
  assert.throws(() => parseConfig(JSON.stringify({ ...base, evidence: { highResolution: 'yes' } })), /evidence\.highResolution/);
  assert.throws(() => parseConfig(JSON.stringify({ ...base, evidence: { extra: true } })), /evidence/);

  // Flags enable it on a config that does not request it.
  const flagOut = join(root, 'flags');
  const flagged = await runAudit('config/workshop-v4.json', flagOut, 'hires-flags', ['--hi-res-capture', '--counterfactual-visuals']);
  assert.equal(flagged.status, 1, flagged.stderr);
  const sidecar = JSON.parse(await readFile(join(flagOut, 'supplemental.json'), 'utf8'));
  assert.equal(sidecar.capture.highResolution, true);
  assert.equal(sidecar.capture.counterfactualVisuals, true);
  assert.equal(sidecar.pages.length, 3);
  assert.ok(sidecar.counterfactuals.every((entry) => entry.images.before && entry.images.after));

  // The v1 audit path ignores supplemental flags with a note: its output is unchanged.
  const legacyOut = join(root, 'legacy');
  const legacy = await runAudit('config/m1.json', legacyOut, 'hires-legacy', ['--hi-res-capture']);
  assert.equal(legacy.status, 1, legacy.stderr);
  assert.match(legacy.stderr, /supplemental evidence is available for catalog configurations only/);
  await assert.rejects(readFile(join(legacyOut, 'supplemental.json')));
  assert.deepEqual((await verifyRun(legacyOut)).problems, []);
});
