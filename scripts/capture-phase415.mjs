/**
 * Phase 4.1.5 acceptance evidence — captured from the real Studio at 1600x1000 with video.
 *
 * Writes into evidence/phase4.1.5/:
 *   beats/*.png                        one runtime capture per presented beat / view
 *   timeline.json                      every captured beat with its wall-clock second, the surface
 *                                      it showed and, at verify beats, the visual counterfactual record
 *   video/continuous-inspection.webm   one continuous recording of the whole session
 *   artifacts/{workshop,failed,growth}/  copies of the runs whose evidence the captures display
 *   capture-manifest.json              journeys, runs, counterfactual summary, console errors
 *
 * The timeline is the contract for scripts/phase415-evidence.py: each entry names the wall-clock
 * second at which a beat was on screen, so the validator can decode the recording at that second
 * and match the frame to the beat screenshot. There is no vision model in the loop.
 *
 * Needs port 4173 free (the fixture server is a global singleton). Do not run another Studio, audit
 * or capture at the same time.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile, rm, cp, readdir, rename, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PORT = Number(process.env.STUDIO_PORT ?? 4474);
const BASE = `http://127.0.0.1:${PORT}`;
const FIXTURE_ORIGIN = 'http://127.0.0.1:4173';
const OUT = 'evidence/phase4.1.5';
const VIEWPORT = { width: 1600, height: 1000 };
const RUNS_DIR = join(tmpdir(), `studio-415-capture-${Date.now()}`);
const VIDEO_DIR = join(tmpdir(), `studio-415-video-${Date.now()}`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Port 4173 must be free before the Studio starts its own fixture server.
try {
  await fetch(`${FIXTURE_ORIGIN}/input-height.html`, { signal: AbortSignal.timeout(800) });
  console.error('port 4173 is already in use — stop the other Studio/audit first');
  process.exit(2);
} catch { /* free, as expected */ }

await rm(join(OUT, 'beats'), { recursive: true, force: true });
await rm(join(OUT, 'video'), { recursive: true, force: true });
await rm(join(OUT, 'artifacts'), { recursive: true, force: true });
await mkdir(join(OUT, 'beats'), { recursive: true });
await mkdir(join(OUT, 'video'), { recursive: true });
await mkdir(join(OUT, 'artifacts'), { recursive: true });

const child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
  env: { ...process.env, STUDIO_RUNS: RUNS_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let studioLog = '';
child.stdout.on('data', (chunk) => { studioLog += chunk.toString(); });
child.stderr.on('data', (chunk) => { studioLog += chunk.toString(); });

async function waitForHealth() {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (child.exitCode !== null) throw new Error(`Studio exited early (${child.exitCode})\n${studioLog}`);
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`Studio did not become healthy\n${studioLog}`);
}

const timeline = [];
const manifest = {
  generatedAt: new Date().toISOString(),
  phase: '4.1.5',
  viewport: VIEWPORT,
  video: 'video/continuous-inspection.webm',
  runs: [],
  journeys: [],
  beats: 0,
  counterfactualSummary: [],
  consoleErrors: [],
};
let sessionClock = 0;

