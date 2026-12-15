import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1.1 — presentation-quality tests.
 *
 * These measure what the user actually sees: the effective scale of the evidence, whether the
 * inspected element is on screen and unobstructed, whether annotations are clipped, and
 * whether the camera reaches its target and stops when interrupted. Container size is not a
 * metric here — the previous milestone proved that it can be 82 % and still show a 61 px page.
 */

const PORT = 4471;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
let CHILD = null;
let RUNS_DIR = null;

async function waitForHealth() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('studio did not become healthy');
}

async function withStudio(callback) {
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio411-'));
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
  await page.waitForTimeout(2000);
}

/** Everything the presentation promises, measured on screen. */
async function quality(page) {
  return page.evaluate(() => {
    const state = window.__studio.state;
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const drawerEl = document.querySelector('#diagnosis');
    const drawerOpen = document.body.dataset.drawer !== 'closed';
    const drawer = drawerOpen ? drawerEl.getBoundingClientRect() : null;
    const device = document.querySelector('.device');
    const win = device.getElementById?.('x') ?? device.querySelector('.device__window');
    const winRect = win.getBoundingClientRect();
    const camera = window.__studio.cameras.get(state.activeViewportId);
    const image = device.querySelector('img.shot');
    const imageRect = image.getBoundingClientRect();
    const viewport = state.model.viewports.get(state.activeViewportId);
    const element = viewport?.elements.get(state.selectedKey);

    let elementInfo = null;
    if (element?.rect) {
      const projected = camera.projectRect(element.rect);
      const left = winRect.left + projected.left;
      const top = winRect.top + projected.top;
      elementInfo = {
        screenWidth: projected.width,
        screenHeight: projected.height,
        fractionOfWindow: projected.width / camera.windowWidth,
        fullyInside: projected.left >= -0.5 && projected.top >= -0.5
          && projected.left + projected.width <= camera.windowWidth + 0.5
          && projected.top + projected.height <= camera.windowHeight + 0.5,
        underPanel: Boolean(drawer && left < drawer.right && left + projected.width > drawer.left
          && top < drawer.bottom && top + projected.height > drawer.top),
      };
    }

    const labels = [...document.querySelectorAll('.anno-label, .anno-swatch')].map((label) => {
      const rect = label.getBoundingClientRect();
      return rect.left < winRect.left - 1 || rect.top < winRect.top - 1
        || rect.right > winRect.right + 1 || rect.bottom > winRect.bottom + 1;
    });

    return {
      mode: state.presentation,
      stageWidthShare: stage.width / document.querySelector('.workspace').getBoundingClientRect().width,
      windowAspect: winRect.width / winRect.height,
      viewportAspect: (viewport?.width ?? 1) / (viewport?.height ?? 1),
      effectiveScale: imageRect.width / camera.pageWidth,
      pageFullyVisible: imageRect.height <= winRect.height + 1,
      element: elementInfo,
      clippedLabels: labels.filter(Boolean).length,
      labelCount: labels.length,
    };
  });
}

async function selectFinding(page, { selector, property }) {
  await page.evaluate((target) => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry =>
      entry.selector === target.selector && entry.property === target.property);
    if (!finding) throw new Error('finding not found');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    state.stepFocus = false;
    window.__studio.renderAll();
    window.__studio.setPresentation('focus');
    window.__studio.focusSelection();
  }, { selector, property });
  await page.waitForTimeout(1400);
}

