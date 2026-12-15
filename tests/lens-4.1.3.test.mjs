import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1.3 — inspection lens, beat distinction, collision and auto-disclosure.
 */

const PORT = 4473;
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio413-'));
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
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    state.stepFocus = false;
    window.__studio.renderAll();
    window.__studio.startJourney();
    window.__studio.pause();
  });
  await page.waitForTimeout(300);
}

const beat = (page, index) => page.evaluate((target) => {
  window.__studio.goToBeat(target);
  return true;
}, index);

test('4.1.3: measure and compare are different pictures, not different labels', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);

      await beat(page, 2);
      await page.waitForTimeout(1200);
      const measure = await page.evaluate(() => ({
        lensState: document.querySelector('#inspection-lens')?.dataset.state,
        arcs: document.querySelectorAll('.lens__arc').length,
        values: [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim()),
        status: document.querySelector('.lens__status')?.textContent?.trim(),
        readout: document.querySelector('#stage-readout')?.textContent?.replace(/\s+/g, ' ').trim(),
        caption: document.querySelector('.lens__caption')?.textContent?.trim(),
      }));
      assert.equal(measure.lensState, 'measure');
      assert.equal(measure.arcs, 1, 'measure shows the measured curve only');
      assert.equal(measure.values.length, 1, 'measure shows one value');
      assert.match(measure.status, /measured/i);
      assert.equal(measure.readout.includes('expected'), false, 'the rule is not revealed during measure');

      await beat(page, 3);
      await page.waitForTimeout(1200);
      const compare = await page.evaluate(() => ({
        lensState: document.querySelector('#inspection-lens')?.dataset.state,
        arcs: document.querySelectorAll('.lens__arc').length,
        expectedArc: document.querySelectorAll('.lens__arc--expected').length,
        values: [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim()),
        status: document.querySelector('.lens__status')?.textContent?.trim(),
        caption: document.querySelector('.lens__caption')?.textContent?.trim(),
        readout: document.querySelector('#stage-readout')?.textContent?.replace(/\s+/g, ' ').trim(),
      }));
      assert.equal(compare.lensState, 'compare');
      assert.equal(compare.arcs, 2, 'compare shows both curves');
      assert.equal(compare.expectedArc, 1);
      assert.equal(compare.values.length, 2);
      assert.match(compare.status, /mismatch/i);
      assert.match(compare.caption, /illustration/i, 'derived geometry is labelled as derived');
      assert.ok(compare.readout.includes('expected'));
      assert.notDeepEqual(measure.values, compare.values, 'the two beats cannot look the same');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.3: the lens is anchored to the measured corner', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await beat(page, 3);
      await page.waitForTimeout(1400);
      const anchored = await page.evaluate(async () => {
        const state = window.__studio.state;
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const events = (await (await fetch(`/api/runs/${runs[0].runId}/events`)).json()).events;
        const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
        const measured = events.find(entry => entry.type === 'element.measured'
          && entry.viewportId === finding.viewportId
          && entry.payload.selector === finding.selector
          && entry.payload.property === finding.property);
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const stage = document.querySelector('#stage').getBoundingClientRect();
        const win = document.querySelector('.device .device__window').getBoundingClientRect();
        const line = document.querySelector('#lens-leader line');
        const rect = measured.payload.documentRect ?? measured.payload.elementRect;
        // Independent of projectRect: the corner is the recorded rect scaled by the camera.
        const cornerX = win.left - stage.left + rect.x * camera.scale + camera.x;
        const cornerY = win.top - stage.top + rect.y * camera.scale + camera.y;
        return {
          hasLeader: Boolean(line),
          dx: line ? Math.abs(Number(line.getAttribute('x2')) - cornerX) : null,
          dy: line ? Math.abs(Number(line.getAttribute('y2')) - cornerY) : null,
        };
      });
      assert.equal(anchored.hasLeader, true, 'the lens is connected to the geometry');
      assert.ok(anchored.dx <= 2 && anchored.dy <= 2,
        `the leader must end on the measured corner: ${JSON.stringify(anchored)}`);
    } finally {
      await browser.close();
    }
  });
});

