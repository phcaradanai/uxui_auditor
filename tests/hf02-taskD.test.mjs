import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * HF02 / Task D — the composition contract.
 *
 * The defect this file locks down: with the navigation rail and the inspector both open, the
 * floating Lens overlapped the inspected element at 1600×1000 (`lensOverTarget`). Placement
 * heuristics cannot fix that — the supporting content now owns a *reserved region*, and the
 * camera frames the target in the space that region leaves free.
 *
 * Every assertion here is a measurement of the running application.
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio-hf02d-'));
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
    window.__studio.activateFinding(finding, finding.viewportId);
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

/** The projection the user actually sees, plus the regions the chrome reserves. */
const geometry = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null;
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  };
  const overlaps = (a, b) => Boolean(a && b
    && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
  const contains = (outer, inner) => Boolean(outer && inner
    && inner.left >= outer.left - 1 && inner.right <= outer.right + 1
    && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1);
  const state = window.__studio.state;
  const camera = window.__studio.cameras.get(state.activeViewportId);
  const viewport = state.model.viewports.get(state.activeViewportId);
  const element = viewport?.elements.get(state.selectedKey);
  const windowRect = document.querySelector('.device .device__window').getBoundingClientRect();
  const projected = element?.rect ? camera.projectRect(element.rect) : null;
  const target = projected ? {
    left: windowRect.left + projected.left,
    top: windowRect.top + projected.top,
    right: windowRect.left + projected.left + projected.width,
    bottom: windowRect.top + projected.top + projected.height,
  } : null;
  const safe = camera.safeBox;
  const safeRect = {
    left: windowRect.left + safe.left,
    top: windowRect.top + safe.top,
    right: windowRect.left + safe.left + safe.width,
    bottom: windowRect.top + safe.top + safe.height,
  };
  const lens = rect('#inspection-lens');
  const region = rect('#diagnosis');
  const rail = rect('#left-rail');
  const banner = rect('#beat-banner');
  return {
    beat: state.beats?.[state.beat]?.kind ?? null,
    scale: camera.scale,
    target,
    lens,
    region,
    rail,
    banner,
    targetInSafe: contains(safeRect, target),
    lensInRegion: contains(region, lens),
    lensOverTarget: overlaps(lens, target),
    targetUnderRegion: overlaps(region, target),
    bannerUnderRail: overlaps(rail, banner),
    bannerUnderRegion: overlaps(region, banner),
    // Positive means the reserved region starts after the frame's right edge — the space the
    // camera framed was computed with the region already subtracted.
    safeClearance: region ? region.left - safeRect.right : null,
    // A "primary readout" pairs a large value with an explicit measured/expected label.
    stageReadouts: countReadouts(document.querySelector('#stage')),
    regionReadouts: countReadouts(document.querySelector('#context')),
  };

  /** Outermost elements that present a large value next to a measured/expected label. */
  function countReadouts(root) {
    if (!root) return 0;
    const nodes = [...root.querySelectorAll('*')];
    const leaves = (node) => [...node.querySelectorAll('*')].filter((child) => child.children.length === 0);
    const candidates = nodes.filter((node) => {
      const children = leaves(node);
      const labelled = children.some((child) => /^(measured|expected)$/i.test((child.textContent ?? '').trim()));
      const valued = children.some((child) => /^\d+(\.\d+)?\s*px$/.test((child.textContent ?? '').trim())
        && parseFloat(getComputedStyle(child).fontSize) >= 14);
      return labelled && valued;
    });
    return candidates.filter((node) => !candidates.some((other) => other !== node && other.contains(node))).length;
  }
});

