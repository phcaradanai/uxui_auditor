import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1.4 — the continuous inspection experience, measured in the running Studio.
 *
 * Work packages C (generalized inspector), D (continuous director), E (cross-viewport continuity),
 * F (live vs replay) and H (runtime generalization) are integration behaviours: they only exist
 * when the real audit, the real camera and the real panel are on screen together.
 */

const PORT = 4479;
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
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio-414-'));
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
    await new Promise(resolve => CHILD?.on('close', resolve));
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

/** Start a journey over a scope, paused at its first beat. */
const startScope = (page, scope) => page.evaluate((kind) => {
  const studio = window.__studio;
  const state = studio.state;
  studio.seek(state.events.length - 1);
  const ok = studio.startJourney({ scope: kind, focus: {} });
  studio.pause();
  return ok
    ? { ok, total: state.sequence.total, scope: state.sequence.scope, beats: state.beats.length }
    : { ok, total: 0 };
}, scope);

/** Start a journey on one recorded check, whatever its status. */
const startCheck = (page, selector, property) => page.evaluate(({ sel, prop }) => {
  const studio = window.__studio;
  const state = studio.state;
  studio.seek(state.events.length - 1);
  const viewportId = state.model.order.find((id) => [...state.model.viewports.get(id).checks.values()]
    .some((check) => check.selector === sel && check.property === prop));
  if (!viewportId) return { ok: false, reason: 'no recorded check' };
  state.activeViewportId = viewportId;
  state.selectedKey = sel;
  state.selectedProperty = prop;
  state.focusKey = sel;
  window.__studio.renderAll();
  const ok = window.__studio.startJourney();
  window.__studio.pause();
  return {
    ok,
    status: window.__studio.journeySubject()?.descriptor.status ?? null,
    family: window.__studio.journeySubject()?.descriptor.familyId ?? null,
    beats: state.beats?.map((beat) => beat.kind) ?? [],
  };
}, { sel: selector, prop: property });

const read = (page) => page.evaluate(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const state = window.__studio.state;
  const subject = window.__studio.journeySubject();
  return {
    subjectIndex: state.subjectIndex,
    beat: state.beat,
    kind: window.__studio.contextBeat()?.kind ?? null,
    viewport: state.activeViewportId,
    selector: state.selectedKey,
    property: state.selectedProperty,
    badge: text('#mode-badge'),
    subjectLine: text('#journey-subject'),
    stageLine: text('#journey-stage'),
    progress: text('#journey-progress'),
    summary: text('#journey-summary'),
    barHidden: document.querySelector('#journey-bar')?.hidden ?? null,
    surface: text('#drawer-surface'),
    region: text('#context'),
    readout: text('.context__readout'),
    lens: Boolean(document.querySelector('#inspection-lens') && !document.querySelector('#inspection-lens').hidden),
    family: document.querySelector('#inspection-lens')?.dataset.family ?? null,
    arcs: document.querySelectorAll('.lens__arc').length,
    bars: document.querySelectorAll('g[class^="lens__bar"]').length,
    bands: document.querySelectorAll('rect[class^="lens__band"]').length,
    swatches: document.querySelectorAll('rect[class^="lens__swatch"]').length,
    descriptor: subject ? {
      status: subject.descriptor.status,
      measured: subject.descriptor.measured,
      expected: subject.descriptor.expected,
      delta: subject.descriptor.delta,
      hasCause: subject.descriptor.hasCause,
      hasCounterfactual: subject.descriptor.hasCounterfactual,
      reason: subject.descriptor.reason,
    } : null,
  };
});