test('4.1.3: nothing collides, with both panels open', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await beat(page, 3);
      await page.evaluate(() => {
        if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
        if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
      });
      await page.waitForTimeout(1500);
      const layout = await page.evaluate(() => {
        const rect = (selector) => {
          const element = document.querySelector(selector);
          if (!element || element.hidden) return null;
          const box = element.getBoundingClientRect();
          return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
        };
        const overlaps = (a, b) => Boolean(a && b
          && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
        const lens = rect('#inspection-lens');
        const readout = rect('#stage-readout');
        const rail = rect('#left-rail');
        const drawer = rect('#diagnosis');
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        const win = document.querySelector('.device .device__window').getBoundingClientRect();
        const element = window.__studio.state.model.viewports.get(window.__studio.state.activeViewportId)
          .elements.get(window.__studio.state.selectedKey);
        const projected = camera.projectRect(element.rect);
        const target = {
          left: win.left + projected.left, top: win.top + projected.top,
          right: win.left + projected.left + projected.width,
          bottom: win.top + projected.top + projected.height,
        };
        return {
          railOverLens: overlaps(rail, lens),
          railOverReadout: overlaps(rail, readout),
          drawerOverLens: overlaps(drawer, lens),
          drawerOverReadout: overlaps(drawer, readout),
          lensOverTarget: overlaps(lens, target),
        };
      });
      for (const [name, value] of Object.entries(layout)) {
        assert.equal(value, false, `${name} must not overlap`);
      }
    } finally {
      await browser.close();
    }
  });
});

test('4.1.3: diagnosis and verification reveal themselves during guided playback', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      const drawState = () => page.evaluate(() => document.body.dataset.drawer);

      await beat(page, 0);
      await page.waitForTimeout(700);
      assert.equal(await drawState(), 'closed', 'observe keeps the stage clean');
      await beat(page, 2);
      await page.waitForTimeout(700);
      assert.equal(await drawState(), 'closed', 'measure needs no panel');
      await beat(page, 4);
      await page.waitForTimeout(1200);
      assert.equal(await drawState(), 'open', 'diagnose opens the cause without a click');
      const cause = await page.evaluate(() => ({
        file: document.querySelector('.cause__file')?.textContent?.trim(),
        code: document.querySelector('.cause__code')?.textContent?.trim(),
      }));
      assert.match(cause.file, /workshop\.css:\d+/);
      assert.ok(cause.code.length > 0);

      await beat(page, 5);
      await page.waitForTimeout(1200);
      assert.equal(await drawState(), 'open', 'verify keeps the proof visible');
      const proof = await page.evaluate(() => document.querySelector('.proof__flow')?.textContent?.replace(/\s+/g, ' ').trim());
      assert.match(proof, /10px → 12px|10 px → 12 px/);
    } finally {
      await browser.close();
    }
  });
});

test('4.1.3: the DPR-2 pilot artifact reports equivalence or its absence', async () => {
  const pilot = JSON.parse(await readFile('evidence/phase4.1.3/dpr-pilot.json', 'utf8'));
  assert.ok(pilot.dpr1 && pilot.dpr2, 'both captures exist');
  assert.ok(pilot.dpr1.pngBytes > 0 && pilot.dpr2.pngBytes > 0);
  assert.equal(pilot.dpr1.devicePixelRatio, 1);
  assert.equal(pilot.dpr2.devicePixelRatio, 2);
  assert.equal(pilot.dpr2.pngBytes > pilot.dpr1.pngBytes, true);
  for (const [name, value] of Object.entries(pilot.equivalence)) {
    assert.equal(value, true, `DPR-2 must not change the page: ${name}`);
  }
  assert.ok(pilot.benchmark.dpr2SourcePxPerScreenPx > pilot.benchmark.dpr1SourcePxPerScreenPx,
    'DPR-2 must supply more source pixels per screen pixel');
});
