import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Task C — the beat banner owns a real layout region.
 *
 * The banner publishes its measured height as `--banner-h`; navigation and diagnosis panels
 * start below it. These tests fail when the banner is occluded or the stage collapses, and one
 * negative control proves the check actually detects an occlusion.
 */

const PORT = 4476;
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'hf02c-'));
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

async function startJourney(page) {
  await page.locator('.finding-row', { hasText: '#card-basic' }).first().click();
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__studio.startJourney(); window.__studio.pause(); window.__studio.goToBeat(3); });
  await page.waitForTimeout(1200);
}

/** Banner region check, measured on the running application. */
const layout = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const box = element.getBoundingClientRect();
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, height: box.height };
  };
  const banner = rect('#beat-banner');
  const railOpen = document.body.dataset.rail !== 'closed';
  const drawerOpen = document.body.dataset.drawer !== 'closed';
  const rail = railOpen ? rect('#left-rail') : null;
  const drawer = drawerOpen ? rect('#diagnosis') : null;
  const stage = rect('#stage');
  const head = rect('.stage-head');
  const covers = (panel) => Boolean(panel && banner
    && panel.left < banner.right && panel.right > banner.left
    && panel.top < banner.bottom && panel.bottom > banner.top);
  return {
    banner,
    rail,
    drawer,
    stageHeight: stage?.height ?? 0,
    bannerVar: document.body.style.getPropertyValue('--banner-h'),
    railCoversBanner: covers(rail),
    drawerCoversBanner: covers(drawer),
    panelsClearOfBanner: Boolean(banner && (!rail || rail.top >= banner.bottom - 1) && (!drawer || drawer.top >= banner.bottom - 1)),
    headBottom: head?.bottom ?? null,
  };
});

test('C1: with both panels open the banner is fully visible', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await startJourney(page);
      await page.evaluate(() => {
        if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
        if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
      });
      await page.waitForTimeout(1300);
      const state = await layout(page);
      assert.ok(state.banner, 'the banner is visible during a guided beat');
      assert.equal(state.railCoversBanner, false, 'navigation must not cover the banner');
      assert.equal(state.drawerCoversBanner, false, 'diagnosis must not cover the banner');
      assert.equal(state.panelsClearOfBanner, true);
      assert.ok(state.stageHeight >= 300, `the stage stays usable, saw ${Math.round(state.stageHeight)}px`);
      assert.equal(state.bannerVar, `${Math.round(state.banner.height)}px`,
        'the reserved space equals the measured banner height');
    } finally {
      await browser.close();
    }
  });
});

test('C2: the check detects an intentionally occluded banner', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await startJourney(page);
      await page.evaluate(() => {
        if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
      });
      await page.waitForTimeout(1200);
      assert.equal((await layout(page)).railCoversBanner, false, 'healthy baseline');

      await page.evaluate(() => {
        const style = document.createElement('style');
        style.id = 'hf02-occlude-banner';
        style.textContent = '#left-rail { top: 0 !important; }';
        document.head.append(style);
      });
      await page.waitForTimeout(500);
      const occluded = await layout(page);
      assert.equal(occluded.railCoversBanner, true, 'the injected occlusion must be detected');
      await page.evaluate(() => document.querySelector('#hf02-occlude-banner')?.remove());
    } finally {
      await browser.close();
    }
  });
});

test('C3: a hidden banner reserves no space', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await startJourney(page);
      const visible = await layout(page);
      assert.ok(visible.banner, 'banner visible during the beat');

      // Pausing keeps the current beat on screen — that is the intended reading state, and the
      // reserved space must stay consistent with it.
      await page.evaluate(() => window.__studio.pause());
      await page.waitForTimeout(800);
      const paused = await layout(page);
      assert.ok(paused.banner, 'a paused beat still shows its banner');
      assert.equal(paused.bannerVar, `${Math.round(paused.banner.height)}px`);

      // With no active beat there is nothing to announce: the banner must disappear and release
      // exactly the space it was holding.
      await page.evaluate(() => {
        window.__studio.stopJourney({ keepBeats: false });
        window.__studio.renderAll();
      });
      await page.waitForTimeout(800);
      const hidden = await layout(page);
      assert.equal(hidden.banner, null, 'banner hidden after pausing');
      assert.equal(hidden.bannerVar, '0px', 'no space is reserved when hidden');
      assert.ok(hidden.rail === null || hidden.rail.top <= visible.banner.top + 1,
        'panels rise back to the header row when the banner is gone');
    } finally {
      await browser.close();
    }
  });
});

test('C4: the banner region is re-measured on resize', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    try {
      await runWorkshop(page);
      await startJourney(page);
      await page.evaluate(() => {
        if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
        if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
      });
      await page.waitForTimeout(1200);
      const wide = await layout(page);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.waitForTimeout(1200);
      const narrow = await layout(page);
      assert.equal(narrow.panelsClearOfBanner, true, 'still clear after a resize');
      assert.equal(narrow.bannerVar, `${Math.round(narrow.banner.height)}px`, 'height re-measured');
      assert.ok(narrow.stageHeight >= 300, 'the stage stays usable after a resize');
      assert.ok(narrow.banner.bottom <= narrow.rail.top + 1 || narrow.rail.top >= narrow.banner.bottom - 1);
      void wide;
    } finally {
      await browser.close();
    }
  });
});
