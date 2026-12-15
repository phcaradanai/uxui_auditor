import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * HF02 / Task E — visual quality closure.
 *
 * Locks down the defects that were visible but unasserted:
 *   - the Lens SVG clipped its curve and framed it in a corner of an oversized box;
 *   - measure and compare drew their curves on different scales;
 *   - the same measurement was printed three times (floating readout, lens, caption);
 *   - the rule (expected value) was revealed before the compare beat;
 *   - annotations were drawn during observe/acquire, which are defined as overlay-free;
 *   - guided beats upscaled a DPR-1 capture.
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio-hf02e-'));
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

const beat = (page, index) => page.evaluate((target) => window.__studio.goToBeat(target), index);

test('E1: the Lens geometry is framed, centred, unclipped and honestly labelled', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);

      const read = () => page.evaluate(() => {
        const svg = document.querySelector('.lens__art');
        if (!svg) return null;
        const viewBox = svg.getAttribute('viewBox').split(/\s+/).map(Number);
        const bbox = (selector) => {
          const path = document.querySelector(selector);
          if (!path) return null;
          const b = path.getBBox();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        };
        const art = svg.getBoundingClientRect();
        return {
          viewBox: { minX: viewBox[0], minY: viewBox[1], width: viewBox[2], height: viewBox[3] },
          measured: bbox('.lens__arc--measured'),
          expected: bbox('.lens__arc--expected'),
          art: { width: art.width, height: art.height },
          values: [...document.querySelectorAll('.lens__row b')].map(node => node.textContent.trim()),
          caption: document.querySelector('.lens__caption')?.textContent?.trim() ?? '',
          status: document.querySelector('.lens__status')?.textContent?.trim() ?? '',
        };
      });

      await beat(page, 2);
      await page.waitForTimeout(1100);
      const measure = await read();
      assert.ok(measure, 'measure draws the Lens');
      // Fits the frame: the drawn curve reaches the inset margin on both axes and never the edge.
      const inset = Math.min(measure.measured.x, measure.measured.y);
      const far = Math.max(
        measure.measured.x + measure.measured.width,
        measure.measured.y + measure.measured.height,
      );
      assert.ok(inset >= 4, `the curve must not touch the frame edge, saw ${inset.toFixed(1)}`);
      assert.ok(far <= measure.viewBox.width - 4,
        `the curve must stay inside the frame, saw ${far.toFixed(1)} of ${measure.viewBox.width}`);
      assert.ok(far - inset >= measure.viewBox.width * 0.7,
        `the curve should fill its frame, saw ${(far - inset).toFixed(1)} of ${measure.viewBox.width}`);
      assert.equal(measure.values.length, 1, 'one value at measure');
      assert.match(measure.caption, /scale/i, 'measure says the drawing is to scale');
      assert.equal(/expected/i.test(measure.caption), false);

      await beat(page, 3);
      await page.waitForTimeout(1100);
      const compare = await read();
      // One coordinate system and one scale: the drawn size ratio equals the value ratio.
      const measuredValue = Number(compare.values[0].replace(/[^\d.]/g, ''));
      const expectedValue = Number(compare.values[1].replace(/[^\d.]/g, ''));
      const drawnRatio = compare.measured.width / compare.expected.width;
      const valueRatio = measuredValue / expectedValue;
      assert.ok(Math.abs(drawnRatio - valueRatio) < 0.02,
        `both curves share one scale: drawn ${drawnRatio.toFixed(3)} vs value ${valueRatio.toFixed(3)}`);
      // And the larger curve is the one that fills the frame.
      assert.ok(compare.expected.width > compare.measured.width,
        'the expected curve is the larger one here and must be drawn larger');
      assert.match(compare.caption, /illustration/i, 'derived geometry is labelled as derived');
      assert.match(compare.caption, /not a screenshot/i, 'and is not passed off as captured pixels');

      // The illustration is a square that stays inside its card.
      const card = await page.evaluate(() => {
        const host = document.querySelector('#inspection-lens').getBoundingClientRect();
        const art = document.querySelector('.lens__art').getBoundingClientRect();
        return {
          inside: art.left >= host.left - 1 && art.right <= host.right + 1
            && art.top >= host.top - 1 && art.bottom <= host.bottom + 1,
          square: Math.abs(art.width - art.height) <= 1,
        };
      });
      assert.equal(card.inside, true, 'the SVG is never clipped by its card');
      assert.equal(card.square, true, 'the illustration is square, so the corner is not distorted');
    } finally {
      await browser.close();
    }
  });
});

