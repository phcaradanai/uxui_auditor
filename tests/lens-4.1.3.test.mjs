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

      // The measurement surface is the contextual inspector. There is no second readout.
      await beat(page, 2);
      await page.waitForTimeout(1200);
      const measure = await page.evaluate(() => ({
        lensState: document.querySelector('#inspection-lens')?.dataset.state,
        arcs: document.querySelectorAll('.lens__arc').length,
        values: [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim()),
        status: document.querySelector('.lens__status')?.textContent?.trim(),
        surface: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim(),
        caption: document.querySelector('.lens__caption')?.textContent?.trim(),
        stageValues: /expected/i.test(document.querySelector('#caption')?.textContent ?? ''),
      }));
      assert.equal(measure.lensState, 'measure');
      assert.equal(measure.arcs, 1, 'measure shows the measured curve only');
      assert.equal(measure.values.length, 1, 'measure shows one value');
      assert.match(measure.status, /measured/i);
      assert.equal(measure.surface.includes('expected'), false, 'the rule is not revealed during measure');
      assert.equal(measure.stageValues, false, 'and the stage caption does not reveal it either');

      await beat(page, 3);
      await page.waitForTimeout(1200);
      const compare = await page.evaluate(() => ({
        lensState: document.querySelector('#inspection-lens')?.dataset.state,
        arcs: document.querySelectorAll('.lens__arc').length,
        expectedArc: document.querySelectorAll('.lens__arc--expected').length,
        values: [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim()),
        status: document.querySelector('.lens__status')?.textContent?.trim(),
        caption: document.querySelector('.lens__caption')?.textContent?.trim(),
        surface: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim(),
      }));
      assert.equal(compare.lensState, 'compare');
      assert.equal(compare.arcs, 2, 'compare shows both curves');
      assert.equal(compare.expectedArc, 1);
      assert.equal(compare.values.length, 2);
      assert.match(compare.status, /mismatch/i);
      assert.match(compare.caption, /illustration/i, 'derived geometry is labelled as derived');
      assert.ok(compare.surface.includes('expected'));
      assert.notDeepEqual(measure.values, compare.values, 'the two beats cannot look the same');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.3: the lens is tied to the measured corner, verified independently', { timeout: 240_000 }, async () => {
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
        const windowRect = document.querySelector('.device .device__window').getBoundingClientRect();
        // The corner marker stays on the evidence. It is the bridge between the captured pixels
        // and the derived illustration now that the Lens itself is docked in the panel.
        const arc = document.querySelector('.anno-arc').getBoundingClientRect();
        const rect = measured.payload.documentRect ?? measured.payload.elementRect;
        // Independent of projectRect: the corner is the recorded rect scaled by the camera.
        const cornerX = windowRect.left + rect.x * camera.scale + camera.x;
        const cornerY = windowRect.top + rect.y * camera.scale + camera.y;
        // The Lens is in the panel, and it states the same recorded value it draws.
        const lens = document.querySelector('#inspection-lens');
        const lensValues = [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim());
        const caption = document.querySelector('.lens__caption')?.textContent?.trim() ?? '';
        const drawer = document.querySelector('#diagnosis').getBoundingClientRect();
        const lensRect = lens.getBoundingClientRect();
        return {
          dx: Math.abs(arc.left - cornerX),
          dy: Math.abs(arc.top - cornerY),
          recorded: Number(measured.payload.actual?.value ?? finding.actual?.value),
          lensValues,
          caption,
          insidePanel: lensRect.left >= drawer.left - 1 && lensRect.right <= drawer.right + 1
            && lensRect.top >= drawer.top - 1 && lensRect.bottom <= drawer.bottom + 1,
        };
      });
      assert.ok(anchored.dx <= 2 && anchored.dy <= 2,
        `the corner marker must sit on the recorded corner: ${JSON.stringify(anchored)}`);
      assert.ok(anchored.insidePanel, 'the Lens lives in the contextual inspector, not over the stage');
      assert.ok(anchored.caption && /illustration/i.test(anchored.caption),
        `the Lens must say that it is a derived illustration: ${JSON.stringify(anchored.caption)}`);
      assert.ok(anchored.lensValues[0].startsWith(`${anchored.recorded} `),
        `the Lens must state the recorded value it draws: ${JSON.stringify(anchored)}`);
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
        const contains = (outer, inner) => Boolean(outer && inner
          && inner.left >= outer.left - 1 && inner.right <= outer.right + 1
          && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1);
        const lens = rect('#inspection-lens');
        const lensSlot = rect('#lens-slot');
        const rail = rect('#left-rail');
        const drawer = rect('#diagnosis');
        const banner = rect('#beat-banner');
        const head = rect('.stage-head');
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        const windowRect = document.querySelector('.device .device__window').getBoundingClientRect();
        const element = window.__studio.state.model.viewports.get(window.__studio.state.activeViewportId)
          .elements.get(window.__studio.state.selectedKey);
        const projected = camera.projectRect(element.rect);
        const target = {
          left: windowRect.left + projected.left, top: windowRect.top + projected.top,
          right: windowRect.left + projected.left + projected.width,
          bottom: windowRect.top + projected.top + projected.height,
        };
        const band = {
          left: rail ? rail.right : windowRect.left,
          right: drawer ? drawer.left : windowRect.right,
          top: Math.max(windowRect.top, head.bottom),
          bottom: windowRect.bottom,
        };
        return {
          lensVisible: Boolean(document.querySelector('#inspection-lens')
            && !document.querySelector('#inspection-lens').hidden),
          lensInsideRegion: contains(drawer, lens) && contains(lensSlot, lens),
          railOverLens: overlaps(rail, lens),
          lensOverTarget: overlaps(lens, target),
          railOverBanner: overlaps(rail, banner),
          drawerOverBanner: overlaps(drawer, banner),
          targetInsideBand: contains(band, target),
          drawerOverTarget: overlaps(drawer, target),
        };
      });
      assert.equal(layout.lensVisible, true, 'the compare beat shows its Lens');
      assert.equal(layout.lensInsideRegion, true, 'the Lens is inside the reserved region, never clipped');
      assert.equal(layout.lensOverTarget, false, 'and it never covers the inspected element');
      assert.equal(layout.railOverLens, false, 'the rail never covers the Lens');
      assert.equal(layout.railOverBanner, false, 'nor does the rail cover the beat banner');
      assert.equal(layout.drawerOverBanner, false, 'nor does the inspector cover the beat banner');
      assert.equal(layout.drawerOverTarget, false, 'the inspector never covers the target');
      assert.equal(layout.targetInsideBand, true, 'the target is framed in the band the panels leave free');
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
      await page.waitForTimeout(900);
      // Measure owns the panel (the measurement and the Lens), but it must not spend it on the
      // cause: the diagnosis is the next beat's reveal.
      assert.equal(await drawState(), 'open', 'measure opens the contextual surface it needs');
      assert.equal(await page.evaluate(() => Boolean(document.querySelector('.cause'))), false,
        'measure must not reveal the recorded cause early');
      await beat(page, 4);
      await page.waitForTimeout(1200);
      assert.equal(await drawState(), 'open', 'diagnose opens the cause without a click');
      const cause = await page.evaluate(() => ({
        file: document.querySelector('.cause__file')?.textContent?.trim(),
        code: document.querySelector('.cause__code')?.textContent?.trim(),
        proof: Boolean(document.querySelector('.proof__flow')),
      }));
      assert.match(cause.file, /workshop\.css:\d+/);
      assert.ok(cause.code.length > 0);
      assert.equal(cause.proof, false, 'diagnose must not spend the verify beat\u2019s proof');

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