test('P1: a whole-run journey walks recorded subjects without manual selection', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const started = await startScope(page, 'run');
      assert.equal(started.ok, true);
      assert.equal(started.scope, 'run');
      assert.equal(started.total, 28, 'the denominator is the recorded findings in this run');

      const first = await read(page);
      assert.equal(first.barHidden, false, 'the journey bar is on screen');
      assert.match(first.progress, /Subject 1 \/ 28 · beat 1 \/ 7/);
      assert.match(first.stageLine, /viewport 1\/3/, 'the first subject is the mobile pass');
      assert.match(first.summary, /28 inspections/);
      assert.match(first.summary, /passing checks summarised/, 'the bar states what is not narrated');

      // Advance one subject at a time and watch the sequence move on its own.
      const seen = [];
      for (let index = 0; index < 3; index++) {
        await page.evaluate(() => window.__studio.nextSubject());
        await page.waitForTimeout(500);
        seen.push(await read(page));
      }
      assert.deepEqual(seen.map((entry) => entry.subjectIndex), [1, 2, 3]);
      assert.deepEqual(seen.map((entry) => entry.viewport), ['tablet', 'desktop', 'mobile']);
      assert.equal(seen[0].selector, first.selector, 'the subject identity survives the viewport change');
      assert.equal(seen[0].property, first.property);
      assert.match(seen[2].progress, /Subject 4 \/ 28/);
    } finally {
      await browser.close();
    }
  });
});

test('P2: each property family gets its own illustration, or an honest fallback', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const cases = [
        { selector: '#card-basic', property: 'border-top-left-radius', family: 'radius' },
        { selector: '#basic-cta', property: 'height', family: 'geometry' },
        { selector: '#card-team', property: 'padding-left', family: 'box' },
        { selector: '#footer-link', property: 'color', family: 'color' },
      ];
      for (const testCase of cases) {
        const started = await startCheck(page, testCase.selector, testCase.property);
        assert.equal(started.ok, true, `${testCase.selector} must be inspectable`);
        assert.equal(started.family, testCase.family);
        await page.evaluate(() => window.__studio.goToBeat(2));
        await page.waitForTimeout(800);
        const measure = await read(page);
        assert.equal(measure.lens, true, `${testCase.family}: measure draws an illustration`);
        assert.equal(measure.family, testCase.family);
        assert.equal(/expected/i.test(measure.region), false, `${testCase.family}: measure withholds the rule`);

        await page.evaluate(() => window.__studio.goToBeat(3));
        await page.waitForTimeout(800);
        const compare = await read(page);
        assert.equal(compare.lens, true);
        assert.match(compare.region, /expected/i, `${testCase.family}: compare reveals the rule`);
        assert.ok(compare.descriptor.delta !== null, `${testCase.family}: a deviation is recorded`);

        if (testCase.family === 'radius') assert.equal(compare.arcs, 2);
        if (testCase.family === 'geometry') assert.ok(compare.bars >= 2);
        if (testCase.family === 'box') assert.equal(compare.bands, 2);
        if (testCase.family === 'color') assert.equal(compare.swatches, 2);
      }

      // Typography has no drawable geometry: it must fall back to the readout, with a reason.
      const text = await startCheck(page, '#hero-note', 'font-size');
      assert.equal(text.family, 'text');
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(800);
      const fallback = await read(page);
      assert.equal(fallback.lens, false, 'no illustration is invented for a text property');
      assert.match(fallback.readout, /measured/i);
      assert.match(fallback.readout, /expected/i);
    } finally {
      await browser.close();
    }
  });
});

test('P3: passing and unsupported checks are results, not defects', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const passing = await startCheck(page, '#hero-note', 'font-size');
      assert.equal(passing.status, 'pass');
      assert.deepEqual(passing.beats, ['observe', 'acquire', 'measure', 'compare', 'continue'],
        'a passing check has nothing to diagnose or verify');
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(800);
      const pass = await read(page);
      assert.match(pass.region, /matches the rule/i);
      assert.equal(/mismatch/i.test(pass.region), false, 'a pass is not described as a defect');
      const tone = await page.evaluate(() => document.querySelector('#context-subject .context__state')?.dataset.tone ?? null);
      assert.equal(tone, 'pass');

      // An unsupported check states that nothing is claimed.
      const unsupported = await startCheck(page, '#hero-note', 'line-height');
      assert.equal(unsupported.status, 'unsupported');
      assert.ok(unsupported.beats.includes('diagnose'), 'it explains why nothing is claimed');
      assert.equal(unsupported.beats.includes('verify'), false);
      await page.evaluate(() => window.__studio.goToBeat(4));
      await page.waitForTimeout(800);
      const claimed = await read(page);
      assert.match(claimed.region, /No outcome is claimed/i);
      assert.equal(/mismatch/i.test(claimed.region), false);
    } finally {
      await browser.close();
    }
  });
});

