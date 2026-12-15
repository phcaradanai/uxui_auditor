import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Task A — the guided session is bound to one recorded finding by identity, not by whatever
 * the current visual selection happens to be.
 */

const PORT = 4474;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
let CHILD = null;
let RUNS_DIR = null;

async function waitForHealth() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('studio did not become healthy');
}

async function withStudio(callback) {
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'hf02a-'));
  CHILD = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, STUDIO_RUNS: RUNS_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForHealth();
    await callback();
  } finally {
    CHILD?.kill();
    await new Promise(resolve => CHILD?.once('close', resolve));
    await rm(RUNS_DIR, { recursive: true, force: true });
  }
}

async function runWorkshop(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0,
    null, { timeout: 240_000 },
  );
  await page.waitForTimeout(1800);
}

/** Select the golden finding through the real interface path. */
async function selectGolden(page) {
  await page.locator('.finding-row', { hasText: '#card-basic' }).first().click();
  await page.waitForTimeout(900);
}

const identity = (page) => page.evaluate(() => {
  const studio = window.__studio;
  const finding = studio.currentFinding();
  return {
    id: finding?.id ?? null,
    viewportId: finding?.viewportId ?? null,
    selector: finding?.selector ?? null,
    property: finding?.property ?? null,
    bound: studio.state.activeFinding,
  };
});

test('A1: the active finding survives all seven beats', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      const start = await identity(page);
      assert.ok(start.id, 'the session is bound to a recorded finding');
      await page.evaluate(() => { window.__studio.startJourney(); window.__studio.pause(); });
      for (let beat = 0; beat < 7; beat++) {
        await page.evaluate((index) => window.__studio.goToBeat(index), beat);
        await page.waitForTimeout(500);
        const current = await identity(page);
        assert.equal(current.id, start.id, `beat ${beat} must keep the same recorded finding`);
        assert.equal(current.viewportId, start.viewportId);
      }
    } finally {
      await browser.close();
    }
  });
});

test('A2: measure and compare reference the same recorded finding', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => { window.__studio.startJourney(); window.__studio.pause(); window.__studio.goToBeat(2); });
      await page.waitForTimeout(700);
      const measure = await page.evaluate(() => {
        const finding = window.__studio.currentFinding();
        return { id: finding.id, measured: finding.actual?.value, expected: finding.expected?.value };
      });
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(700);
      const compare = await page.evaluate(() => {
        const finding = window.__studio.currentFinding();
        return { id: finding.id, measured: finding.actual?.value, expected: finding.expected?.value };
      });
      assert.equal(compare.id, measure.id);
      assert.equal(compare.measured, measure.measured);
      assert.equal(compare.expected, measure.expected);
    } finally {
      await browser.close();
    }
  });
});

test('A3: seeking reconstructs the finding and respects availability', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      const before = await identity(page);
      const indices = await page.evaluate(async (id) => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const events = (await (await fetch(`/api/runs/${runs[0].runId}/events`)).json()).events;
        const index = events.findIndex(event => event.type === 'finding.recorded' && event.payload.id === id);
        window.__studio.seek(Math.max(0, index + 3));
        return { index };
      }, before.id);
      await page.waitForTimeout(500);
      const after = await identity(page);
      assert.equal(after.id, before.id, 'seeking after the recorded event keeps the finding');

      // Before the recorded event the truthful answer is "nothing recorded yet".
      const early = await page.evaluate((index) => {
        window.__studio.seek(Math.max(0, index - 40));
        return window.__studio.currentFinding();
      }, indices.index);
      assert.equal(early, null, 'no recorded finding may be claimed before its event');
    } finally {
      await browser.close();
    }
  });
});

test('A4: switching findings invalidates the previous session', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => { window.__studio.startJourney(); });
      await page.waitForTimeout(900);
      const first = await identity(page);
      await page.locator('.finding-row', { hasText: '#basic-cta' }).first().click();
      await page.waitForTimeout(700);
      const second = await identity(page);
      assert.notEqual(second.id, first.id, 'the session follows the new finding');
      assert.equal(second.selector, '#basic-cta');
      await page.waitForTimeout(1500);
      const stillSecond = await identity(page);
      assert.equal(stillSecond.id, second.id, 'no stale beat callback rebinds the old finding');
      assert.equal(await page.evaluate(() => window.__studio.state.playing), false);
    } finally {
      await browser.close();
    }
  });
});

test('A5: no recorded finding means no evidence surface', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const fabricated = await page.evaluate(() => {
        const state = window.__studio.state;
        // Select an element that has no recorded finding, with no session binding.
        state.activeFinding = null;
        state.selectedKey = 'html > body:nth-of-type(1) > header:nth-of-type(1) > a:nth-of-type(1)';
        state.selectedProperty = 'font-size';
        window.__studio.renderAll();
        return {
          finding: window.__studio.currentFinding(),
          lens: Boolean(document.querySelector('#inspection-lens') && !document.querySelector('#inspection-lens').hidden),
        };
      });
      assert.equal(fabricated.finding, null, 'a selection is not a recorded finding');
      assert.equal(fabricated.lens, false, 'no lens may be shown without recorded evidence');

      // An explicit binding to a real finding is honoured.
      const bound = await page.evaluate(async () => {
        const state = window.__studio.state;
        const viewport = state.model.viewports.get(state.activeViewportId);
        const finding = viewport.findings[0];
        window.__studio.activateFinding(finding, viewport.id);
        window.__studio.seek(state.events.length - 1);
        return window.__studio.currentFinding();
      });
      assert.ok(bound?.id, 'a recorded binding resolves');
    } finally {
      await browser.close();
    }
  });
});