test('4.1.1: the evidence is shown at a readable size, not fitted into a strip', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);

      // Viewport mode: the recorded viewport shape, the page at close to real size.
      await page.evaluate(() => window.__studio.setPresentation('viewport'));
      await page.waitForTimeout(1200);
      const viewportMode = await quality(page);
      assert.equal(viewportMode.mode, 'viewport');
      assert.ok(viewportMode.effectiveScale >= 0.8,
        `page should render near real size, saw ${viewportMode.effectiveScale.toFixed(2)}×`);
      assert.ok(Math.abs(viewportMode.windowAspect - viewportMode.viewportAspect) < 0.05,
        `window should keep the recorded aspect: window ${viewportMode.windowAspect.toFixed(2)} vs viewport ${viewportMode.viewportAspect.toFixed(2)}`);

      // Focus mode uses the whole stage and frames the element.
      await selectFinding(page, { selector: '#card-basic', property: 'border-top-left-radius' });
      const focus = await quality(page);
      assert.equal(focus.mode, 'focus');
      assert.ok(focus.stageWidthShare > 0.9, 'the stage is the whole workspace');
      assert.ok(focus.element, 'the element is selected');
      assert.ok(focus.element.fractionOfWindow >= 0.4,
        `the element should be inspectable without manual zoom, saw ${(focus.element.fractionOfWindow * 100).toFixed(0)}% of the window`);
      assert.equal(focus.element.fullyInside, true, 'the whole target is inside the window');
      assert.equal(focus.clippedLabels, 0, 'no annotation is clipped');
      assert.ok(focus.effectiveScale >= 1.5,
        `focus should magnify the evidence, saw ${focus.effectiveScale.toFixed(2)}×`);

      // Overview shows the entire document.
      await page.evaluate(() => window.__studio.setPresentation('overview'));
      await page.waitForTimeout(1100);
      const overview = await quality(page);
      assert.equal(overview.mode, 'overview');
      assert.equal(overview.pageFullyVisible, true, 'overview shows the whole captured document');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.1: the inspector never covers the inspected element', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await page.evaluate(() => { document.body.dataset.drawer = 'closed'; window.__studio.layoutDevices(); });
      await selectFinding(page, { selector: '#card-basic', property: 'border-top-left-radius' });
      const closed = await quality(page);
      assert.equal(closed.element.underPanel, false);

      // Open the inspector: the camera must re-frame inside the unobstructed area.
      await page.locator('#btn-drawer').click();
      await page.waitForTimeout(1300);
      const opened = await quality(page);
      assert.equal(opened.element.underPanel, false, 'opening the inspector must not hide the target');
      assert.equal(opened.element.fullyInside, true);
      assert.ok(opened.clippedLabels === 0, 'labels stay inside the window');
      assert.ok(opened.element.fractionOfWindow >= 0.3,
        'the element stays legible with the inspector open');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.1: the camera frames the target, is interruptible and resets', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectFinding(page, { selector: '#basic-cta', property: 'height' });

      const framed = await page.evaluate(() => {
        const state = window.__studio.state;
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const projected = camera.projectRect(element.rect);
        const safe = camera.safeBox;
        return {
          scale: camera.scale,
          viewportFit: camera.viewportFitScale,
          centreErrorX: Math.abs((projected.left + projected.width / 2) - (safe.left + safe.width / 2)),
          centreErrorY: Math.abs((projected.top + projected.height / 2) - (safe.top + safe.height / 2)),
          heightFraction: projected.height / camera.windowHeight,
        };
      });
      assert.ok(framed.scale > framed.viewportFit, 'focus magnifies');
      assert.ok(framed.heightFraction >= 0.1,
        `a height defect needs the element tall enough to read, saw ${(framed.heightFraction * 100).toFixed(0)}%`);
      assert.ok(framed.centreErrorX < 2 && framed.centreErrorY < 2,
        `the target is centred in the safe area: ${JSON.stringify(framed)}`);

      // Interruption: a manual zoom mid-flight wins and settles exactly.
      await page.locator('#btn-zoom-in').click();
      await page.waitForTimeout(120);
      await page.locator('#btn-zoom-out').click();
      await page.waitForTimeout(1000);
      const settled = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { moving: camera.isMoving(), x: camera.x, tx: camera.tx, z: camera.z, tz: camera.tz };
      });
      assert.equal(settled.moving, false, 'the camera settles on the last target');
      assert.ok(Math.abs(settled.x - settled.tx) < 0.5 && Math.abs(settled.z - settled.tz) < 0.001);

      // Reset returns to the recorded viewport at real size.
      await page.locator('#btn-reset-view').click();
      await page.waitForTimeout(1000);
      const reset = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { scale: camera.scale, fit: camera.viewportFitScale };
      });
      assert.ok(Math.abs(reset.scale - reset.fit) < 0.01, 'reset returns to the fitted viewport');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.1: seeking reconstructs the same inspection state', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);

      const snapshot = () => page.evaluate(() => {
        const state = window.__studio.state;
        return {
          index: state.index,
          selected: state.selectedKey,
          property: state.selectedProperty,
          viewport: state.activeViewportId,
          position: document.querySelector('#transport-pos').textContent.trim(),
          causeFile: document.querySelector('.cause__file')?.textContent?.trim() ?? null,
        };
      });

      await page.locator('.finding-row').nth(3).click();
      await page.waitForTimeout(800);
      const first = await snapshot();
      await page.locator('#btn-next').click();
      await page.waitForTimeout(250);
      await page.locator('#btn-next').click();
      await page.waitForTimeout(250);
      assert.notEqual((await snapshot()).index, first.index);

      await page.evaluate((target) => window.__studio.seek(target), first.index);
      await page.waitForTimeout(700);
      assert.deepEqual(await snapshot(), first, 'seeking back restores the exact state');

      const steps = await page.locator('.step').count();
      assert.ok(steps >= 5 && steps <= 6);
      const labels = (await page.locator('.step__name').allTextContents()).join(' ').toLowerCase();
      assert.ok(labels.includes('measure') && labels.includes('verify'));
    } finally {
      await browser.close();
    }
  });
});