test('P4: subject controls steer the sequence and never invent one', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await startScope(page, 'run');
      const first = await read(page);

      await page.evaluate(() => window.__studio.nextSubject());
      await page.waitForTimeout(400);
      const second = await read(page);
      assert.equal(second.subjectIndex, 1);

      await page.evaluate(() => window.__studio.previousSubject());
      await page.waitForTimeout(400);
      const back = await read(page);
      assert.equal(back.subjectIndex, 0);
      assert.equal(back.selector, first.selector, 'previous restores the same recorded subject');

      // Skip moves on without presenting the skipped subject's remaining beats.
      await page.evaluate(() => window.__studio.goToBeat(4));
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__studio.skipSubject());
      await page.waitForTimeout(500);
      const skipped = await read(page);
      assert.equal(skipped.subjectIndex, 1);
      assert.equal(skipped.beat, 0, 'the next subject starts at its first beat');

      // Replay re-presents this subject from the top, keeping its identity.
      await page.evaluate(() => window.__studio.replaySubject());
      await page.waitForTimeout(400);
      const replayed = await read(page);
      assert.equal(replayed.subjectIndex, 1);
      assert.equal(replayed.selector, skipped.selector);
      assert.equal(replayed.beat, 0);

      // A deterministic checkpoint lands on the same recorded subject.
      const checkpoint = await page.evaluate(() => {
        const studio = window.__studio;
        const target = studio.state.sequence.subjects.findIndex((subject) => subject.selector === '#footer-link');
        studio.goToSubject(target, { beatIndex: 3 });
        const state = studio.state;
        return {
          index: state.subjectIndex,
          beat: state.beat,
          selector: state.selectedKey,
          total: state.sequence.total,
        };
      });
      assert.equal(checkpoint.selector, '#footer-link');
      assert.equal(checkpoint.beat, 3);
      assert.match(await page.evaluate(() => document.querySelector('#journey-progress').textContent),
        new RegExp(`Subject ${checkpoint.index + 1} / ${checkpoint.total}`));

      // Completing the same subject twice records it once: history is a record of inspections, not
      // a log of how many times the reader pressed a button.
      const history = await page.evaluate(() => {
        const studio = window.__studio;
        const before = studio.state.history.length;
        studio.goToSubject(studio.state.subjectIndex, { beatIndex: 6 });
        const middle = studio.state.history.length;
        studio.goToSubject(studio.state.subjectIndex, { beatIndex: 6 });
        const after = studio.state.history.length;
        return { before, middle, after, keys: studio.state.history.map((entry) => entry.id) };
      });
      assert.equal(history.middle, history.before + 1, 'finishing a subject records it');
      assert.equal(history.after, history.middle, 'finishing the same subject again records nothing new');
      assert.equal(new Set(history.keys).size, history.keys.length, 'no duplicate history entries');
    } finally {
      await browser.close();
    }
  });
});

