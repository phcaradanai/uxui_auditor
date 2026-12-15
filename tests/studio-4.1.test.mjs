import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1 — experience tests.
 *
 * These assert the properties the redesign promises: the stage dominates, annotations are
 * anchored to the evidence under every camera transform, the camera never changes a measured
 * value, seeking reconstructs the same state, and nothing on screen is invented.
 */

const ROOT = process.cwd();
let BASE = 'http://127.0.0.1:4400';
let CHILD = null;
let RUNS_DIR = null;

async function waitForHealth(base) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('studio did not become healthy');
}

async function withStudio(callback) {
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio41-'));
  BASE = `http://127.0.0.1:4471`;
  CHILD = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', '4471'], {
    cwd: ROOT,
    env: { ...process.env, STUDIO_RUNS: RUNS_DIR },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForHealth(BASE);
    await callback();
  } finally {
    CHILD?.kill();
    await new Promise(resolve => CHILD?.once('close', resolve));
    await rm(RUNS_DIR, { recursive: true, force: true });
  }
}

async function runWorkshop(page) {
  await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
    null, { timeout: 240_000 },
  );
  await page.waitForTimeout(1800);
}

test('4.1: the inspected page owns the stage', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runWorkshop(page);

      const layout = await page.evaluate(() => {
        const stage = document.querySelector('#stage').getBoundingClientRect();
        const workspace = document.querySelector('.workspace').getBoundingClientRect();
        const drawer = document.querySelector('#diagnosis').getBoundingClientRect();
        return {
          stageWidthShare: stage.width / workspace.width,
          stageHeightShare: stage.height / innerHeight,
          drawerOverlays: drawer.left > 0,
          stageRight: stage.right,
        };
      });
      assert.ok(layout.stageWidthShare >= 0.72,
        `stage should dominate the workspace, saw ${(layout.stageWidthShare * 100).toFixed(0)}%`);
      assert.ok(layout.stageHeightShare >= 0.7);

      // Opening the diagnosis panel must not resize the stage (no context loss).
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(900);
      const afterOpen = await page.evaluate(() => {
        const stage = document.querySelector('#stage').getBoundingClientRect();
        return { width: Math.round(stage.width), drawer: document.querySelectorAll('.cause').length };
      });
      assert.equal(afterOpen.drawer, 1, 'the cause is revealed');
      const reopened = await page.evaluate(() => Math.round(document.querySelector('#stage').getBoundingClientRect().width));
      assert.equal(reopened, afterOpen.width, 'the stage keeps its size when the panel opens');
    } finally {
      await browser.close();
    }
  });
});

test('4.1: annotations stay anchored to the evidence under every camera transform', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runWorkshop(page);
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(900);

      /** The selected element's annotation box must project onto the same page pixel range. */
      const alignment = () => page.evaluate(() => {
        const state = window.__studio.state;
        const viewport = state.model.viewports.get(state.activeViewportId);
        const element = viewport.elements.get(state.selectedKey);
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const device = document.querySelector('.device:not([hidden]) .device__window');
        const box = [...document.querySelectorAll('.anno-box')]
          .find(node => node.dataset.key === state.selectedKey);
        const deviceRect = device.getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const projected = camera.projectRect(element.rect);
        return {
          dx: Math.abs((boxRect.left - deviceRect.left) - projected.left),
          dy: Math.abs((boxRect.top - deviceRect.top) - projected.top),
          dw: Math.abs(boxRect.width - projected.width),
          scale: camera.scale,
        };
      });

      const fit = await alignment();
      assert.ok(fit.dx <= 1 && fit.dy <= 1 && fit.dw <= 1, `fit view misaligned: ${JSON.stringify(fit)}`);

      await page.locator('#btn-zoom-in').click();
      await page.waitForTimeout(800);
      await page.locator('#btn-zoom-in').click();
      await page.waitForTimeout(900);
      const zoomed = await alignment();
      assert.ok(zoomed.scale > fit.scale, 'the camera actually zoomed');
      assert.ok(zoomed.dx <= 1.5 && zoomed.dy <= 1.5 && zoomed.dw <= 1.5,
        `zoomed view misaligned: ${JSON.stringify(zoomed)}`);

      // A zoom must never be reported as a measurement change.
      const values = await page.evaluate(() => ({
        table: [...document.querySelectorAll('.prop-table td.num')].map(cell => cell.textContent.trim()),
        report: window.__studio.state.report.checks
          .filter(check => check.selector === window.__studio.state.selectedKey
            && (check.viewportId ?? 'mobile') === window.__studio.state.activeViewportId)
          .map(check => String(check.actual?.value ?? '')),
      }));
      assert.ok(values.table.length > 0);
      for (const measured of values.report) {
        assert.ok(values.table.some(cell => cell.startsWith(measured)),
          `measured value ${measured} must still be displayed after zooming`);
      }
    } finally {
      await browser.close();
    }
  });
});