test('E2: observe and acquire are overlay-free, and no overlay survives a beat change', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      const overlays = () => page.evaluate(() => ({
        boxes: document.querySelectorAll('.annotations .anno-box').length,
        arcs: document.querySelectorAll('.annotations .anno-arc').length,
        expected: document.querySelectorAll('.annotations .anno-arc--expected').length,
        labels: document.querySelectorAll('.annotations .anno-label').length,
        leaders: document.querySelectorAll('.annotations .anno-leaders line').length,
      }));

      for (const index of [0, 1]) {
        await beat(page, index);
        await page.waitForTimeout(900);
        const state = await overlays();
        assert.deepEqual(state, { boxes: 0, arcs: 0, expected: 0, labels: 0, leaders: 0 },
          `beat ${index} must show the page with nothing drawn over it`);
      }

      await beat(page, 2);
      await page.waitForTimeout(1000);
      const measure = await overlays();
      assert.ok(measure.boxes === 1 && measure.labels === 1, 'measure annotates the evidence');
      assert.equal(measure.expected, 0, 'and withholds the expected curve');

      await beat(page, 3);
      await page.waitForTimeout(1000);
      const compare = await overlays();
      assert.equal(compare.arcs, 2, 'compare draws both curves on the evidence');
      assert.equal(compare.expected, 1);

      // Back to observe: the overlays must be cleared, not left behind.
      await beat(page, 0);
      await page.waitForTimeout(900);
      const back = await overlays();
      assert.deepEqual(back, { boxes: 0, arcs: 0, expected: 0, labels: 0, leaders: 0 },
        'no annotation survives into an overlay-free beat');
    } finally {
      await browser.close();
    }
  });
});

test('E3: no beat discloses a value that belongs to a later beat', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      const surfaceText = () => page.evaluate(() => {
        const region = document.querySelector('#context');
        const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
        return {
          region: region && !region.hidden ? region.textContent.replace(/\s+/g, ' ').trim() : '',
          caption: text('#caption'),
          banner: text('#beat-banner'),
          expectedArc: document.querySelectorAll('.annotations .anno-arc--expected').length,
        };
      });

      for (const index of [0, 1]) {
        await beat(page, index);
        await page.waitForTimeout(900);
        const state = await surfaceText();
        assert.equal(/expected/i.test(state.caption), false, 'the rule is not named before compare');
        assert.equal(/\b\d+\s*px\b/i.test(state.caption), false, 'nor is any value');
        assert.equal(state.expectedArc, 0);
      }

      await beat(page, 2);
      await page.waitForTimeout(1000);
      const measure = await surfaceText();
      assert.equal(/expected/i.test(measure.region), false, 'measure does not reveal the expectation');
      assert.equal(measure.expectedArc, 0, 'nor draw it on the evidence');
      assert.equal(/expected/i.test(measure.banner), false, 'nor in the beat banner');

      await beat(page, 3);
      await page.waitForTimeout(1000);
      const compare = await surfaceText();
      assert.match(compare.region, /expected/i, 'compare reveals it');
      assert.equal(compare.expectedArc, 1, 'and draws it');

      await beat(page, 4);
      await page.waitForTimeout(1000);
      const diagnose = await surfaceText();
      assert.equal(/counterfactual|before/i.test(diagnose.region), false,
        'diagnose must not spend the counterfactual that verify reveals');

      await beat(page, 5);
      await page.waitForTimeout(1000);
      const verify = await surfaceText();
      assert.match(verify.region, /counterfactual/i, 'verify reveals the recorded proof');
    } finally {
      await browser.close();
    }
  });
});

test('E4: the stylesheet has no literal escape corruption and the disclosure styles apply', async () => {
  const css = await readFile('studio/public/styles.css', 'utf8');
  assert.equal(/\\n/.test(css), false,
    'a literal backslash-n in CSS swallows the following rules (the .insp-more regression)');
  // The rules that were lost must exist as real declarations.
  for (const selector of ['.insp-more > summary', '.insp-more__body', '.insp-meta']) {
    assert.ok(css.includes(selector), `${selector} must be a real rule`);
  }
  // Read the actual rule body rather than a fixed-size window of the file: a missing selector
  // must fail the test, not make it pass.
  const ruleBody = (selector) => {
    const start = css.indexOf(`\n${selector} {`);
    assert.notEqual(start, -1, `${selector} must be a real rule, not a missing one`);
    const open = css.indexOf('{', start);
    const close = css.indexOf('}', open);
    assert.ok(close > open, `${selector} must have a complete body`);
    return css.slice(open + 1, close);
  };
  for (const selector of ['.insp-more > summary', '.insp-more__body', '.insp-meta']) {
    assert.ok(ruleBody(selector).trim().length > 0, `${selector} must declare something`);
  }
  // The Lens is a panel surface, not a floating card over the evidence.
  assert.equal(/position:\s*absolute/.test(ruleBody('.inspection-lens')), false,
    'the Lens must not be absolutely positioned over the stage');
  assert.match(ruleBody('.inspection-lens'), /display:\s*grid/, 'the Lens lays itself out in the panel');
});

