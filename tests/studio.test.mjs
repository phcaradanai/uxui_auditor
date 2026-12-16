import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Studio integration — responsive session, driven through the real interface.
 *
 * This is the acceptance test for the Phase 2 experience: a genuine multi-viewport audit,
 * followed live, compared across widths, navigated from finding to evidence, and replayed.
 */
const PORT = 4413;
const BASE = `http://127.0.0.1:${PORT}`;
const REFERENCE_PLATFORM = process.platform === 'win32';
const GOLDEN_SCREENSHOT = '395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d';

async function waitForHealth(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return await response.json();
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Studio server did not become healthy');
}

async function withStudio(callback) {
  const runsDir = await mkdtemp(join(tmpdir(), 'studio-runs-'));
  const child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    cwd: process.cwd(),
    env: { ...process.env, STUDIO_RUNS: runsDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  try {
    await waitForHealth();
    await callback(output);
  } finally {
    child.kill();
    await new Promise(resolve => child.once('close', resolve));
    await rm(runsDir, { recursive: true, force: true });
  }
}

async function runResponsiveAudit(page) {
  await page.locator('.fixture', { hasText: 'Responsive checkout' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
    null, { timeout: 120_000 },
  );
  await page.waitForTimeout(1200);
}

test('studio: a real multi-viewport audit can be followed, compared and replayed', { timeout: 180_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(`pageerror: ${error.message}`));

    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('.fixture').count(), 10);
      assert.equal(await page.locator('.viewport-row').count(), 3, 'viewports are configurable');
      assert.equal(await page.locator('#mode-badge').textContent(), 'IDLE');

      await runResponsiveAudit(page);
      assert.equal(await page.locator('#mode-badge').textContent(), 'RECORDED');

      const runId = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0].runId);
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      const events = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/events`)).json(), runId);

      // --- the run really was responsive
      assert.equal(report.schemaVersion, '2');
      assert.deepEqual(report.summary, { viewports: 3, checked: 12, passed: 9, failed: 2, skipped: 1, errors: 0 });
      assert.deepEqual(
        report.findings.map(finding => `${finding.viewportId}:${finding.selector}=${finding.actual.value}`).sort(),
        ['mobile:#email=38', 'tablet:#full-name=41'],
        'one defect in mobile only, one in tablet only',
      );

      // --- per-viewport progress is visible and derived from events
      assert.equal(await page.locator('.vp-chip').count(), 3);
      assert.equal(await page.locator('#progress-label').textContent(), '3 / 3 viewports');

      // --- the stage shows one inspected viewport at a time, with its real snapshot
      assert.equal(await page.locator('.device').count(), 1);
      assert.equal(await page.locator('#page-image, .device img.shot').first().isVisible(), true);
      const activeViewport = await page.locator('.device .vp-badge').textContent();
      assert.ok(['Mobile', 'Tablet', 'Desktop'].includes(activeViewport));

      // --- the finding list leads to the defect and its evidence
      assert.equal(await page.locator('.finding-row').count(), 2);
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(700);
      assert.equal(await page.locator('.device .vp-badge').textContent(), 'Mobile');
      assert.equal(await page.locator('.evidence img').count(), 1, 'evidence is reachable from the finding');

      // --- the inspector compares the same element across viewports
      const values = await page.locator('.vp-table td.vp-value').allTextContents();
      assert.deepEqual(values.map(value => value.trim()), ['38.00 px', '40.00 px', '40.00 px']);
      assert.match(await page.locator('.consistency').textContent(), /Fails in Mobile only/);

      // --- compare view shows every captured viewport side by side
      await page.locator('#view-compare').click();
      await page.waitForTimeout(1100);
      assert.equal(await page.locator('.device').count(), 3);
      const frames = await page.evaluate(() => {
        const stage = document.querySelector('#stage').getBoundingClientRect();
        return [...document.querySelectorAll('.device')].map((device) => {
          const rect = device.getBoundingClientRect();
          return {
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            inside: rect.top >= stage.top - 1 && rect.bottom <= stage.bottom + 1,
          };
        });
      });
      assert.ok(frames.every(frame => frame.inside), 'every frame fits the stage');
      assert.ok(frames[0].height > frames[2].height, 'the mobile frame is taller than the desktop frame');

      // --- switching back to focus restores a single viewport
      await page.locator('#view-focus').click();
      await page.waitForTimeout(700);
      assert.equal(await page.locator('.device').count(), 1);

      // --- switching viewports keeps the same element selected
      const selectedBefore = await page.locator('.insp-sub').textContent();
      await page.locator('.vp-chip').nth(2).click();
      await page.waitForTimeout(900);
      assert.equal(await page.locator('.device .vp-badge').textContent(), 'Desktop');
      assert.equal(await page.locator('.insp-sub').textContent(), selectedBefore);

      // --- traceability: every reported check exists in the event stream
      for (const check of report.checks) {
        const matched = events.events.find(event =>
          event.type === 'element.matched'
          && event.viewportId === check.viewportId
          && event.payload.selector === check.selector);
        assert.ok(matched, `no matched event for ${check.viewportId}:${check.selector}`);
        assert.equal(matched.payload.elementKey, check.elementKey);
        if (check.status !== 'skipped') {
          const measured = events.events.find(event =>
            event.type === 'element.measured'
            && event.viewportId === check.viewportId
            && event.payload.selector === check.selector);
          assert.equal(measured.payload.actual.value, check.actual.value);
        }
      }

      // --- playback is labelled and returns to the recorded state
      await page.locator('#btn-replay').click();
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent === 'REPLAY', null, { timeout: 5_000 });
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent !== 'REPLAY', null, { timeout: 60_000 });

      // --- technical detail is one deliberate action away
      assert.equal(await page.locator('#details-panel').isHidden(), true);
      await page.locator('#btn-details').click();
      const artifacts = await page.locator('.artifact').count();
      assert.ok(artifacts >= 8, 'every viewport snapshot and evidence file is listed');
      await page.locator('#btn-details-close').click();

      assert.deepEqual(consoleErrors, []);
    } finally {
      await browser.close();
    }
  });
});

test('studio: a recorded session replays with the target site unreachable', { timeout: 180_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runResponsiveAudit(page);
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(800);
      const recordedValues = (await page.locator('.vp-table td.vp-value').allTextContents()).map(value => value.trim());
      const recordedViewport = await page.locator('.device .vp-badge').textContent();
      assert.deepEqual(recordedValues, ['38.00 px', '40.00 px', '40.00 px']);

      // Cut the audited site off entirely: replay must not need it.
      await page.route('**://127.0.0.1:4173/**', route => route.abort());
      await page.reload({ waitUntil: 'networkidle' });

      await page.locator('.run-item').first().click();
      await page.waitForTimeout(1400);
      assert.equal(await page.locator('#mode-badge').textContent(), 'RECORDED');
      assert.equal(await page.locator('.device').count(), 1);
      assert.equal(await page.locator('.device img.shot').first().isVisible(), true, 'snapshot is served from the run directory');
      assert.equal(await page.locator('.finding-row').count(), 2, 'findings come from the recording');

      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(900);
      assert.equal(await page.locator('.device .vp-badge').textContent(), recordedViewport);
      assert.deepEqual(
        (await page.locator('.vp-table td.vp-value').allTextContents()).map(value => value.trim()),
        recordedValues,
        'replayed values equal the recorded ones',
      );

      // Full playback of the recorded session, still with the site unreachable.
      await page.locator('#btn-replay').click();
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent === 'REPLAY', null, { timeout: 5_000 });
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent !== 'REPLAY', null, { timeout: 90_000 });
      assert.equal(await page.locator('.device').count(), 1);
      assert.ok((await page.locator('.anno-box').count()) >= 1, 'the stage still shows measured elements');

      // Missing evidence is surfaced, not hidden.
      const problems = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const status = await (await fetch(`/api/runs/${runs[0].runId}/status`)).json();
        return status.problems;
      });
      assert.deepEqual(problems, [], 'the recording on disk is intact');
    } finally {
      await browser.close();
    }
  });
});

test('studio: a single-viewport run still works and lands on a clean viewport', { timeout: 120_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      // Keep only Desktop.
      const rows = page.locator('.viewport-row');
      await rows.nth(0).locator('input[type="checkbox"]').uncheck();
      await rows.nth(1).locator('input[type="checkbox"]').uncheck();
      assert.equal(await page.locator('.viewport-row[data-on="true"]').count(), 1);

      await page.locator('.fixture', { hasText: 'Correct' }).click();
      await page.locator('#btn-run').click();
      await page.waitForFunction(
        () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
        null, { timeout: 90_000 },
      );
      await page.waitForTimeout(900);

      const runId = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0].runId);
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      assert.equal(report.summary.viewports, 1);
      assert.equal(report.viewports[0].id, 'desktop');
      assert.equal(report.findings.length, 0);
      assert.equal(await page.locator('.vp-chip').count(), 1);
      assert.equal(await page.locator('#progress-label').textContent(), '1 / 1 viewports');
      assert.match(await page.locator('#finding-list').textContent(), /No findings/);
    } finally {
      await browser.close();
    }
  });
});

test('studio: the reference fixture keeps its identity and evidence through the interface', { timeout: 120_000 }, async () => {
  if (!REFERENCE_PLATFORM) {
    // Pixel hashes are platform specific; the structural assertions above still run everywhere.
    return;
  }
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      const rows = page.locator('.viewport-row');
      await rows.nth(0).locator('input[type="checkbox"]').uncheck();
      await rows.nth(1).locator('input[type="checkbox"]').uncheck();
      await page.locator('.fixture', { hasText: 'Baseline' }).click();
      await page.locator('#btn-run').click();
      await page.waitForFunction(
        () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
        null, { timeout: 90_000 },
      );
      const runId = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0].runId);
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      assert.equal(report.findings[0].id, 'f_167ef3ea78d9');
      assert.equal(report.findings[0].screenshot.sha256, GOLDEN_SCREENSHOT);
    } finally {
      await browser.close();
    }
  });
});

test('studio: components and properties are inspected with property-specific visuals', { timeout: 180_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push('pageerror: ' + error.message));
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
      await page.locator('#btn-run').click();
      await page.waitForFunction(
        () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
        null, { timeout: 150_000 },
      );
      await page.waitForTimeout(1400);

      const runId = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0].runId);
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      assert.ok(['3', '4'].includes(report.schemaVersion));
      assert.equal(report.summary.components, 9);

      // Components are listed and the coverage statement is the engine's own.
      assert.equal(await page.locator('.component-row').count(), 9);
      assert.match(await page.locator('#coverage-statement').textContent(), /NOT inspected/);

      // Findings come from the engine and match it exactly.
      assert.equal(await page.locator('.finding-row').count(), report.findings.length);

      // Property rows exist for the selected element.
      const rows = await page.locator('.prop-table tbody tr').count();
      assert.ok(rows >= 2, 'the inspector lists the properties of the selected element');

      // Each property family draws its own visualisation, never a generic box.
      const draw = async (property) => {
        const row = page.locator(`.prop-table tbody tr[data-property="${property}"]`).first();
        if (!(await row.count())) return null;
        await row.click();
        await page.waitForTimeout(450);
        return page.evaluate(() => ({
          bracket: document.querySelectorAll('.anno-bracket').length,
          region: document.querySelectorAll('.anno-region').length,
          edge: document.querySelectorAll('.anno-edge').length,
          arc: document.querySelectorAll('.anno-arc').length,
          guide: document.querySelectorAll('.anno-guide').length,
          swatch: document.querySelectorAll('.anno-swatch').length,
        }));
      };

      // Pick the failing button first so several property families are available.
      await page.locator('.finding-row', { hasText: 'Button' }).first().click();
      await page.waitForTimeout(600);
      const height = await draw('height');
      assert.ok(height && height.bracket > 0, 'height uses a dimension bracket');
      const padding = await draw('padding-left');
      if (padding) {
        assert.ok(padding.region > 0, 'padding uses a box region');
        assert.equal(padding.bracket, 0, 'padding does not reuse the bracket');
      }

      // A different component exposes radius and colour visualisations.
      await page.locator('.component-row', { hasText: 'Link' }).click();
      await page.waitForTimeout(400);
      await page.locator('.finding-row', { hasText: 'Link' }).first().click();
      await page.waitForTimeout(600);
      const colour = await draw('color');
      assert.ok(colour && colour.swatch > 0, 'colour uses a swatch comparison');

      await page.locator('.component-row', { hasText: 'Input' }).click();
      await page.waitForTimeout(300);

      // Viewport switching keeps the selected element and property.
      const before = await page.locator('.insp-sub').textContent();
      await page.locator('.vp-chip').nth(0).click();
      await page.waitForTimeout(800);
      assert.equal(await page.locator('.insp-sub').textContent(), before);

      // Compare mode shows every captured viewport.
      await page.locator('#view-compare').click();
      await page.waitForTimeout(1000);
      assert.equal(await page.locator('.device').count(), 3);
      await page.locator('#view-focus').click();
      await page.waitForTimeout(500);

      // Playback still works and is labelled.
      await page.locator('#btn-replay').click();
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent === 'REPLAY', null, { timeout: 5_000 });
      await page.waitForFunction(() => document.querySelector('#mode-badge').textContent !== 'REPLAY', null, { timeout: 120_000 });

      assert.deepEqual(consoleErrors, []);
    } finally {
      await browser.close();
    }
  });
});

test('studio: a finding can be traced from measurement to CSS cause', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push('pageerror: ' + error.message));
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
      await page.locator('#btn-run').click();
      await page.waitForFunction(
        () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
        null, { timeout: 200_000 },
      );
      await page.waitForTimeout(2200);

      const runId = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0].runId);
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      assert.equal(report.schemaVersion, '4');
      assert.equal(report.causes.length, 7);
      assert.ok(report.causes.every(cause => cause.counterfactual?.confirmed));

      // Selecting a finding exposes why it is wrong, not just how wrong it is.
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(900);
      assert.equal(await page.locator('.cause').count(), 1, 'the cause panel is shown');
      const where = (await page.locator('.cause__file').first().textContent()).trim();
      assert.match(where, /^\/workshop\.(css|html):\d+:\d+$/);
      const code = (await page.locator('.cause__code').first().textContent()).trim();
      assert.ok(code.includes(':'), 'the declaration text is shown');
      const badges = (await page.locator('.cause__badge').allTextContents()).join(' | ');
      assert.match(badges, /counterfactual ?/, 'counterfactual evidence is visible');
      assert.match(badges, /specificity/);

      // The explanation is human-readable and precedes the raw evidence.
      const explanation = (await page.locator('.cause__text').first().textContent()).trim();
      assert.ok(explanation.length > 40);
      assert.ok(explanation.includes('because of') || explanation.includes('cannot distinguish'));

      // Competing declarations and affected findings are available, behind disclosure.
      await page.locator('.cause details').first().click();
      await page.waitForTimeout(300);
      const detailsText = await page.locator('.cause').first().textContent();
      assert.match(detailsText, /Affected findings/);

      // Jumping from the cause to another affected element keeps the same property selected.
      const propertyBefore = await page.locator('.prop-table tr[aria-selected="true"]').first().getAttribute('data-property');
      await page.locator('.cause__affected button').last().click();
      await page.waitForTimeout(800);
      const propertyAfter = await page.locator('.prop-table tr[aria-selected="true"]').first().getAttribute('data-property');
      assert.equal(propertyAfter, propertyBefore);

      // Chapters make a large recording navigable without scrubbing every event.
      const chapters = await page.locator('.chapter').count();
      assert.ok(chapters > 50, `expected many chapters, saw ${chapters}`);
      await page.locator('.chapter[data-level="viewport"]').last().click();
      await page.waitForTimeout(600);
      assert.ok((await page.locator('#transport-pos').textContent()).includes('/'));

      assert.deepEqual(consoleErrors, []);
    } finally {
      await browser.close();
    }
  });
});