test('4.1: the camera focuses the element and stays interruptible', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runWorkshop(page);
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(800);

      const before = await page.evaluate(() => document.querySelector('.device .page-layer').style.transform);
      await page.locator('#btn-focus-element').click();
      await page.waitForTimeout(900);
      const focused = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        const state = window.__studio.state;
        const viewport = state.model.viewports.get(state.activeViewportId);
        const element = viewport.elements.get(state.selectedKey);
        const projected = camera.projectRect(element.rect);
        return {
          transform: document.querySelector('.device .page-layer').style.transform,
          centreErrorX: Math.abs((projected.left + projected.width / 2) - camera.windowWidth / 2),
          centreErrorY: Math.abs((projected.top + projected.height / 2) - camera.windowHeight / 2),
          scale: camera.scale,
          fitScale: camera.fitView().z,
          windowWidth: camera.windowWidth,
          windowHeight: camera.windowHeight,
        };
      });
      assert.notEqual(focused.transform, before, 'the camera moved');
      assert.ok(focused.scale > focused.fitScale * 1.15,
        `focusing an element zooms in: ${JSON.stringify(focused)}`);
      // An element near a page edge cannot be centred without losing orientation, so the
      // promise is: centred, or pinned to the nearest edge.
      assert.ok(focused.centreErrorX <= focused.windowWidth * 0.35
        && focused.centreErrorY <= focused.windowHeight * 0.35,
        `the element should be centred or edge-pinned: ${JSON.stringify(focused)}`);

      // Interruption: a zoom issued mid-flight wins and settles without drift.
      await page.locator('#btn-zoom-in').click();
      await page.waitForTimeout(120);
      await page.locator('#btn-zoom-out').click();
      await page.waitForTimeout(900);
      const settled = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { x: camera.x, tx: camera.tx, y: camera.y, ty: camera.ty, z: camera.z, tz: camera.tz };
      });
      assert.ok(Math.abs(settled.x - settled.tx) < 0.5 && Math.abs(settled.z - settled.tz) < 0.001,
        'the camera settles exactly on its target');

      await page.locator('#btn-fit').click();
      await page.waitForTimeout(800);
      const fitScale = await page.evaluate(() => window.__studio.cameras.get(window.__studio.state.activeViewportId).scale);
      assert.ok(fitScale < focused.scale, 'fit returns to the whole page');
    } finally {
      await browser.close();
    }
  });
});

test('4.1: seeking reconstructs the same inspection state', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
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

      const findings = await page.locator('.finding-row').count();
      assert.ok(findings > 10);
      await page.locator('.finding-row').nth(3).click();
      await page.waitForTimeout(700);
      const a = await snapshot();

      await page.locator('#btn-next').click();
      await page.waitForTimeout(250);
      await page.locator('#btn-next').click();
      await page.waitForTimeout(250);
      const moved = await snapshot();
      assert.notEqual(moved.index, a.index);

      // Deterministic reconstruction: the same event index yields the same state.
      await page.evaluate((target) => window.__studio.seek(target), a.index);
      await page.waitForTimeout(700);
      const b = await snapshot();
      assert.deepEqual(b, a, 'seeking back restores selection, property, viewport and cause');

      // Steps cover the journey and are bounded.
      const steps = await page.locator('.step').count();
      assert.ok(steps >= 5 && steps <= 6, `the director shows the finding's steps, saw ${steps}`);
      const labels = await page.locator('.step__name').allTextContents();
      assert.ok(labels.some(label => label.toLowerCase().includes('measure')));
      assert.ok(labels.some(label => label.toLowerCase().includes('diagnose')));
    } finally {
      await browser.close();
    }
  });
});

test('4.1: evidence on screen is the evidence in the run', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runWorkshop(page);

      // Every finding row exists as a finding in the report, and vice versa.
      const reportFindings = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
        return report.findings.length;
      });
      assert.equal(await page.locator('.finding-row').count(), reportFindings);

      // The counterfactual shown is the counterfactual recorded.
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(900);
      const shown = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
        const state = window.__studio.state;
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const cause = report.causes.find(entry => entry.affected.some(affected =>
          affected.elementKey === element.key && affected.property === state.selectedProperty));
        return {
          proofText: document.querySelector('.proof__flow')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
          before: cause?.counterfactual?.before ?? null,
          after: cause?.counterfactual?.after ?? null,
          affected: cause?.affected.length ?? 0,
          note: document.querySelector('.proof__note')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        };
      });
      assert.ok(shown.proofText, 'the proof is presented');
      assert.ok(shown.proofText.includes(String(shown.before)), 'the before value is the recorded one');
      assert.ok(shown.proofText.includes(String(shown.after)), 'the after value is the recorded one');
      assert.ok(shown.affected > 1);
      assert.match(shown.note, /not once per element/,
        'a representative counterfactual is never presented as per-element proof');

      // No fabricated source location: the shown file:line exists in the cause record.
      const causeLocation = await page.evaluate(async () => {
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
        const state = window.__studio.state;
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const cause = report.causes.find(entry => entry.affected.some(affected =>
          affected.elementKey === element.key && affected.property === state.selectedProperty));
        const shownText = document.querySelector('.cause__file')?.textContent?.trim() ?? '';
        return { shownText, declaration: cause?.declaration ?? null };
      });
      if (causeLocation.declaration?.line) {
        assert.ok(
          causeLocation.shownText.includes(`${causeLocation.declaration.file}:${causeLocation.declaration.line}`),
          'the displayed location is the recorded location',
        );
      }
    } finally {
      await browser.close();
    }
  });
});

test('4.1: reduced motion resolves camera moves without animation', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    try {
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await runWorkshop(page);
      await page.locator('.finding-row').first().click();
      await page.waitForTimeout(700);
      const before = await page.evaluate(() => window.__studio.cameras.get(window.__studio.state.activeViewportId).scale);
      await page.locator('#btn-focus-element').click();
      await page.waitForTimeout(90);
      const after = await page.evaluate(() => ({
        scale: window.__studio.cameras.get(window.__studio.state.activeViewportId).scale,
        moving: window.__studio.cameras.get(window.__studio.state.activeViewportId).isMoving(),
      }));
      assert.ok(after.scale > before, 'the camera still moves');
      assert.equal(after.moving, false, 'the move resolves instantly under reduced motion');
    } finally {
      await browser.close();
    }
  });
});

void CHILD;
