import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Task B — render lifecycle.
 *
 * Findings from the probe:
 *  - the floating lens host is static in the stage, so an inspector rebuild cannot remove it
 *    and repeated renders are idempotent (no mounting-order defect);
 *  - but `renderAll()` used to run the optional surfaces *before* the evidence stage, so a
 *    throw inside the lens aborted the whole render. That defect is reproduced and guarded.
 */

const PORT = 4475;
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'hf02b-'));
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

async function openJourney(page) {
  await page.locator('.finding-row', { hasText: '#card-basic' }).first().click();
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__studio.startJourney(); window.__studio.pause(); });
}

const lensState = (page) => page.evaluate(() => {
  const host = document.querySelector('#inspection-lens');
  const finding = window.__studio.currentFinding();
  return {
    count: document.querySelectorAll('#inspection-lens').length,
    cards: document.querySelectorAll('.inspection-lens').length,
    visible: Boolean(host && !host.hidden),
    state: host?.dataset.state ?? null,
    text: host?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    findingId: finding?.id ?? null,
    recordedMeasured: finding?.actual?.value ?? null,
    recordedExpected: finding?.expected?.value ?? finding?.expected ?? null,
  };
});

test('B1: measure shows the recorded corner, nothing more', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(2));
      await page.waitForTimeout(1000);
      const lens = await lensState(page);
      assert.equal(lens.visible, true);
      assert.equal(lens.state, 'measure');
      assert.ok(lens.text.includes(`${lens.recordedMeasured} px`), 'the measured value comes from the record');
      assert.equal(/expected/i.test(lens.text), false, 'measure must not reveal the expectation');
      assert.equal(lens.count, 1, 'exactly one lens instance');
    } finally {
      await browser.close();
    }
  });
});

test('B2: compare shows both values for the same recorded finding', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(2));
      await page.waitForTimeout(800);
      const measure = await lensState(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(1000);
      const compare = await lensState(page);
      assert.equal(compare.state, 'compare');
      assert.equal(compare.findingId, measure.findingId, 'same recorded finding');
      assert.ok(compare.text.includes(`${String(compare.recordedMeasured)} px`), `measured ${compare.recordedMeasured} must appear`);
      assert.ok(compare.text.includes(`${String(compare.recordedExpected)} px`), `expected ${compare.recordedExpected} must appear`);
      assert.match(compare.text, /mismatch/i);
      assert.equal(compare.count, 1);
    } finally {
      await browser.close();
    }
  });
});

test('B3: repeated renders are idempotent', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const result = await page.evaluate(() => {
        const snapshot = () => ({
          lens: document.querySelectorAll('#inspection-lens').length,
          cards: document.querySelectorAll('.inspection-lens').length,
          retired: document.querySelectorAll('#lens-leader, #stage-readout, #journey-history').length,
          devices: document.querySelectorAll('.device').length,
          html: document.querySelector('#inspection-lens').innerHTML.length,
          boxes: document.querySelectorAll('#stage .annotations .anno-box').length,
        });
        const first = snapshot();
        for (let index = 0; index < 5; index++) window.__studio.renderAll();
        const last = snapshot();
        return { first, last };
      });
      assert.equal(result.last.lens, 1, 'no duplicate lens nodes');
      assert.equal(result.last.cards, 1, 'and exactly one lens card is mounted');
      assert.equal(result.last.retired, 0, 'the retired floating surfaces stay gone across re-renders');
      assert.equal(result.last.devices, result.first.devices, 'the stage is not rebuilt twice');
      assert.equal(result.last.html, result.first.html, 'the lens content is stable');
      assert.equal(result.last.boxes, result.first.boxes, 'no duplicate annotations');
    } finally {
      await browser.close();
    }
  });
});

test('B4: inspector open and close never invalidates the lens', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const before = await lensState(page);
      await page.evaluate(() => document.querySelector('#btn-drawer').click());
      await page.waitForTimeout(1200);
      const open = await lensState(page);
      await page.evaluate(() => document.querySelector('#btn-drawer').click());
      await page.waitForTimeout(1200);
      const closed = await lensState(page);
      for (const snapshot of [open, closed]) {
        assert.equal(snapshot.findingId, before.findingId);
        assert.equal(snapshot.state, 'compare');
        assert.equal(snapshot.text, before.text, 'the lens content survives panel changes');
      }
    } finally {
      await browser.close();
    }
  });
});

test('B5: an optional-surface failure cannot stop the evidence stage', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const guarded = await page.evaluate(() => {
        const host = document.querySelector('#inspection-lens');
        // Reproduce the failure path: the lens renderer's markup step throws. (The docked Lens
        // no longer measures itself, so the old offsetWidth hook would inject nothing.)
        Object.defineProperty(host, 'innerHTML', {
          configurable: true,
          get() { return ''; },
          set() { throw new Error('lens-boom'); },
        });
        let threw = null;
        try { window.__studio.renderAll(); } catch (error) { threw = String(error?.message ?? error); }
        return {
          threw,
          devices: document.querySelectorAll('.device').length,
          imageVisible: Boolean(document.querySelector('.device .page-layer img')?.getBoundingClientRect().width > 40),
          recorded: window.__studio.state.surfaceErrors?.lens ?? null,
          stale: document.querySelector('#inspection-lens')?.textContent?.trim() ?? '',
        };
      });
      assert.equal(guarded.threw, null, 'renderAll must not propagate an optional-surface failure');
      assert.equal(guarded.devices, 1, 'the evidence stage is still mounted');
      assert.equal(guarded.imageVisible, true, 'the evidence is still painted');
      assert.equal(guarded.recorded, 'lens-boom', 'the failure is recorded, not swallowed');
      assert.equal(guarded.stale, '', 'a failed surface leaves no stale evidence behind');
    } finally {
      await browser.close();
    }
  });
});

test('B6: switching finding drops the previous lens evidence', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const first = await lensState(page);
      await page.locator('.finding-row', { hasText: '#basic-cta' }).first().click();
      await page.waitForTimeout(900);
      const second = await lensState(page);
      assert.notEqual(second.findingId, first.findingId);
      // A height finding has no radius lens; it must not keep showing the card's numbers.
      assert.equal(second.visible, false, 'no stale lens for a different property');
      assert.equal(second.text, '', 'a hidden lens keeps no stale evidence in the DOM');
      assert.equal(/10 px/.test(second.text), false);
    } finally {
      await browser.close();
    }
  });
});