/** Read what a reviewer would see, without trusting this script's bookkeeping. */
const read = (page) => page.evaluate(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const studio = window.__studio;
  const state = studio.state;
  const subject = studio.journeySubject();
  const rig = studio.rigs.get(state.activeViewportId);
  const cf = document.querySelector('#context .cf') ?? document.querySelector('#inspector .cf');
  const stage = cf?.querySelector('.cf__stage');
  const beforeImg = cf?.querySelector('.cf__panel[data-role="before"] img');
  const afterImg = cf?.querySelector('.cf__panel[data-role="after"] img');
  const notes = [...(cf?.querySelectorAll('.cf__note') ?? [])];
  const values = [...(cf?.querySelectorAll('.cf__value') ?? [])].map((node) => node.textContent.trim());
  return {
    subjectIndex: state.subjectIndex,
    beat: state.beat,
    // observe and acquire are overlay-free beats with no contextual card; their kind still comes
    // from the recorded beat list.
    kind: studio.contextBeat()?.kind ?? state.beats?.[state.beat]?.kind ?? null,
    viewportId: state.activeViewportId,
    selector: state.selectedKey,
    property: state.selectedProperty,
    surface: text('#drawer-surface'),
    title: text('#beat-banner .beat-banner__title'),
    detail: text('#beat-banner .beat-banner__detail'),
    progress: text('#journey-progress'),
    subjectLine: text('#journey-subject'),
    stageLine: text('#journey-stage'),
    region: text('#context'),
    badge: text('#mode-badge'),
    stageDetail: text('#stage-detail'),
    imageDensity: rig?.image?.dataset?.density ?? null,
    cameraScale: studio.cameras.get(state.activeViewportId)?.scale ?? null,
    guidedCap: studio.guidedMaxScale(),
    counterfactual: cf ? {
      outcome: cf.dataset.outcome ?? null,
      aligned: cf.dataset.aligned ?? null,
      label: cf.querySelector('.cf__outcome')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      stageMode: stage?.dataset.mode ?? null,
      modes: [...cf.querySelectorAll('[data-cf-mode]')].map((button) => button.dataset.cfMode),
      values: { before: values[0] ?? null, after: values[1] ?? null, expected: values[2] ?? null },
      outcomeNote: cf.querySelector('.cf__outcome-note')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      method: cf.querySelector('.cf__method')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      scope: cf.querySelector('.cf__scope')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      note: notes[notes.length - 1]?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      alignmentNote: cf.querySelector('[data-alignment="separate"], [data-alignment="numeric-only"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      beforeSrc: beforeImg?.getAttribute('src') ?? null,
      afterSrc: afterImg?.getAttribute('src') ?? null,
      beforeNatural: [beforeImg?.naturalWidth ?? 0, beforeImg?.naturalHeight ?? 0],
      afterNatural: [afterImg?.naturalWidth ?? 0, afterImg?.naturalHeight ?? 0],
      afterExperimental: afterImg?.getAttribute('data-experimental') ?? null,
      dividerSplit: stage?.style.getPropertyValue('--cf-split') ?? null,
      sliderValue: cf.querySelector('#cf-divider')?.value ?? null,
      sliderVisible: Boolean(cf.querySelector('.cf__slider') && getComputedStyle(cf.querySelector('.cf__slider')).display !== 'none'),
      dividerVisible: Boolean(cf.querySelector('.cf__divider') && !cf.querySelector('.cf__divider').hidden),
    } : null,
    beats: state.beats?.length ?? 0,
    total: state.sequence?.total ?? 0,
    scope: state.sequence?.scope ?? null,
    descriptor: subject ? {
      status: subject.descriptor.status,
      familyId: subject.descriptor.familyId,
      measured: subject.descriptor.measured,
      expected: subject.descriptor.expected,
      hasCause: subject.descriptor.hasCause,
      hasCounterfactual: subject.descriptor.hasCounterfactual,
    } : null,
  };
});

/** Screenshot the current frame and record it in the timeline. */
async function captureBeat(page, { journey, label, file, view = null, wait = 950 }) {
  await sleep(wait);
  const state = await read(page);
  const atSeconds = Number(((Date.now() - sessionClock) / 1000).toFixed(2));
  await page.screenshot({ path: join(OUT, 'beats', file), animations: 'disabled' });
  const entry = {
    journey,
    label,
    file: `beats/${file}`,
    atSeconds,
    view,
    subjectIndex: state.subjectIndex,
    subjectTotal: state.total,
    scope: state.scope,
    beatIndex: state.beat,
    beatCount: state.beats,
    kind: state.kind,
    viewportId: state.viewportId,
    selector: state.selector,
    property: state.property,
    surface: state.surface,
    title: state.title,
    detail: state.detail,
    progress: state.progress,
    subjectLine: state.subjectLine,
    stageLine: state.stageLine,
    region: state.region,
    badge: state.badge,
    stageDetail: state.stageDetail,
    imageDensity: state.imageDensity,
    cameraScale: state.cameraScale,
    guidedCap: state.guidedCap,
    counterfactual: state.counterfactual,
    descriptor: state.descriptor,
    // The signature the validator re-reads out of the beat metadata and the frame's own pixels
    // (the frame is matched to this screenshot, so the painted interface is the same picture).
    signature: {
      surface: state.surface,
      subjectLine: state.subjectLine,
      progress: state.progress,
    },
  };
  timeline.push(entry);
  manifest.beats += 1;
  return entry;
}

async function clickMode(page, mode) {
  await page.evaluate((target) => {
    const scope = document.querySelector('#context .cf') ? '#context' : '#inspector';
    document.querySelector(`${scope} [data-cf-mode="${target}"]`)?.click();
  }, mode);
  await sleep(140);
}