test('D1: the reserved region is excluded from the frame at every supported width', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.evaluate(() => {
        if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
        if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
      });
      await page.waitForTimeout(1500);
      // Phase 4.1.5: this run records 2x supplemental page evidence, so the derived guided cap is
      // min(4, sourceDensity / displayDpr) = 2 on this DPR-1 display. The promise is unchanged — a
      // guided re-frame still may not magnify past the raster detail the recording actually holds.
      const cap = await page.evaluate(() => window.__studio.guidedMaxScale());
      assert.equal(cap, 2, 'the workshop run carries 2x evidence, so the derived cap is 2x');
      // Resizing the real window is also the resize-regression check: the banner is re-measured,
      // the panels are re-placed and the camera re-frames inside the new band.
      for (const [width, height] of [[1366, 768], [1536, 960], [1600, 1000], [1920, 1080], [1600, 1000]]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(1400);
        const measured = await geometry(page);
        assert.equal(measured.beat, 'compare');
        assert.equal(await page.evaluate(() => window.innerWidth), width,
          `${width}×${height}: the window really changed size`);
        assert.ok(measured.scale <= cap + 0.001,
          `${width}×${height}: a guided re-frame must stay inside the derived ${cap}x cap, saw ${measured.scale}`);
        assert.equal(measured.lensOverTarget, false, `${width}×${height}: the Lens must not cover the target`);
        assert.equal(measured.targetUnderRegion, false, `${width}×${height}: the panel must not cover the target`);
        assert.equal(measured.targetInSafe, true, `${width}×${height}: the target is framed in the reserved band`);
        assert.equal(measured.lensInRegion, true, `${width}×${height}: the Lens is inside the reserved region`);
        assert.ok(measured.safeClearance !== null && measured.safeClearance >= -1,
          `${width}×${height}: the reserved region must start outside the frame, clearance ${measured.safeClearance}px`);
        assert.equal(measured.bannerUnderRail, false, `${width}×${height}: the rail clears the banner`);
        assert.equal(measured.bannerUnderRegion, false, `${width}×${height}: the inspector clears the banner`);
        assert.ok(measured.banner !== null, `${width}×${height}: the beat banner is on screen`);
      }
    } finally {
      await browser.close();
    }
  });
});

test('D2: one contextual surface per beat — never two at once', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      const inspect = () => page.evaluate(() => {
        const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        // "On screen" is a rendered measurement, not a DOM membership test: a surface that is
        // hidden behind the panel is not competing for the reader's attention.
        const shown = (selector) => {
          const node = document.querySelector(selector);
          if (!node) return false;
          const box = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return box.width > 4 && box.height > 4 && style.visibility !== 'hidden'
            && style.display !== 'none' && node.offsetParent !== null;
        };
        return {
          kind: window.__studio.contextBeat()?.kind ?? null,
          drawer: document.body.dataset.drawer,
          surface: text('#drawer-surface'),
          hasLens: shown('#inspection-lens'),
          hasCause: shown('.cause'),
          hasProof: shown('.proof__flow'),
          hasInspector: shown('#inspector'),
          region: text('#context'),
        };
      });

      await page.evaluate(() => window.__studio.goToBeat(0));
      await page.waitForTimeout(700);
      const observe = await inspect();
      assert.equal(observe.kind, null, 'observe has no contextual surface');
      assert.equal(observe.drawer, 'closed', 'and the panel stays out of the way');

      await page.evaluate(() => window.__studio.goToBeat(2));
      await page.waitForTimeout(900);
      const measure = await inspect();
      assert.equal(measure.surface, 'Measurement');
      assert.equal(measure.hasLens, true, 'measure is the measurement and its Lens');
      assert.equal(measure.hasCause, false, 'measure does not spend the cause');
      assert.equal(measure.hasProof, false, 'nor the proof');
      assert.equal(measure.hasInspector, false, 'the full report is not competing with it');

      await page.evaluate(() => window.__studio.goToBeat(4));
      await page.waitForTimeout(900);
      const diagnose = await inspect();
      assert.equal(diagnose.surface, 'Cause');
      assert.equal(diagnose.hasLens, false, 'diagnose does not keep the measurement on screen');
      assert.equal(diagnose.hasCause, true);
      assert.equal(diagnose.hasProof, false, 'diagnose does not reveal the counterfactual early');

      await page.evaluate(() => window.__studio.goToBeat(5));
      await page.waitForTimeout(900);
      const verify = await inspect();
      assert.equal(verify.surface, 'Counterfactual');
      assert.equal(verify.hasProof, true);
      assert.equal(verify.hasLens, false);

      await page.evaluate(() => window.__studio.goToBeat(6));
      await page.waitForTimeout(900);
      const complete = await inspect();
      assert.equal(complete.surface, 'Complete');
      assert.match(complete.region, /inspection history/i, 'continue summarises the completed inspection');
      assert.match(complete.region, /measured/i);
    } finally {
      await browser.close();
    }
  });
});

