import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1.2 — the golden journey.
 *
 * The beats are a derived presentation layer: they may only reference recorded evidence, they
 * must reconstruct deterministically, they must stop when interrupted, and the annotations
 * they reveal must sit on the geometry the engine measured.
 */

const PORT = 4472;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
let CHILD = null;
let RUNS_DIR = null;

async function waitForHealth() {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('studio did not become healthy');
}

async function withStudio(callback) {
  RUNS_DIR = await mkdtemp(join(tmpdir(), 'studio412-'));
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

async function selectGolden(page) {
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    state.stepFocus = false;
    window.__studio.renderAll();
  });
  await page.waitForTimeout(400);
}

const snapshot = (page) => page.evaluate(() => {
  const state = window.__studio.state;
  return {
    beat: state.beat,
    kind: state.beats?.[state.beat]?.kind ?? null,
    beats: state.beats?.map(entry => entry.kind) ?? null,
    mode: state.presentation,
    overlay: state.showOverlay,
    inspectorBeat: document.querySelector('#inspector')?.dataset.beat ?? null,
    playing: state.playing,
  };
});

test('4.1.2: the journey is built from recorded evidence', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      const built = await page.evaluate(async () => {
        const state = window.__studio.state;
        const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
        window.__studio.startJourney();
        const beats = state.beats;
        return {
          kinds: beats.map(beat => beat.kind),
          titles: beats.map(beat => beat.title),
          details: beats.map(beat => beat.detail ?? ''),
          descriptor: (() => {
            const subject = window.__studio.journeySubject();
            return subject ? {
              property: subject.descriptor.property,
              measured: subject.descriptor.measured,
              expected: subject.descriptor.expected,
              delta: subject.descriptor.delta,
              hasCounterfactual: subject.descriptor.hasCounterfactual,
            } : null;
          })(),
          finding: {
            property: finding.property,
            measured: finding.actual.value,
            expected: finding.expected.value,
          },
        };
      });
      assert.deepEqual(built.kinds, ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'verify', 'continue']);
      // The journey is built from the recorded check: the numbers come from the record and live
      // on the subject, never on a beat — that is what keeps disclosure ordered.
      assert.equal(built.descriptor.property, built.finding.property);
      assert.equal(built.descriptor.measured, built.finding.measured);
      assert.equal(built.descriptor.expected, built.finding.expected);
      assert.equal(built.descriptor.delta, built.finding.measured - built.finding.expected);
      assert.equal(built.descriptor.hasCounterfactual, true);
      assert.ok(built.titles.join(' ').includes(built.finding.property));
      for (const text of [...built.titles, ...built.details]) {
        assert.equal(/\b\d+(\.\d+)?\s*px\b/.test(text), false,
          `no beat may carry a measurement: ${text}`);
      }
      await page.evaluate(() => window.__studio.pause());
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: each beat sets the presentation it promises', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => window.__studio.startJourney());
      const seen = [];
      for (let tick = 0; tick < 40; tick++) {
        await page.waitForTimeout(250);
        const current = await snapshot(page);
        if (current.beat >= 0 && !seen.some(entry => entry.beat === current.beat)) {
          seen.push(current);
        }
        if (current.beat >= 6) break;
      }
      const byKind = Object.fromEntries(seen.map(entry => [entry.kind, entry]));
      assert.equal(byKind.observe.mode, 'viewport', 'beat 1 shows the recorded viewport');
      assert.equal(byKind.observe.overlay, false, 'beat 1 does not show measurements');
      assert.equal(byKind.acquire.mode, 'focus', 'beat 2 moves to the target');
      assert.equal(byKind.acquire.overlay, false, 'beat 2 arrives before measuring');
      assert.equal(byKind.measure.overlay, true, 'beat 3 reveals the measurement');
      assert.equal(byKind.measure.mode, 'focus');
      assert.equal(byKind.compare.inspectorBeat, 'compare');
      assert.equal(byKind.diagnose.inspectorBeat, 'diagnose');
      assert.equal(byKind.verify.inspectorBeat, 'verify');
      await page.evaluate(() => window.__studio.pause());
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: pause, seek and target changes stop the choreography', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => window.__studio.startJourney());
      await page.waitForTimeout(2600);

      // Pause mid-journey: the beat must stop advancing and the timer must be cleared.
      await page.evaluate(() => window.__studio.pause());
      const paused = await snapshot(page);
      await page.waitForTimeout(1800);
      const stillPaused = await snapshot(page);
      assert.equal(paused.playing, false);
      assert.equal(stillPaused.beat, paused.beat, 'no stale beat applies after a pause');
      assert.equal(stillPaused.playing, false);

      // A seek invalidates any pending beat.
      await page.evaluate(() => window.__studio.startJourney());
      await page.waitForTimeout(900);
      const beforeSeek = await snapshot(page);
      await page.evaluate(() => window.__studio.seek(5));
      await page.waitForTimeout(1600);
      const afterSeek = await snapshot(page);
      assert.equal(afterSeek.beat, -1, 'seeking cancels the journey');
      assert.equal(afterSeek.playing, false);
      assert.notEqual(beforeSeek.beat, -1);

      // Switching target cancels too, and keeps the overlay honest.
      await page.evaluate(() => window.__studio.startJourney());
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const state = window.__studio.state;
        const other = state.report.findings.find(entry => entry.selector === '#basic-cta');
        state.activeViewportId = other.viewportId;
        state.selectedKey = other.selector;
        state.selectedProperty = other.property;
        state.focusKey = other.selector;
        window.__studio.pause();
        window.__studio.renderAll();
      });
      await page.waitForTimeout(700);
      const switched = await snapshot(page);
      assert.equal(switched.playing, false);
      assert.equal(switched.beat, -1);
      assert.equal(switched.overlay, true, 'the overlay is restored after leaving the journey');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: beats reconstruct deterministically', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      const first = await page.evaluate(() => {
        window.__studio.startJourney();
        window.__studio.pause();
        window.__studio.goToBeat(3);
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { state: { mode: window.__studio.state.presentation, beat: window.__studio.state.beat },
          scale: camera.scale };
      });
      const second = await page.evaluate(() => {
        window.__studio.goToBeat(0);
        window.__studio.goToBeat(3);
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { state: { mode: window.__studio.state.presentation, beat: window.__studio.state.beat },
          scale: camera.scale };
      });
      assert.deepEqual(second.state, first.state, 'the same beat yields the same presentation state');
      assert.ok(Math.abs(second.scale - first.scale) < 0.02, 'and the same camera framing');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: the annotation sits on the measured corner, verified independently', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => window.__studio.setPresentation('focus'));
      await page.waitForTimeout(1600);

      const measured = await page.evaluate(async () => {
        const state = window.__studio.state;
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const events = (await (await fetch(`/api/runs/${runs[0].runId}/events`)).json()).events;
        const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
        const event = events.find(entry => entry.type === 'element.measured'
          && entry.viewportId === finding.viewportId
          && entry.payload.selector === finding.selector
          && entry.payload.property === finding.property);
        const camera = window.__studio.cameras.get(state.activeViewportId);
        const win = document.querySelector('.device .device__window').getBoundingClientRect();
        const arc = document.querySelector('.anno-arc').getBoundingClientRect();
        const label = document.querySelector('.anno-label').getBoundingClientRect();
        // Independent geometry: element document rect from the event, scaled by the camera.
        const rect = event.payload.documentRect ?? event.payload.elementRect;
        const expectedLeft = win.left + rect.x * camera.scale + camera.x;
        const expectedTop = win.top + rect.y * camera.scale + camera.y;
        return {
          arcDelta: { x: Math.abs(arc.left - expectedLeft), y: Math.abs(arc.top - expectedTop) },
          labelDistance: Math.hypot(
            (label.left + label.width / 2) - arc.left,
            (label.top + label.height / 2) - arc.top,
          ),
          leaders: document.querySelectorAll('.anno-leaders line').length,
          expectedArc: document.querySelectorAll('.anno-arc--expected').length,
        };
      });
      assert.ok(measured.arcDelta.x <= 1.5 && measured.arcDelta.y <= 1.5,
        `the corner arc must sit on the measured corner: ${JSON.stringify(measured.arcDelta)}`);
      assert.ok(measured.labelDistance <= 120,
        `the label must stay next to its geometry: ${Math.round(measured.labelDistance)}px`);
      assert.equal(measured.expectedArc, 1, 'the expected curve is shown as a separate illustration');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: chrome never overlaps the target or the header', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => window.__studio.setPresentation('focus'));
      await page.waitForTimeout(1500);

      const layout = await page.evaluate(() => {
        const rect = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
        };
        const drawerOpen = document.body.dataset.drawer !== 'closed';
        const head = rect('.stage-head');
        const rail = rect('#left-rail');
        const drawer = drawerOpen ? rect('#diagnosis') : null;
        const timeline = rect('.timeline');
        // There is no floating readout any more. What remains is the contextual inspector, which
        // only appears inside a guided beat; in manual inspection nothing may float over the
        // evidence at all, and if a surface does render it must stay off the target.
        const context = rect('#context');
        const lens = rect('#inspection-lens');
        const legacy = ['#stage-readout', '#journey-history'].filter((selector) => document.querySelector(selector));
        const win = rect('.device .device__window');
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        const element = window.__studio.state.model.viewports.get(window.__studio.state.activeViewportId)
          .elements.get(window.__studio.state.selectedKey);
        const projected = camera.projectRect(element.rect);
        const target = {
          left: win.left + projected.left, top: win.top + projected.top,
          right: win.left + projected.left + projected.width,
          bottom: win.top + projected.top + projected.height,
        };
        const overlaps = (a, b) => Boolean(a && b
          && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
        return {
          railOverHead: overlaps(rail, head),
          drawerOverHead: overlaps(drawer, head),
          contextOverTarget: overlaps(context, target),
          lensOverTarget: overlaps(lens, target),
          contextHidden: document.querySelector('#context')?.hidden ?? null,
          lensHidden: document.querySelector('#inspection-lens')?.hidden ?? null,
          legacy,
          drawerOverTarget: overlaps(drawer, target),
          timelineOverTarget: overlaps(timeline, target),
        };
      });
      assert.equal(layout.railOverHead, false, 'the rail starts below the header row');
      assert.equal(layout.drawerOverHead, false, 'the panel starts below the header row');
      assert.equal(layout.drawerOverTarget, false, 'the panel never covers the target');
      assert.deepEqual(layout.legacy, [], 'the retired floating surfaces are gone, not merely hidden');
      assert.equal(layout.contextHidden, true, 'manual inspection shows no contextual surface on the stage');
      assert.equal(layout.lensHidden, true, 'and no floating Lens');
      assert.equal(layout.contextOverTarget, false, 'nothing contextual covers the target');
      assert.equal(layout.lensOverTarget, false, 'nothing lens-shaped covers the target');
      assert.equal(layout.timelineOverTarget, false, 'the director never covers the target');
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: reduced motion keeps the journey, without animation', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    try {
      await runWorkshop(page);
      await selectGolden(page);
      await page.evaluate(() => window.__studio.startJourney());
      await page.waitForTimeout(300);
      const early = await page.evaluate(() => {
        const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
        return { moving: camera.isMoving(), beat: window.__studio.state.beat };
      });
      assert.equal(early.moving, false, 'camera moves resolve instantly under reduced motion');
      await page.waitForTimeout(2600);
      const later = await page.evaluate(() => window.__studio.state.beat);
      assert.ok(later > early.beat, 'the beats still advance');
      await page.evaluate(() => window.__studio.pause());
    } finally {
      await browser.close();
    }
  });
});