async function setDivider(page, value) {
  await page.evaluate((target) => {
    const scope = document.querySelector('#context .cf') ? '#context' : '#inspector';
    const slider = document.querySelector(`${scope} #cf-divider`);
    if (!slider) return;
    slider.value = String(target);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await sleep(140);
}

/** Capture one journey: `limit` subjects, all beats each; verify beats also capture each view. */
async function captureJourney(page, { name, label, limit, verifyViews = [] }) {
  const entries = [];
  const subjects = await page.evaluate(() => window.__studio.state.sequence.total);
  const count = Math.min(subjects, limit);
  for (let subject = 0; subject < count; subject++) {
    if (subject > 0) {
      await page.evaluate(() => window.__studio.nextSubject());
      await sleep(280);
    }
    const beats = await page.evaluate(() => window.__studio.state.beats.length);
    for (let index = 0; index < beats; index++) {
      await page.evaluate((target) => window.__studio.goToBeat(target), index);
      const kind = await page.evaluate(() => {
        const studio = window.__studio;
        return studio.contextBeat()?.kind ?? studio.state.beats?.[studio.state.beat]?.kind ?? null;
      });
      const tag = `${name}-s${String(subject + 1).padStart(2, '0')}-b${String(index + 1)}-${kind ?? 'beat'}`;
      const entry = await captureBeat(page, { journey: name, label, file: `${tag}.png` });
      entries.push(entry);
      if (kind === 'verify' && verifyViews.length) {
        for (const view of verifyViews) {
          if (view === 'side') continue; // already captured as the plain verify beat
          if (view === 'after') await clickMode(page, 'after');
          if (view === 'before') await clickMode(page, 'before');
          if (view === 'divider30') {
            await clickMode(page, 'divider');
            await setDivider(page, 30);
          }
          if (view === 'divider50') {
            await clickMode(page, 'divider');
            await setDivider(page, 50);
          }
          const extra = await captureBeat(page, { journey: name, label, file: `${tag}-${view}.png`, view, wait: 320 });
          entries.push(extra);
        }
        await clickMode(page, 'side');
      }
    }
  }
  manifest.journeys.push({
    name,
    label,
    scope: entries[0]?.scope ?? null,
    subjects: new Set(entries.map((entry) => entry.subjectIndex)).size,
    beats: entries.length,
    video: manifest.video,
  });
  return entries;
}

/** Start a paused journey on one recorded check, parked at its first beat. */
async function startCheckJourney(page, selector, property) {
  return page.evaluate(({ sel, prop }) => {
    const studio = window.__studio;
    const state = studio.state;
    studio.pause();
    studio.stopJourney({ keepBeats: false });
    studio.seek(state.events.length - 1);
    const viewportId = state.model.order.find((id) => [...state.model.viewports.get(id).checks.values()]
      .some((check) => check.selector === sel && check.property === prop));
    if (!viewportId) return { ok: false, reason: 'no recorded check' };
    const finding = state.report.findings.find((entry) => entry.selector === sel && entry.property === prop);
    if (finding) studio.activateFinding(finding, viewportId);
    state.activeViewportId = viewportId;
    state.selectedKey = sel;
    state.selectedProperty = prop;
    state.focusKey = sel;
    state.stepFocus = false;
    studio.renderAll();
    const ok = studio.startJourney();
    studio.pause();
    return { ok, viewportId, kinds: state.beats?.map((beat) => beat.kind) ?? [] };
  }, { sel: selector, prop: property });
}

/** Run a fixture through the UI and wait for the new recording. */
async function runFixture(page, fixtureLabel, { expectedRuns = [] } = {}) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.rail__tabs button[data-tab="run"]').click();
  const previous = await page.evaluate(() => window.__studio.state.runId);
  await page.locator('.fixture', { hasText: fixtureLabel }).click();
  await page.waitForFunction(() => !document.querySelector('#btn-run')?.disabled, null, { timeout: 20_000 });
  await page.locator('#btn-run').click();
  await page.waitForFunction((prev) => {
    const state = window.__studio.state;
    return state.runId && state.runId !== prev && state.report
      && ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0;
  }, previous, { timeout: 240_000 });
  await sleep(1800);
  const summary = await page.evaluate(() => {
    const state = window.__studio.state;
    const rig = window.__studio.rigs.get(state.activeViewportId);
    return {
      runId: state.runId,
      badge: document.querySelector('#mode-badge')?.textContent ?? null,
      findings: state.report?.findings?.length ?? 0,
      causes: state.report?.causes?.length ?? 0,
      events: state.events.length,
      supplemental: Boolean(state.supplemental),
      pages2x: [...(state.model.pages2x?.keys() ?? [])],
      imageDensity: rig?.image?.dataset?.density ?? null,
      stageDetail: document.querySelector('#stage-detail')?.textContent ?? '',
    };
  });
  void expectedRuns;
  return summary;
}

async function copyRunArtifacts(runId, name) {
  const target = join(OUT, 'artifacts', name);
  await rm(target, { recursive: true, force: true });
  await cp(join(RUNS_DIR, runId), target, { recursive: true });
  return target;
}

async function readSidecarSummary(runId, role) {
  const sidecar = JSON.parse(await readFile(join(RUNS_DIR, runId, 'supplemental.json'), 'utf8'));
  return {
    role,
    runId,
    capture: sidecar.capture,
    pages: (sidecar.pages ?? []).map((page) => ({
      viewportId: page.viewportId, path: page.path, raster: page.raster,
      density: page.density, equivalent: page.compatibility?.equivalent ?? null,
    })),
    counterfactuals: (sidecar.counterfactuals ?? []).map((entry) => ({
      selector: entry.selector, property: entry.property, outcome: entry.outcome,
      before: entry.before?.value ?? null, after: entry.after?.value ?? null, expected: entry.expected?.value ?? null,
      aligned: entry.aligned ?? null, representative: entry.representative ?? null, affectedCount: entry.affectedCount ?? null,
    })),
  };
}

async function run() {
  await waitForHealth();
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: VIDEO_DIR, size: VIEWPORT },
  });
  sessionClock = Date.now();
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  // ---------------------------------------------------------------- 1. workshop run + artifacts
  console.log('running the workshop audit...');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0,
    null, { timeout: 240_000 },
  );
  await sleep(2000);
  const workshop = await page.evaluate(() => {
    const studio = window.__studio;
    const state = studio.state;
    const rig = studio.rigs.get(state.activeViewportId);
    return {
      runId: state.runId,
      badge: document.querySelector('#mode-badge')?.textContent ?? null,
      findings: state.report?.findings?.length ?? 0,
      causes: state.report?.causes?.length ?? 0,
      events: state.events.length,
      supplemental: Boolean(state.supplemental),
      pages2x: [...(state.model.pages2x?.keys() ?? [])],
      counterfactuals: state.model.counterfactuals?.size ?? 0,
      imageDensity: rig?.image?.dataset?.density ?? null,
      stageDetail: document.querySelector('#stage-detail')?.textContent ?? '',
      problems: [...state.supplementalProblems],
    };
  });
  manifest.runId = workshop.runId;
  manifest.runs.push({ role: 'workshop', ...workshop });
  manifest.counterfactualSummary.push(await readSidecarSummary(workshop.runId, 'workshop'));
  await copyRunArtifacts(workshop.runId, 'workshop');
  console.log(`  workshop run ${workshop.runId}: ${workshop.findings} findings, ${workshop.causes} causes, 2x=${workshop.imageDensity}`);

  // ---------------------------------------------------------------- 2. continuous run (hi-res)
  console.log('capturing the continuous run journey...');
  await page.evaluate(() => {
    const studio = window.__studio;
    studio.seek(studio.state.events.length - 1);
    studio.startJourney({ scope: 'run', focus: {} });
    studio.pause();
  });
  await sleep(500);
  await captureJourney(page, { name: 'continuous-run', label: 'Whole recorded run', limit: 5 });

  // ---------------------------------------------------------------- 3. card radius: all beats + views
  console.log('capturing the card-radius verify views...');
  const cardJourney = await startCheckJourney(page, '#card-basic', 'border-top-left-radius');
  if (!cardJourney.ok) throw new Error('could not start the card-radius journey');
  await sleep(400);
  await captureJourney(page, {
    name: 'verify-card', label: 'Card radius — isolated experiment', limit: 1,
    verifyViews: ['after', 'before', 'divider30', 'divider50'],
  });

  // ---------------------------------------------------------------- 4. colour link verify
  console.log('capturing the colour verify beat...');
  const colourJourney = await startCheckJourney(page, '#footer-link', 'color');
  if (!colourJourney.ok) throw new Error('could not start the colour journey');
  await sleep(400);
  await page.evaluate(() => window.__studio.goToBeat(5));
  await captureBeat(page, { journey: 'verify-colour', label: 'Footer link colour — isolated experiment', file: 'verify-colour.png' });
  await clickMode(page, 'after');
  await captureBeat(page, { journey: 'verify-colour', label: 'Footer link colour — isolated experiment', file: 'verify-colour-after.png', view: 'after', wait: 320 });
  await clickMode(page, 'side');
  manifest.journeys.push({
    name: 'verify-colour', label: 'Footer link colour — isolated experiment', scope: 'single', subjects: 1, beats: 2, video: manifest.video,
  });

  // ---------------------------------------------------------------- 5. failed experiment run
  console.log('running the failed-experiment fixture...');
  const failed = await runFixture(page, 'Failed experiment');
  manifest.runs.push({ role: 'failed', ...failed });
  manifest.counterfactualSummary.push(await readSidecarSummary(failed.runId, 'failed'));
  await copyRunArtifacts(failed.runId, 'failed');
  const failedJourney = await startCheckJourney(page, '#dup', 'height');
  if (!failedJourney.ok) throw new Error('could not start the failed-experiment journey');
  await sleep(400);
  await captureJourney(page, {
    name: 'failed-experiment', label: 'Failed experiment — not achieved', limit: 1,
    verifyViews: ['after', 'divider30'],
  });

  // ---------------------------------------------------------------- 6. geometry growth run
  console.log('running the geometry-growth fixture...');
  const growth = await runFixture(page, 'Geometry growth');
  manifest.runs.push({ role: 'growth', ...growth });
  manifest.counterfactualSummary.push(await readSidecarSummary(growth.runId, 'growth'));
  await copyRunArtifacts(growth.runId, 'growth');
  const growthJourney = await startCheckJourney(page, '#grow', 'height');
  if (!growthJourney.ok) throw new Error('could not start the geometry-growth journey');
  await sleep(400);
  await captureJourney(page, {
    name: 'geometry-growth', label: 'Geometry growth — separate clips', limit: 1,
    verifyViews: ['after'],
  });

  // ---------------------------------------------------------------- close + video
  manifest.consoleErrors = consoleErrors;
  manifest.generatedAt = new Date().toISOString();
  await context.close();
  await browser.close();

  // Playwright writes one uuid.webm for the recording; give it its stable evidence name.
  const videos = (await readdir(VIDEO_DIR)).filter((entry) => entry.endsWith('.webm'));
  if (videos.length !== 1) throw new Error(`expected one recorded video, found ${videos.join(', ') || 'none'}`);
  // Temp and repository may live on different drives, so copy rather than rename.
  await cp(join(VIDEO_DIR, videos[0]), join(OUT, 'video', 'continuous-inspection.webm'));

  await writeFile(join(OUT, 'timeline.json'), `${JSON.stringify({
    generatedAt: manifest.generatedAt,
    runId: manifest.runId,
    viewport: VIEWPORT,
    video: manifest.video,
    note: 'atSeconds is the wall-clock second of the capture session at which the beat was on screen; '
      + 'scripts/phase415-evidence.py decodes the recording at that second and matches the frame to the beat screenshot. '
      + 'No vision model is involved: all visual checks are arithmetic on pixels.',
    beats: timeline,
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(OUT, 'capture-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    runId: manifest.runId,
    runs: manifest.runs.map((entry) => ({ role: entry.role, runId: entry.runId, findings: entry.findings, causes: entry.causes })),
    journeys: manifest.journeys,
    beats: manifest.beats,
    counterfactuals: manifest.counterfactualSummary.map((entry) => ({
      role: entry.role,
      outcomes: entry.counterfactuals.map((item) => `${item.selector}:${item.property}=${item.outcome}${item.aligned === false ? '(separate)' : ''}`),
    })),
    consoleErrors: consoleErrors.length,
  }, null, 1));
  if (consoleErrors.length) {
    console.error('console errors', consoleErrors);
    process.exitCode = 1;
  }
}

try {
  await run();
} finally {
  if (child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(resolve, 4000);
    });
  }
  await rm(RUNS_DIR, { recursive: true, force: true }).catch(() => {});
  await rm(VIDEO_DIR, { recursive: true, force: true }).catch(() => {});
}