test('D3: exactly one primary measurement readout is on screen per beat', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      for (const [index, expected] of [[0, 0], [1, 0], [2, 1], [3, 1], [4, 0], [5, 0], [6, 1]]) {
        await page.evaluate((target) => window.__studio.goToBeat(target), index);
        await page.waitForTimeout(900);
        const measured = await geometry(page);
        assert.equal(measured.stageReadouts, 0,
          `${measured.beat}: no measurement readout may float over the evidence`);
        assert.ok(measured.regionReadouts <= 1,
          `${measured.beat}: at most one primary readout in the region, saw ${measured.regionReadouts}`);
        assert.equal(measured.regionReadouts, expected,
          `${measured.beat}: expected ${expected} primary readout(s) in the region`);
      }
      // The old floating surfaces are gone for good.
      const legacy = await page.evaluate(() => ({
        readout: Boolean(document.querySelector('#stage-readout')),
        history: Boolean(document.querySelector('#journey-history')),
      }));
      assert.equal(legacy.readout, false, 'no second floating readout exists');
      assert.equal(legacy.history, false, 'no competing history strip competes with the region');
    } finally {
      await browser.close();
    }
  });
});

test('D4: guided beats never upscale beyond the recorded raster detail', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      // Phase 4.1.5: the Studio's workshop run records supplemental 2x page evidence, so the
      // derived cap is min(4, sourceDensity / displayDpr) = 2 on a DPR-1 display. The rule is
      // unchanged: never magnify beyond the raster detail actually recorded.
      const basis = await page.evaluate(() => {
        const studio = window.__studio;
        const viewportId = studio.state.activeViewportId;
        return {
          cap: studio.guidedMaxScale(),
          density: studio.pageDensityFor(viewportId),
          dpr: window.devicePixelRatio,
          cameraDensity: studio.cameras.get(viewportId)?.sourceDensity,
          cameraCap: studio.cameras.get(viewportId)?.usefulMaxScale,
        };
      });
      const expectedCap = Math.max(1, Math.min(4, basis.density / Math.max(basis.dpr, 1)));
      assert.equal(basis.density, 2, 'the Studio run captured 2x supplemental page evidence');
      assert.equal(basis.cap, expectedCap);
      assert.equal(basis.cap, 2);
      assert.equal(basis.cameraDensity, 2);
      assert.equal(basis.cameraCap, expectedCap);
      const cap = basis.cap;
      for (let index = 0; index < 7; index++) {
        await page.evaluate((target) => window.__studio.goToBeat(target), index);
        await page.waitForTimeout(800);
        const scale = await page.evaluate(() => {
          const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
          return camera.scale;
        });
        assert.ok(scale <= cap + 0.001,
          `beat ${index}: a guided beat must not magnify beyond the 2x raster detail, saw ${scale.toFixed(3)}x`);
      }
      // Without supplemental evidence the derived cap falls back to the historical 1x rule: an old
      // recording (or a canonical-only run) behaves exactly as it did in 4.1.2.
      const fallback = await page.evaluate(async () => {
        const studio = window.__studio;
        const state = studio.state;
        const saved = new Map(state.model.pages2x);
        const savedEvents = new Map(state.model.hiresAvailability);
        state.model.pages2x.clear();
        state.model.hiresAvailability.clear();
        studio.syncDeviceAssets();
        await new Promise((resolve) => setTimeout(resolve, 500));
        const fallbackCap = studio.guidedMaxScale();
        studio.goToBeat(3);
        await new Promise((resolve) => setTimeout(resolve, 800));
        const scale = studio.cameras.get(state.activeViewportId).scale;
        state.model.pages2x = saved;
        state.model.hiresAvailability = savedEvents;
        studio.syncDeviceAssets();
        await new Promise((resolve) => setTimeout(resolve, 500));
        return { cap: fallbackCap, scale };
      });
      assert.equal(fallback.cap, 1, 'a recording with canonical 1x evidence keeps the 1x cap');
      assert.ok(fallback.scale <= 1.001, `canonical framing must stay within 1x, saw ${fallback.scale.toFixed(3)}x`);
      assert.equal(await page.evaluate(() => window.__studio.guidedMaxScale()), 2, 'restored supplemental evidence regains the 2x cap');
      // An explicit user zoom is still allowed to magnify: the cap is a presentation rule, not a
      // capability limit.
      const manual = await page.evaluate(() => {
        window.__studio.pause();
        window.__studio.focusSelection({ zoom: 2.6 });
        return window.__studio.cameras.get(window.__studio.state.activeViewportId).tz;
      });
      assert.ok(manual > cap, `manual zoom must still magnify, saw ${manual.toFixed(3)}x`);
    } finally {
      await browser.close();
    }
  });
});

