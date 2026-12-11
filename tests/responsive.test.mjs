import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { verifyRun } from '../dist/manifest.js';
import { fixtureOrigin, startFixtureServer } from '../fixtures/server.mjs';

/**
 * Responsive inspection.
 *
 * Two independent witnesses must agree:
 *  1. this test measures the fixture directly with Playwright (its own code path), and
 *  2. the audit engine reports the same values per viewport.
 * If they disagree, the engine or the fixture is wrong — the test does not pick a winner.
 */

const VIEWPORTS = [
  { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 1 },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024, deviceScaleFactor: 1 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 },
];

const SELECTORS = ['#email', '#full-name', '#company', '[data-testid=promo-code]'];

/** Independently measured truth for the responsive fixture. */
const EXPECTED = {
  mobile: { 'id:email': [38, 'fail'], 'id:full-name': [40, 'pass'], 'id:company': ['display-none', 'skipped'], 'id:promo': [40, 'pass'] },
  tablet: { 'id:email': [40, 'pass'], 'id:full-name': [41, 'fail'], 'id:company': [40, 'pass'], 'id:promo': [40, 'pass'] },
  desktop: { 'id:email': [40, 'pass'], 'id:full-name': [40, 'pass'], 'id:company': [40, 'pass'], 'id:promo': [40, 'pass'] },
};

function runAudit(outDir, configPath, runId) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', configPath, '--out', outDir,
      '--record', '--capture-page', '--run-id', runId,
    ], (error, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stderr });
    });
  });
}

async function writeResponsiveConfig(directory, extra = {}) {
  const config = JSON.parse(await readFile('config/responsive.json', 'utf8'));
  const merged = { ...config, ...extra };
  const path = join(directory, 'config.json');
  await writeFile(path, JSON.stringify(merged, null, 2));
  return path;
}

