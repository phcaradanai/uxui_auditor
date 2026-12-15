/**
 * HF02 / Task F — runtime verification matrix.
 *
 * Exercises the delivered Studio the way a person would, and records a measured verdict for each
 * interaction the milestone promises. Writes evidence/phase4.1.3-hf02/runtime-matrix.json and
 * exits non-zero if any check fails.
 *
 * Requires a running Studio: `npm run studio -- --no-open --port 4400`
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.3-hf02';
const VIEWPORT = { width: 1600, height: 1000 };
await mkdir(OUT, { recursive: true });

const checks = [];
const runtime = { base: BASE, viewport: VIEWPORT, checks, console: [], pageErrors: [], failedRequests: [] };

function record(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}\n`);
}

const seed = (page) => page.evaluate(() => {
  const studio = window.__studio;
  const state = studio.state;
  // Evidence-first: the playhead must have reached the finding's recorded event before a journey
  // about it can start.
  studio.seek(state.events.length - 1);
  const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
  if (!finding) return null;
  studio.activateFinding(finding, finding.viewportId);
  state.activeViewportId = finding.viewportId;
  state.selectedKey = finding.selector;
  state.selectedProperty = finding.property;
  state.focusKey = finding.selector;
  state.stepFocus = false;
  studio.renderAll();
  studio.startJourney();
  studio.pause();
  return { id: finding.id, viewportId: finding.viewportId };
});

/** A stable fingerprint of what is on screen at the current beat. */
const signature = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null;
    return [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)].join(',');
  };
  const state = window.__studio.state;
  const camera = window.__studio.cameras.get(state.activeViewportId);
  return {
    beatIndex: state.beat,
    kind: state.beats?.[state.beat]?.kind ?? null,
    surface: document.querySelector('#drawer-surface')?.textContent ?? null,
    lens: rect('#inspection-lens'),
    lensState: document.querySelector('#inspection-lens')?.dataset.state ?? null,
    context: rect('#context'),
    overlays: [
      document.querySelectorAll('.annotations .anno-box').length,
      document.querySelectorAll('.annotations .anno-arc').length,
      document.querySelectorAll('.annotations .anno-label').length,
    ].join('/'),
    scale: Number(camera.scale.toFixed(3)),
    target: rect('.device[data-active="true"] .page-layer img'),
    text: (document.querySelector('#context')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
  };
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT });
page.on('console', (message) => { if (message.type() === 'error') runtime.console.push(message.text()); });
page.on('pageerror', (error) => runtime.pageErrors.push(error.message));
page.on('requestfailed', (request) => runtime.failedRequests.push(`${request.url()} :: ${request.failure()?.errorText}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
runtime.finding = await seed(page);

// ---------------------------------------------------------------- repeated guided journeys
{
  const runThrough = async () => {
    const seen = [];
    for (let index = 0; index < 7; index++) {
      await page.evaluate((target) => window.__studio.goToBeat(target), index);
      await page.waitForTimeout(900);
      seen.push(await signature(page));
    }
    return seen;
  };
  const first = await runThrough();
  const second = await runThrough();
  const third = await runThrough();
  const identical = JSON.stringify(first) === JSON.stringify(second)
    && JSON.stringify(second) === JSON.stringify(third);
  record('three consecutive journeys present identical beats', identical, {
    beats: first.map(entry => entry.kind),
    firstMismatch: identical ? null : first.findIndex((entry, index) => JSON.stringify(entry) !== JSON.stringify(second[index])),
  });
  runtime.journeyRuns = { first, second, third };
}

// ---------------------------------------------------------------- pause, resume, seek
{
  await page.evaluate(() => window.__studio.goToBeat(0));
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector('#btn-play').click());
  await page.waitForTimeout(2600);
  await page.evaluate(() => window.__studio.pause());
  const paused = await page.evaluate(() => window.__studio.state.beat);
  await page.waitForTimeout(1600);
  const stillPaused = await page.evaluate(() => window.__studio.state.beat);
  record('pause stops the choreography', paused === stillPaused, { paused, stillPaused });

  await page.evaluate(() => window.__studio.seek(6));
  await page.waitForTimeout(900);
  const afterSeek = await page.evaluate(() => ({
    beat: window.__studio.state.beat,
    overlay: window.__studio.state.showOverlay,
    context: document.querySelector('#context')?.hidden ?? null,
    surface: document.querySelector('#drawer-surface')?.textContent ?? null,
  }));
  record('seek cancels the journey and restores the manual panel',
    afterSeek.beat === -1 && afterSeek.overlay === true && afterSeek.context === true,
    afterSeek);

  await page.evaluate(() => {
    const state = window.__studio.state;
    window.__studio.seek(state.events.length - 1);
    window.__studio.startJourney();
    window.__studio.pause();
    window.__studio.goToBeat(3);
  });
  await page.waitForTimeout(900);
  const resumed = await page.evaluate(() => window.__studio.state.beats?.[window.__studio.state.beat]?.kind ?? null);
  record('the journey resumes at a requested beat', resumed === 'compare', { resumed });
}

// ---------------------------------------------------------------- camera interruption
{
  const before = await page.evaluate(() => window.__studio.cameras.get(window.__studio.state.activeViewportId).scale);
  await page.locator('#btn-zoom-in').click();
  await page.waitForTimeout(150);
  await page.locator('#btn-zoom-out').click();
  await page.waitForTimeout(1100);
  const after = await page.evaluate(() => {
    const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
    return { moving: camera.isMoving(), scale: camera.scale, z: camera.z, tz: camera.tz };
  });
  record('a camera interruption settles exactly where it was asked to',
    after.moving === false && Math.abs(after.z - after.tz) < 0.001 && after.scale !== before,
    { before, ...after });
}

// ---------------------------------------------------------------- viewport switching
{
  const viewports = await page.evaluate(() => window.__studio.state.model.order.slice());
  const seen = [];
  for (const id of [...viewports, runtime.finding.viewportId]) {
    await page.evaluate((target) => {
      const state = window.__studio.state;
      state.activeViewportId = target;
      window.__studio.renderAll();
      window.__studio.layoutDevices();
    }, id);
    await page.waitForTimeout(700);
    seen.push({
      id,
      beat: await page.evaluate(() => window.__studio.state.beat),
      kind: await page.evaluate(() => window.__studio.contextBeat()?.kind ?? null),
      drawer: await page.evaluate(() => document.body.dataset.drawer),
      surface: await page.evaluate(() => document.querySelector('#drawer-surface')?.textContent ?? null),
      surfaces: await page.evaluate(() => ({
        context: !document.querySelector('#context')?.hidden,
        inspector: !document.querySelector('#inspector')?.hidden,
        lens: Boolean(document.querySelector('#inspection-lens')
          && !document.querySelector('#inspection-lens').hidden),
        lensState: document.querySelector('#inspection-lens')?.dataset.state ?? null,
      })),
      diagnostics: await page.evaluate(() => {
        const state = window.__studio.state;
        const finding = window.__studio.currentFinding();
        const viewport = state.model.viewports.get(state.activeViewportId);
        return {
          findingId: finding?.id ?? null,
          boundId: state.activeFinding?.id ?? null,
          boundViewport: state.activeFinding?.viewportId ?? null,
          playhead: Math.round(state.index),
          eventIndex: finding?.eventIndex ?? null,
          beats: state.beats?.length ?? null,
          selectedKey: state.selectedKey,
          property: finding?.property ?? state.selectedProperty,
          hasElement: Boolean(viewport?.elements.get(state.selectedKey)?.rect),
          surfaceErrors: state.surfaceErrors,
          lensParent: document.querySelector('#inspection-lens')?.parentElement?.id ?? null,
        };
      }),
    });
  }
  const oneAtATime = seen.every(entry => (entry.surfaces.context !== entry.surfaces.inspector));
  record('switching the inspected viewport keeps exactly one panel surface', oneAtATime,
    seen.map(entry => `${entry.id}:${entry.surfaces.context ? 'context' : 'manual'}`));
  record('returning to the journey viewport restores its lens',
    seen[seen.length - 1].surfaces.lens === true && seen[seen.length - 1].surfaces.lensState === 'compare',
    seen[seen.length - 1]);
}

// ---------------------------------------------------------------- panels toggled mid-beat
{
  const measureWith = async (railOpen, drawerOpen) => {
    await page.evaluate(({ rail, drawer }) => {
      const wants = { rail: rail ? 'open' : 'closed', drawer: drawer ? 'open' : 'closed' };
      if (document.body.dataset.rail !== wants.rail) document.querySelector('#btn-rail').click();
      if (document.body.dataset.drawer !== wants.drawer) document.querySelector('#btn-drawer').click();
    }, { rail: railOpen, drawer: drawerOpen });
    await page.waitForTimeout(1300);
    return page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (!element || element.hidden) return null;
        const box = element.getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
      };
      const overlaps = (a, b) => Boolean(a && b
        && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
      const state = window.__studio.state;
      const camera = window.__studio.cameras.get(state.activeViewportId);
      const viewport = state.model.viewports.get(state.activeViewportId);
      const element = viewport?.elements.get(state.selectedKey);
      const windowRect = document.querySelector('.device .device__window').getBoundingClientRect();
      const projected = camera.projectRect(element.rect);
      const target = {
        left: windowRect.left + projected.left, top: windowRect.top + projected.top,
        right: windowRect.left + projected.left + projected.width,
        bottom: windowRect.top + projected.top + projected.height,
      };
      const safe = camera.safeBox;
      const lensRect = rect('#inspection-lens');
      return {
        lensOverTarget: overlaps(rect('#inspection-lens'), target),
        lensPresent: lensRect !== null,
        targetVisible: target.left >= windowRect.left - 1 && target.right <= windowRect.right + 1,
        bounds: {
          window: [Math.round(windowRect.left), Math.round(windowRect.right)],
          target: [Math.round(target.left), Math.round(target.right)],
          scale: Number(camera.scale.toFixed(3)),
        },
        bannerVisible: rect('#beat-banner') !== null,
        railOverBanner: overlaps(rect('#left-rail'), rect('#beat-banner')),
        drawerOverBanner: overlaps(rect('#diagnosis'), rect('#beat-banner')),
        surface: document.querySelector('#drawer-surface')?.textContent ?? null,
        safeWidth: Math.round(safe.width),
      };
    });
  };
  await page.evaluate(() => window.__studio.goToBeat(3));
  await page.waitForTimeout(600);
  const both = await measureWith(true, true);
  const railOnly = await measureWith(true, false);
  const neither = await measureWith(false, false);
  record('the Lens never covers the target with any panel combination',
    [both, railOnly, neither].every(entry => entry.lensOverTarget === false),
    { both, railOnly, neither });
  record('the banner and the target stay visible with any panel combination',
    [both, railOnly, neither].every(entry => entry.bannerVisible && entry.targetVisible
      && entry.railOverBanner === false && entry.drawerOverBanner === false
      && entry.surface === 'Comparison'),
    [both.railOverBanner, both.drawerOverBanner, railOnly.railOverBanner, neither.drawerOverBanner]);
  record('the reserved band grows and shrinks with the panels',
    both.safeWidth < railOnly.safeWidth && railOnly.safeWidth < neither.safeWidth,
    { both: both.safeWidth, railOnly: railOnly.safeWidth, neither: neither.safeWidth });
  await page.evaluate(() => {
    if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
    if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
  });
  await page.waitForTimeout(600);
}

// ---------------------------------------------------------------- reduced motion
{
  const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion: 'reduce' });
  const reduced = await context.newPage();
  reduced.on('pageerror', (error) => runtime.pageErrors.push(`reduced: ${error.message}`));
  await reduced.goto(BASE, { waitUntil: 'networkidle' });
  await reduced.waitForTimeout(1700);
  await seed(reduced);
  await reduced.evaluate(() => window.__studio.goToBeat(3));
  await reduced.waitForTimeout(700);
  const state = await reduced.evaluate(() => {
    const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
    return {
      reduced: window.__studio.state.reducedMotion,
      moving: camera.isMoving(),
      settled: Math.abs(camera.z - camera.tz) < 0.001,
      lens: document.querySelector('#inspection-lens')?.dataset.state ?? null,
      surface: document.querySelector('#drawer-surface')?.textContent ?? null,
    };
  });
  record('reduced motion resolves the camera instantly and keeps the surface',
    state.reduced === true && state.moving === false && state.settled === true
      && state.lens === 'compare' && state.surface === 'Comparison', state);
  await context.close();
}

// ---------------------------------------------------------------- an older recording replays
{
  const runs = await (await fetch(`${BASE}/api/runs`)).json();
  const workshopRuns = (runs.runs ?? []).filter(run => (run.summary?.components ?? 0) > 0);
  const current = await page.evaluate(() => window.__studio.state.runId);
  const candidates = workshopRuns.filter(run => run.runId !== current && run.state !== 'failed');
  let replayed = null;
  let chosen = null;
  // Any *other* recorded workshop run is a valid offline replay subject; pick the first whose
  // report actually contains the golden finding.
  for (const candidate of candidates.slice(0, 6)) {
    await page.locator(`.run-item[data-run-id="${candidate.runId}"]`).click();
    await page.waitForTimeout(2400);
    const attempt = await page.evaluate(() => {
      const studio = window.__studio;
      const state = studio.state;
      const finding = state.report?.findings?.find(entry => entry.selector === '#card-basic');
      if (!finding) return { found: false };
      studio.activateFinding(finding, finding.viewportId);
      state.activeViewportId = finding.viewportId;
      state.selectedKey = finding.selector;
      state.selectedProperty = finding.property;
      state.focusKey = finding.selector;
      studio.renderAll();
      studio.seek(state.events.length - 1);
      const started = studio.startJourney();
      studio.pause();
      studio.goToBeat(3);
      return {
        found: true,
        started,
        beats: state.beats?.length ?? 0,
        beat: state.beats?.[state.beat]?.kind ?? null,
        lens: document.querySelector('#inspection-lens')?.dataset.state ?? null,
        mode: document.querySelector('#mode-badge').textContent,
      };
    });
    if (attempt.found) { replayed = attempt; chosen = candidate.runId; break; }
  }
  record('an existing recording replays and choreographs offline',
    Boolean(replayed) && replayed.started && replayed.beats === 7 && replayed.beat === 'compare'
      && replayed.lens === 'compare',
    { candidates: candidates.length, chosen, ...(replayed ?? {}) });
}

// ---------------------------------------------------------------- nothing leaked
record('no page errors during the whole matrix', runtime.pageErrors.length === 0, runtime.pageErrors);
record('no failed requests during the whole matrix', runtime.failedRequests.length === 0, runtime.failedRequests);
record('no console errors during the whole matrix', runtime.console.length === 0, runtime.console);

runtime.ok = checks.every(check => check.ok);
await writeFile(join(OUT, 'runtime-matrix.json'), `${JSON.stringify(runtime, null, 2)}\n`);
console.log(JSON.stringify({ ok: runtime.ok, passed: checks.filter(c => c.ok).length, total: checks.length }, null, 1));
await browser.close();
process.exit(runtime.ok ? 0 : 1);