test('D5: a check with no drawable geometry still gets one readout per beat', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      // Typography has no recorded geometry the Lens can draw, so the region itself must state the
      // numbers instead of going blank. This one is a passing check, so it also proves that a pass
      // is presented as a result and never as a defect.
      const started = await page.evaluate(() => {
        const state = window.__studio.state;
        window.__studio.seek(state.events.length - 1);
        const viewportId = state.model.order.find((id) => [...state.model.viewports.get(id).checks.values()]
          .some((check) => check.selector === '#hero-note' && check.property === 'font-size'));
        state.activeViewportId = viewportId;
        state.selectedKey = '#hero-note';
        state.selectedProperty = 'font-size';
        state.focusKey = '#hero-note';
        window.__studio.renderAll();
        const ok = window.__studio.startJourney();
        window.__studio.pause();
        return { ok, beats: state.beats?.map((beat) => beat.kind), family: window.__studio.journeySubject()?.descriptor.familyId };
      });
      assert.equal(started.ok, true);
      assert.equal(started.family, 'text');
      assert.deepEqual(started.beats, ['observe', 'acquire', 'measure', 'compare', 'continue']);
      await page.waitForTimeout(400);

      const read = () => page.evaluate(() => {
        const region = document.querySelector('#context');
        return {
          kind: window.__studio.contextBeat()?.kind ?? null,
          region: region && !region.hidden ? region.textContent.replace(/\s+/g, ' ').trim() : '',
          readout: document.querySelector('.context__readout')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          lens: Boolean(document.querySelector('#inspection-lens')
            && !document.querySelector('#inspection-lens').hidden),
          tone: document.querySelector('#context-subject .context__state')?.dataset.tone ?? null,
        };
      });

      await page.evaluate(() => window.__studio.goToBeat(2));
      await page.waitForTimeout(900);
      const measure = await read();
      assert.equal(measure.kind, 'measure');
      assert.equal(measure.lens, false, 'there is no geometry to draw for this property');
      assert.match(measure.readout, /measured/i, 'the measured value is stated');
      assert.match(measure.readout, /\d+\s*px/);
      assert.equal(/expected/i.test(measure.readout), false, 'the rule is not revealed at measure');
      assert.equal(measure.tone, 'pass', 'a passing check is not presented as a defect');

      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const compare = await read();
      assert.equal(compare.kind, 'compare');
      assert.match(compare.readout, /measured/i);
      assert.match(compare.readout, /expected/i);
      assert.match(compare.readout, /matches the rule/i, 'a pass says so instead of inventing a mismatch');
      assert.notEqual(measure.readout, compare.readout, 'the two beats cannot look the same');
    } finally {
      await browser.close();
    }
  });
});


test('D6: the magnification cap survives a panel toggle and a window resize', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      const cap = await page.evaluate(() => window.__studio.guidedMaxScale());
      assert.equal(cap, 2);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(1100);
      const atBeat = await geometry(page);
      assert.ok(atBeat.scale <= cap + 0.001, `the compare beat frames inside the ${cap}x cap, saw ${atBeat.scale}`);

      // A panel toggle re-frames through the same contract.
      await page.locator('#btn-drawer').click();
      await page.waitForTimeout(1300);
      const toggled = await geometry(page);
      assert.ok(toggled.scale <= cap + 0.001,
        `closing the panel must not re-frame above ${cap}x, saw ${toggled.scale}`);

      // So does a real window resize.
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(1500);
      const resized = await geometry(page);
      assert.ok(resized.scale <= cap + 0.001,
        `resizing must not re-frame above ${cap}x, saw ${resized.scale}`);

      // Manual framing is still allowed to magnify: the cap is a guided-beat rule, not a limit.
      const manual = await page.evaluate(() => {
        window.__studio.stopJourney({ keepBeats: false });
        window.__studio.focusSelection({ zoom: 2.6 });
        return window.__studio.cameras.get(window.__studio.state.activeViewportId).tz;
      });
      assert.ok(manual > cap, `manual zoom must still magnify, saw ${manual.toFixed(3)}x`);
    } finally {
      await browser.close();
    }
  });
});