test('E5: a closed panel is closed to assistive technology too, and reveals nothing early', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(1));
      await page.waitForTimeout(900);

      const closed = await page.evaluate(() => {
        const drawer = document.querySelector('#diagnosis');
        return {
          drawer: document.body.dataset.drawer,
          inert: drawer.inert,
          ariaHidden: drawer.getAttribute('aria-hidden'),
          pressed: document.querySelector('#btn-drawer').getAttribute('aria-pressed'),
        };
      });
      assert.equal(closed.drawer, 'closed', 'acquire keeps the panel out of the way');
      assert.equal(closed.inert, true, 'a moved-off-screen panel must not stay focusable');
      assert.equal(closed.ariaHidden, 'true', 'nor exposed to the accessibility tree');
      assert.equal(closed.pressed, 'false', 'and the toggle says so');

      // If the reader opens it anyway, it must not fall back to the full report: the cause and the
      // expected value belong to later beats.
      await page.locator('#btn-drawer').click();
      await page.waitForTimeout(900);
      const opened = await page.evaluate(() => ({
        drawer: document.body.dataset.drawer,
        inert: document.querySelector('#diagnosis').inert,
        pressed: document.querySelector('#btn-drawer').getAttribute('aria-pressed'),
        surface: document.querySelector('#drawer-surface')?.textContent,
        region: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        cause: Boolean(document.querySelector('#context .cause')),
        inspectorHtml: document.querySelector('#inspector').innerHTML.length,
      }));
      assert.equal(opened.inert, false, 'an open panel is interactive again');
      assert.equal(opened.pressed, 'true');
      assert.equal(opened.cause, false, 'no cause before the diagnose beat');
      assert.equal(/expected/i.test(opened.region), false, 'no expected value before the compare beat');
      assert.equal(opened.inspectorHtml, 0, 'and the full report is not rendered behind it');
      assert.equal(opened.surface, 'Inspecting');
    } finally {
      await browser.close();
    }
  });
});

test('E6: an optional surface can fail, be recorded, and recover without touching the evidence', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await openJourney(page);
      await page.evaluate(() => window.__studio.goToBeat(4));
      await page.waitForTimeout(900);

      const result = await page.evaluate(() => {
        const body = document.querySelector('#context-body');
        const original = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
        Object.defineProperty(body, 'innerHTML', {
          configurable: true,
          get() { return ''; },
          set() { throw new Error('context-boom'); },
        });
        window.__studio.renderAll();
        const failed = {
          recorded: window.__studio.state.surfaceErrors?.context ?? null,
          cleared: body.textContent.trim().length === 0,
          evidencePainted: document.querySelector('.device .page-layer img').getBoundingClientRect().width > 100,
          devices: document.querySelectorAll('.device').length,
        };
        delete body.innerHTML;
        if (original) Object.defineProperty(body, 'innerHTML', original);
        window.__studio.renderAll();
        const recovered = {
          recorded: window.__studio.state.surfaceErrors?.context ?? null,
          hidden: body.hidden,
          text: body.textContent.replace(/\s+/g, ' ').trim(),
        };
        return { failed, recovered };
      });

      assert.equal(result.failed.recorded, 'context-boom', 'the failure is recorded, not swallowed');
      assert.equal(result.failed.cleared, true, 'and the failed surface keeps no stale content');
      assert.equal(result.failed.evidencePainted, true, 'the evidence stage survives');
      assert.equal(result.failed.devices, 1, 'the stage is still mounted');
      assert.equal(result.recovered.recorded, null, 'the region recovers once it renders again');
      assert.equal(result.recovered.hidden, false, 'and is visible again');
      assert.match(result.recovered.text, /workshop\.css/, 'with its content back');

      // The banner is an optional surface too.
      const banner = await page.evaluate(() => {
        const host = document.querySelector('#beat-banner');
        const original = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
        Object.defineProperty(host, 'innerHTML', {
          configurable: true,
          get() { return ''; },
          set() { throw new Error('banner-boom'); },
        });
        window.__studio.renderAll();
        const failed = {
          recorded: window.__studio.state.surfaceErrors?.banner ?? null,
          hidden: host.hidden,
          evidencePainted: document.querySelector('.device .page-layer img').getBoundingClientRect().width > 100,
        };
        delete host.innerHTML;
        if (original) Object.defineProperty(host, 'innerHTML', original);
        window.__studio.renderAll();
        return { failed, bannerBack: !document.querySelector('#beat-banner').hidden };
      });
      assert.equal(banner.failed.recorded, 'banner-boom', 'a banner failure is recorded');
      assert.equal(banner.failed.evidencePainted, true, 'and cannot remove the evidence');
      assert.equal(banner.bannerBack, true, 'the banner recovers on the next render');
    } finally {
      await browser.close();
    }
  });
});
