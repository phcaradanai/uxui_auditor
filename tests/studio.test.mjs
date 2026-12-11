import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Studio integration: drives the real interface in a real browser and checks that every
 * value shown is traceable to engine output. This is the acceptance test for the Phase 1
 * experience, not a unit test of the client code.
 */
const PORT = 4412;
const BASE = `http://127.0.0.1:${PORT}`;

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

test('studio: a user can run a real audit and read it without touching JSON', { timeout: 120_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', error => consoleErrors.push(`pageerror: ${error.message}`));

    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('.fixture').count(), 6, 'all fixtures are offered');
      assert.equal(await page.locator('#mode-badge').textContent(), 'IDLE');

      await page.locator('.fixture', { hasText: 'Baseline' }).click();
      await page.locator('#btn-run').click();

      // The run is driven by the interface, not the CLI.
      await page.waitForFunction(
        () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
        null, { timeout: 60_000 },
      );

      assert.equal(await page.locator('#page-image').isVisible(), true, 'the real page snapshot is displayed');
      const runId = await page.evaluate(async () => {
        const response = await fetch('/api/runs');
        const data = await response.json();
        return data.runs[0].runId;
      });
      const report = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/report`)).json(), runId);
      const events = await page.evaluate(async (id) => (await fetch(`/api/runs/${id}/events`)).json(), runId);

      // The connected surface: page, boxes, measurement, inspector.
      assert.equal(report.findings.length, 1);
      const boxes = await page.locator('.box').count();
      assert.equal(boxes, report.checks.length, 'one overlay per measured element');

      // Criterion: observing through the Studio does not change what the engine measured.
      assert.equal(report.findings[0].id, 'f_167ef3ea78d9', 'finding identity survives the Studio path');
      assert.equal(
        report.findings[0].screenshot.sha256,
        '395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d',
        'evidence hash survives the Studio path',
      );
      assert.deepEqual(report.summary, { checked: 2, passed: 1, failed: 1, skipped: 0 });

      const measuredText = await page.locator('.value--measured .value__num').textContent();
      assert.equal(measuredText.trim(), `${report.findings[0].actual.value.toFixed(2)}px`);

      const expectedText = await page.locator('.value--expected .value__num, .value:not(.value--measured) .value__num').first().textContent();
      assert.equal(expectedText.trim(), `${report.findings[0].expected.value.toFixed(2)}px`);

      // Traceability: every overlay is backed by a matched selector in the event log.
      const chips = await page.locator('.box__chip').allTextContents();
      const matched = events.events
        .filter(event => event.type === 'element.matched')
        .map(event => event.payload.selector);
      for (const chip of chips) assert.ok(matched.includes(chip), `overlay ${chip} has no element.matched event`);

      // Progress is derived from real work, not a timer.
      assert.equal(await page.locator('#progress-label').textContent(), '8 / 8 steps');

      // Evidence is inspectable in place.
      assert.equal(await page.locator('.evidence img').count(), 1);

      // Recorded playback is explicitly labelled and can be replayed.
      await page.locator('#btn-replay').click();
      await page.waitForFunction(
        () => document.querySelector('#mode-badge').textContent === 'REPLAY',
        null, { timeout: 5_000 },
      );
      await page.waitForFunction(
        () => document.querySelector('#mode-badge').textContent !== 'REPLAY',
        null, { timeout: 30_000 },
      );

      // Technical detail is available but hidden by default.
      assert.equal(await page.locator('#details-panel').isHidden(), true);
      await page.locator('#btn-details').click();
      assert.equal(await page.locator('#details-panel').isVisible(), true);
      const details = await page.locator('#details-event').textContent();
      assert.ok(details.includes('"type"'), 'raw event payload is exposed on demand');

      assert.deepEqual(consoleErrors, []);
    } finally {
      await browser.close();
    }
  });
});