test('4.1.2: no evidence is shown before it was recorded', { timeout: 240_000 }, async () => {
  await withStudio(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    try {
      await runWorkshop(page);
      // Seek before the finding was recorded: there is nothing to choreograph.
      const early = await page.evaluate(async () => {
        const state = window.__studio.state;
        const runs = (await (await fetch('/api/runs')).json()).runs;
        const events = (await (await fetch(`/api/runs/${runs[0].runId}/events`)).json()).events;
        const findingEvent = events.findIndex(entry => entry.type === 'finding.recorded'
          && entry.payload.selector === '#card-basic');
        window.__studio.seek(Math.max(0, findingEvent - 40));
        return { findingEvent, index: state.index, beats: state.beats };
      });
      assert.ok(early.findingEvent > 0);
      assert.equal(early.beats, null, 'no beats exist before the finding is reached');
      assert.ok(early.index < early.findingEvent);

      // Task A (HF02): identity is explicit and availability is chronological. Selecting the
      // finding while the playhead sits before its recorded event must not choreograph it.
      const tooEarly = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
        studio.activateFinding(finding, finding.viewportId);
        state.activeViewportId = finding.viewportId;
        state.selectedKey = finding.selector;
        state.selectedProperty = finding.property;
        studio.renderAll();
        return {
          recorded: studio.currentFinding(),
          started: studio.startJourney(),
          beats: state.beats,
        };
      });
      assert.equal(tooEarly.recorded, null, 'a finding may not be claimed before its event');
      assert.equal(tooEarly.started, false, 'the journey must refuse to choreograph it');
      assert.equal(tooEarly.beats, null, 'and no beats are produced');

      // Once the playhead passes the recorded event, the journey is available.
      const later = await page.evaluate((index) => {
        const studio = window.__studio;
        studio.seek(Math.min(studio.state.events.length - 1, index + 4));
        const finding = studio.currentFinding();
        return { finding: Boolean(finding), started: studio.startJourney() };
      }, early.findingEvent);
      assert.equal(later.finding, true, 'the recorded finding resolves after its event');
      assert.equal(later.started, true, 'the journey is available from recorded evidence');
      await page.evaluate(() => window.__studio.pause());
    } finally {
      await browser.close();
    }
  });
});