test('4.1.1: evidence on screen is the evidence in the run', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const reportFindings = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
        return report.findings.length;
      });
      assert.equal(await page.locator('.finding-row').count(), reportFindings);

      await selectFinding(page, { selector: '#card-basic', property: 'border-top-left-radius' });
      const shown = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
        const state = window.__studio.state;
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const cause = report.causes.find(entry => entry.affected.some(affected =>
          affected.elementKey === element.key && affected.property === state.selectedProperty));
        return {
          proof: document.querySelector('.proof__flow')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
          note: document.querySelector('.proof__note')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          where: document.querySelector('.cause__file')?.textContent?.trim() ?? '',
          code: document.querySelector('.cause__code')?.textContent?.trim() ?? '',
          before: cause?.counterfactual?.before ?? null,
          after: cause?.counterfactual?.after ?? null,
          line: cause?.declaration?.line ?? null,
          file: cause?.declaration?.file ?? null,
          text: cause?.declaration?.text ?? null,
        };
      });
      assert.ok(shown.proof.includes(String(shown.before)) && shown.proof.includes(String(shown.after)),
        'the proof shows the recorded before and after');
      assert.match(shown.note, /not once per element/, 'scope of the representative test is stated');
      assert.ok(shown.where.includes(`${shown.file}:${shown.line}`), 'the location is the recorded one');
      assert.ok(shown.code.includes(shown.text.replace(/;$/, '')), 'the code shown is the recorded declaration');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.1: reduced motion resolves camera moves without animation', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    try {
      await runWorkshop(page);
      await selectFinding(page, { selector: '#card-basic', property: 'border-top-left-radius' });
      const before = await page.evaluate(() => window.__studio.cameras.get(window.__studio.state.activeViewportId).scale);
      await page.evaluate(() => window.__studio.setPresentation('overview'));
      await page.waitForTimeout(90);
      const after = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { scale: camera.scale, moving: camera.isMoving() };
      });
      assert.notEqual(after.scale, before, 'the camera still moves');
      assert.equal(after.moving, false, 'and it resolves instantly');
    } finally {
      await browser.close();
    }
  });
});