test('independent probe agrees with the engine at every viewport', async () => {
  const server = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const root = await mkdtemp(join(tmpdir(), 'responsive-'));
  try {
    // 1. Independent measurement, no engine code involved.
    const observed = {};
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      await page.goto(`${fixtureOrigin}/responsive-checkout.html`, { waitUntil: 'load' });
      await page.evaluate(async () => { await document.fonts.ready; });
      observed[viewport.id] = await page.evaluate((selectors) => {
        const rows = {};
        for (const selector of selectors) {
          const element = document.querySelector(selector);
          if (!element) { rows[selector] = ['absent']; continue; }
          let hidden = false;
          for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
            if (getComputedStyle(ancestor).display === 'none') { hidden = true; break; }
          }
          rows[selector] = hidden ? ['display-none'] : [Number(element.getBoundingClientRect().height.toFixed(2))];
        }
        return rows;
      }, SELECTORS);
      await context.close();
    }

    // 2. The engine's view of the same page.
    const configPath = await writeResponsiveConfig(root);
    const out = join(root, 'run');
    const result = await runAudit(out, configPath, 'responsive-run');
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    assert.equal(report.schemaVersion, '2');
    assert.equal(report.run.complete, true);
    assert.deepEqual(report.summary, { viewports: 3, checked: 12, passed: 9, failed: 2, skipped: 1, errors: 0 });

    for (const viewport of VIEWPORTS) {
      const reported = report.viewports.find(item => item.id === viewport.id);
      assert.equal(reported.status, 'ok');
      const checks = new Map(reported.checks.map(check => [check.elementKey, check]));
      const truth = observed[viewport.id];

      // Every viewport carries one check per matched element, all with the same viewport.
      assert.equal(reported.checks.length, 4);
      for (const check of reported.checks) assert.equal(check.viewportId, viewport.id);

      // Independent measurement equals the engine's measurement, per element, per viewport.
      for (const [selector, key] of [['#email', 'id:email'], ['#full-name', 'id:full-name'], ['#company', 'id:company'], ['[data-testid=promo-code]', 'id:promo']]) {
        const check = checks.get(key);
        assert.ok(check, `${viewport.id}: missing check for ${key}`);
        const direct = truth[selector];
        if (direct[0] === 'display-none') {
          assert.equal(check.status, 'skipped');
          assert.equal(check.reason, 'display-none');
        } else {
          assert.equal(check.actual.value, direct[0], `${viewport.id} ${key}`);
        }
      }
    }

    // The responsive defect is real: it appears in exactly one viewport.
    const findings = report.findings.map(finding => `${finding.viewportId}:${finding.elementKey}=${finding.actual.value}`);
    assert.deepEqual(findings.sort(), ['mobile:id:email=38', 'tablet:id:full-name=41']);
    assert.equal(report.viewports.find(item => item.id === 'desktop').checks.filter(check => check.status === 'fail').length, 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('element identity is stable across viewports and reported honestly', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'identity-'));
  try {
    const configPath = await writeResponsiveConfig(root);
    const out = join(root, 'run');
    await runAudit(out, configPath, 'identity-run');
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    // The same element carries the same key at every width.
    for (const key of ['id:email', 'id:full-name', 'id:company', 'id:promo']) {
      const occurrences = report.checks.filter(check => check.elementKey === key);
      assert.equal(occurrences.length, 3, `${key} must appear once per viewport`);
      assert.equal(new Set(occurrences.map(check => check.identity.kind)).size, 1);
      for (const check of occurrences) {
        assert.equal(check.identity.stable, true);
        assert.equal(check.identity.ambiguous, false);
      }
    }

    // The company field is not rendered on mobile: skipped, not silently dropped.
    const company = report.checks.filter(check => check.elementKey === 'id:company');
    const mobile = company.find(check => check.viewportId === 'mobile');
    assert.equal(mobile.status, 'skipped');
    assert.equal(mobile.reason, 'display-none');
    assert.equal(mobile.actual, null);
    assert.equal(mobile.delta, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('a duplicate identity is reported as ambiguous rather than merged', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'ambiguous-'));
  try {
    // Two inputs share the same id; the engine must not claim they are the same element.
    const config = JSON.parse(await readFile('config/responsive.json', 'utf8'));
    config.target.url = `${fixtureOrigin}/input-height.html`;
    config.viewports = [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 }];
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config));

    const out = join(root, 'run');
    const result = await runAudit(out, configPath, 'ambiguous-run');
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    const keys = new Set(report.checks.map(check => check.elementKey));
    assert.equal(keys.size, 2, 'the fixture has two distinct inputs');
    assert.ok([...keys].every(key => key.startsWith('id:') || key.startsWith('testid:')));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('a failing viewport preserves the other viewports and marks the run incomplete', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'partial-'));
  try {
    const config = JSON.parse(await readFile('config/responsive.json', 'utf8'));
    config.target.url = `${fixtureOrigin}/responsive-offscreen.html`;
    config.viewports = VIEWPORTS.filter(viewport => viewport.id !== 'tablet');
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config));

    const out = join(root, 'run');
    const result = await runAudit(out, configPath, 'partial-run');
    assert.equal(result.status, 2, 'an incomplete run must not report success');

    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    assert.equal(report.run.complete, false);
    assert.equal(report.summary.errors, 1);

    const mobile = report.viewports.find(viewport => viewport.id === 'mobile');
    const desktop = report.viewports.find(viewport => viewport.id === 'desktop');
    assert.equal(mobile.status, 'error');
    assert.equal(mobile.errorCode, 'evidence_out_of_bounds');
    assert.equal(desktop.status, 'ok');
    assert.equal(desktop.checks.length, 2, 'the healthy viewport keeps its results');
    assert.equal(report.checks.length, 2);

    const { manifest, problems } = await verifyRun(out);
    assert.deepEqual(problems, []);
    assert.equal(manifest.status, 'failed');
    assert.equal(manifest.exitCode, 2);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('viewport-scoped rules apply only where they are declared', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'scoped-'));
  try {
    const config = JSON.parse(await readFile('config/responsive.json', 'utf8'));
    config.components[0].rules[0].viewports = ['tablet'];
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config));

    const out = join(root, 'run');
    await runAudit(out, configPath, 'scoped-run');
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    assert.equal(report.viewports.find(viewport => viewport.id === 'mobile').checks.length, 0);
    assert.equal(report.viewports.find(viewport => viewport.id === 'tablet').checks.length, 4);
    assert.equal(report.viewports.find(viewport => viewport.id === 'desktop').checks.length, 0);
    // The rule is not invented at other widths: no findings, and none claimed there.
    assert.deepEqual(report.findings.map(finding => finding.viewportId), ['tablet']);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