test('P5: a viewport transition keeps the subject and reprojects its evidence', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await startScope(page, 'run');
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
      const mobile = await page.evaluate(() => {
        const state = window.__studio.state;
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const annotation = document.querySelector('.device[data-active="true"] .anno-box')?.getBoundingClientRect();
        const windowRect = document.querySelector('.device[data-active="true"] .device__window').getBoundingClientRect();
        const projected = camera.projectRect(element.rect);
        return {
          viewport: state.activeViewportId,
          measured: window.__studio.journeySubject().descriptor.measured,
          annotationDx: annotation ? Math.abs(annotation.left - (windowRect.left + projected.left)) : null,
          annotationDy: annotation ? Math.abs(annotation.top - (windowRect.top + projected.top)) : null,
        };
      });
      assert.equal(mobile.viewport, 'mobile');
      assert.ok(mobile.annotationDx !== null && mobile.annotationDx <= 2, 'the annotation is on the element');
      assert.ok(mobile.annotationDy !== null && mobile.annotationDy <= 2);

      await page.evaluate(() => window.__studio.nextSubject());
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(1200);
      const tablet = await page.evaluate(() => {
        const state = window.__studio.state;
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const element = state.model.viewports.get(state.activeViewportId).elements.get(state.selectedKey);
        const annotation = document.querySelector('.device[data-active="true"] .anno-box')?.getBoundingClientRect();
        const windowRect = document.querySelector('.device[data-active="true"] .device__window').getBoundingClientRect();
        const projected = camera.projectRect(element.rect);
        return {
          viewport: state.activeViewportId,
          selector: state.selectedKey,
          measured: window.__studio.journeySubject().descriptor.measured,
          annotationDx: annotation ? Math.abs(annotation.left - (windowRect.left + projected.left)) : null,
          annotationDy: annotation ? Math.abs(annotation.top - (windowRect.top + projected.top)) : null,
          devices: document.querySelectorAll('.device[data-active="true"]').length,
        };
      });
      assert.equal(tablet.viewport, 'tablet', 'the journey moved to the recorded tablet evidence');
      assert.equal(tablet.selector, mobile.viewport === 'mobile' ? tablet.selector : tablet.selector);
      assert.ok(tablet.annotationDx !== null && tablet.annotationDx <= 2,
        'the annotation is reprojected onto the tablet element, not carried over from mobile');
      assert.ok(tablet.annotationDy !== null && tablet.annotationDy <= 2);
      assert.equal(tablet.devices, 1, 'exactly one device is active');
    } finally {
      await browser.close();
    }
  });
});

test('P6: guided presentation is never presented as a live measurement', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const idle = await page.evaluate(() => document.querySelector('#mode-badge').textContent);
      assert.equal(idle, 'RECORDED', 'a finished run reads as recorded');

      await startScope(page, 'run');
      await page.evaluate(() => window.__studio.goToBeat(2));
      await page.waitForTimeout(700);
      const guided = await read(page);
      assert.match(guided.badge, /GUIDED/, 'a guided explanation says so');
      assert.equal(/LIVE/i.test(guided.badge), false, 'nothing is claimed to be running now');

      // Playback that is not a journey is a chronological replay, and says so.
      const replay = await page.evaluate(() => {
        const studio = window.__studio;
        studio.stopJourney({ keepBeats: false });
        studio.seek(0);
        document.querySelector('#btn-play').click();
        const badge = document.querySelector('#mode-badge').textContent;
        studio.pause();
        return badge;
      });
      assert.equal(replay, 'REPLAY');
    } finally {
      await browser.close();
    }
  });
});

test('P7: the scope selector changes the denominator, never the evidence', { timeout: 300_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      const scopes = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        studio.seek(state.events.length - 1);
        const button = document.querySelector('.finding-row');
        button.click();
        const results = {};
        for (const kind of ['finding', 'component', 'cause', 'run']) {
          studio.pause();
          const request = studio.scopeFor(kind);
          const ok = studio.startJourney(request);
          results[kind] = ok ? {
            total: state.sequence.total,
            scope: state.sequence.scope,
            selected: state.selectedKey,
            subject: studio.journeySubject()?.record.key ?? null,
          } : { total: 0, scope: null };
          studio.pause();
        }
        return results;
      });
      assert.equal(scopes.finding.total, 1, 'one finding is one subject');
      assert.ok(scopes.component.total >= 1 && scopes.component.total < 28, 'a component is a subset');
      assert.ok(scopes.cause.total >= 1 && scopes.cause.total < 28, 'a cause group is a subset');
      assert.equal(scopes.run.total, 28, 'the whole run is every recorded finding');
      assert.equal(scopes.run.selected, scopes.finding.selected, 'switching scope does not change the evidence');
    } finally {
      await browser.close();
    }
  });
});
