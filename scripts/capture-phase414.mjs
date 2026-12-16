/**
 * Phase 4.1.4 acceptance evidence — captured from the real Studio.
 *
 * Writes into evidence/phase4.1.4/:
 *   beats/*.png                    one real runtime capture per presented beat
 *   timeline.json                  every beat, with its timestamp and the surface it must show
 *   video/continuous-run.webm      a whole-run journey recorded by the browser
 *   video/cross-viewport.webm      one subject followed from mobile to tablet
 *   capture-manifest.json          the journeys captured, their subjects and their beats
 *
 * The timeline is the point: the video is not decoration. Each entry records the wall-clock second
 * at which a beat was on screen and the exact surface text it showed, so the validator can decode
 * the frame at that second and match it to the beat it claims to be. Nothing here is a vision
 * model's opinion.
 *
 * Spawns its own Studio on a private port; port 4173 (the fixture server) is a global singleton,
 * so this script must not run at the same time as another audit.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile, rm, cp, readdir, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PORT = Number(process.env.STUDIO_PORT ?? 4472);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = 'evidence/phase4.1.4';
const VIEWPORT = { width: 1600, height: 1000 };

const RUNS_DIR = join(tmpdir(), `studio-414-capture-${Date.now()}`);
const VIDEO_DIR = join(tmpdir(), `studio-414-video-${Date.now()}`);

await mkdir(join(OUT, 'beats'), { recursive: true });
await mkdir(join(OUT, 'video'), { recursive: true });

const child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
  env: { ...process.env, STUDIO_RUNS: RUNS_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});

async function waitForHealth() {
  for (let attempt = 0; attempt < 160; attempt++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('studio did not become healthy');
}

const timeline = [];
/** Wall-clock instant the video recording started; every timestamp is relative to it. */
let sessionClock = 0;
const manifest = { generatedAt: new Date().toISOString(), viewport: VIEWPORT, journeys: [], beats: 0 };

/** Read the presentation state a reviewer would see, without trusting this script's own bookkeeping. */
const read = (page) => page.evaluate(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const state = window.__studio.state;
  const subject = window.__studio.journeySubject();
  const lens = document.querySelector('#inspection-lens');
  return {
    subjectIndex: state.subjectIndex,
    beat: state.beat,
    kind: window.__studio.contextBeat()?.kind ?? null,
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
    lensVisible: Boolean(lens && !lens.hidden),
    lensFamily: lens?.dataset.family ?? null,
    lensCaption: text('.lens__caption'),
    lensStatus: text('.lens__status'),
    descriptor: subject ? {
      status: subject.descriptor.status,
      familyId: subject.descriptor.familyId,
      measured: subject.descriptor.measured,
      expected: subject.descriptor.expected,
      delta: subject.descriptor.delta,
      hasCause: subject.descriptor.hasCause,
      hasCounterfactual: subject.descriptor.hasCounterfactual,
    } : null,
    beats: state.beats?.length ?? 0,
    total: state.sequence?.total ?? 0,
    scope: state.sequence?.scope ?? null,
  };
});

const startedAt = () => Date.now();

/**
 * Walk every beat of every subject in the current journey, screenshotting each one.
 *
 * `limit` caps how many subjects are captured; the full run is 28 subjects, and the evidence shows
 * a representative prefix plus every family.
 */
async function captureJourney(page, page_, options) {
  const { name, limit, label } = options;
  const clock0 = sessionClock;
  const entries = [];
  const subjects = await page.evaluate(() => window.__studio.state.sequence.total);
  const count = Math.min(subjects, limit);
  for (let subject = 0; subject < count; subject++) {
    if (subject > 0) {
      await page.evaluate(() => window.__studio.nextSubject());
      await page.waitForTimeout(250);
    }
    const beats = await page.evaluate(() => window.__studio.state.beats.length);
    for (let index = 0; index < beats; index++) {
      await page.evaluate((target) => window.__studio.goToBeat(target), index);
      // The camera eases into the target; capture once the composition has settled so the beat
      // capture and the frame it is matched against are both the settled picture.
      await page.waitForTimeout(950);
      const state = await read(page);
      const stamp = ((Date.now() - clock0) / 1000).toFixed(2);
      const file = `${name}-s${String(state.subjectIndex + 1).padStart(2, '0')}-b${String(index + 1)}-${state.kind ?? 'beat'}.png`;
      await page.screenshot({ path: join(OUT, 'beats', file), animations: 'disabled' });
      const entry = {
        journey: name,
        label,
        file: `beats/${file}`,
        atSeconds: Number(stamp),
        subjectIndex: state.subjectIndex,
        subjectTotal: state.total,
        scope: state.scope,
        beatIndex: index,
        beatCount: state.beats,
        kind: state.kind,
        viewportId: state.viewportId,
        selector: state.selector,
        property: state.property,
        surface: state.surface,
        progress: state.progress,
        subjectLine: state.subjectLine,
        stageLine: state.stageLine,
        lensVisible: state.lensVisible,
        lensFamily: state.lensFamily,
        lensStatus: state.lensStatus,
        lensCaption: state.lensCaption,
        badge: state.badge,
        region: state.region,
        descriptor: state.descriptor,
        // The signature the validator re-reads out of the decoded video frame's own metadata and
        // out of the beat screenshot: the surface title is painted, so it must agree.
        signature: {
          surface: state.surface,
          subjectLine: state.subjectLine,
          progress: state.progress,
        },
      };
      timeline.push(entry);
      entries.push(entry);
      manifest.beats += 1;
    }
  }
  manifest.journeys.push({
    name,
    label,
    scope: entries[0]?.scope ?? null,
    subjects: new Set(entries.map((entry) => entry.subjectIndex)).size,
    beats: entries.length,
    video: `video/${name}.webm`,
  });
  return entries;
}

async function run() {
  await waitForHealth();
  const browser = await chromium.launch();
  const sessionStart = Date.now();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: VIDEO_DIR, size: VIEWPORT },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0,
    null, { timeout: 240_000 },
  );
  await page.waitForTimeout(2000);
  const runId = await page.evaluate(() => window.__studio.state.runId);
  manifest.runId = runId;

  const videoStart = sessionStart;
  sessionClock = videoStart;

  // 1. The continuous run: a multi-finding journey, played as a sequence, captured beat by beat.
  await page.evaluate(() => {
    const studio = window.__studio;
    studio.seek(studio.state.events.length - 1);
    studio.startJourney({ scope: 'run', focus: {} });
    studio.pause();
  });
  await page.waitForTimeout(400);
  await captureJourney(page, page, { name: 'continuous-run', label: 'Whole recorded run', limit: 4 });

  // 2. Cross-viewport continuity: the same element and property, mobile then tablet then desktop.
  await page.evaluate(() => {
    const studio = window.__studio;
    studio.pause();
    const index = studio.state.sequence.subjects.findIndex((subject) => subject.selector === '#card-basic');
    studio.goToSubject(index, { beatIndex: 3 });
  });
  await page.waitForTimeout(700);
  const crossPort = [];
  for (let step = 0; step < 3; step++) {
    if (step > 0) {
      await page.evaluate(() => window.__studio.nextSubject());
      await page.waitForTimeout(250);
      await page.evaluate(() => window.__studio.goToBeat(3));
      await page.waitForTimeout(900);
    }
    const state = await read(page);
    const stamp = ((Date.now() - sessionClock) / 1000).toFixed(2);
    const file = `cross-viewport-${step + 1}-${state.viewportId}.png`;
    await page.screenshot({ path: join(OUT, 'beats', file), animations: 'disabled' });
    const entry = {
      journey: 'cross-viewport',
      label: 'One subject across viewports',
      file: `beats/${file}`,
      atSeconds: Number(stamp),
      subjectIndex: state.subjectIndex,
      subjectTotal: state.total,
      scope: state.scope,
      beatIndex: 3,
      beatCount: state.beats,
      kind: state.kind,
      viewportId: state.viewportId,
      selector: state.selector,
      property: state.property,
      surface: state.surface,
      progress: state.progress,
      subjectLine: state.subjectLine,
      stageLine: state.stageLine,
      lensVisible: state.lensVisible,
      lensFamily: state.lensFamily,
      lensStatus: state.lensStatus,
      lensCaption: state.lensCaption,
      badge: state.badge,
      region: state.region,
      descriptor: state.descriptor,
      signature: { surface: state.surface, subjectLine: state.subjectLine, progress: state.progress },
    };
    timeline.push(entry);
    crossPort.push(entry);
    manifest.beats += 1;
  }
  manifest.journeys.push({
    name: 'cross-viewport',
    label: 'One subject across viewports',
    scope: crossPort[0]?.scope ?? null,
    subjects: 3,
    beats: crossPort.length,
    video: 'video/continuous-run.webm',
  });

  // 3. One journey per property family: the illustration each family earns.
  const families = [
    { selector: '#card-basic', property: 'border-top-left-radius', name: 'family-radius' },
    { selector: '#basic-cta', property: 'height', name: 'family-geometry' },
    { selector: '#card-team', property: 'padding-left', name: 'family-box' },
    { selector: '#footer-link', property: 'color', name: 'family-colour' },
    { selector: '#hero-note', property: 'font-size', name: 'passing-text' },
    { selector: '#hero-note', property: 'line-height', name: 'unsupported-text' },
  ];
  for (const family of families) {
    await page.evaluate(({ selector, property }) => {
      const studio = window.__studio;
      studio.pause();
      studio.stopJourney({ keepBeats: false });
      const state = studio.state;
      studio.seek(state.events.length - 1);
      const viewportId = state.model.order.find((id) => [...state.model.viewports.get(id).checks.values()]
        .some((check) => check.selector === selector && check.property === property));
      state.activeViewportId = viewportId;
      state.selectedKey = selector;
      state.selectedProperty = property;
      state.focusKey = selector;
      studio.renderAll();
      studio.startJourney();
      studio.pause();
    }, family);
    await page.waitForTimeout(350);
    await captureJourney(page, page, { name: family.name, label: `${family.selector} ${family.property}`, limit: 1 });
  }

  // 4. A grouped cause: one declaration that explains several recorded findings.
  const grouped = await page.evaluate(() => {
    const studio = window.__studio;
    studio.pause();
    studio.stopJourney({ keepBeats: false });
    const state = studio.state;
    studio.seek(state.events.length - 1);
    const cause = state.report.causes.find((entry) => (entry.affected?.length ?? 0) > 3);
    if (!cause) return null;
    const affected = cause.affected[0];
    state.activeViewportId = affected.viewportId;
    state.selectedKey = affected.selector;
    state.selectedProperty = affected.property;
    state.focusKey = affected.selector;
    studio.renderAll();
    studio.startJourney({ scope: 'cause', focus: { causeId: cause.id } });
    studio.pause();
    return { id: cause.id, affected: cause.affected.length, total: state.sequence.total, declaration: cause.declaration?.text ?? null };
  });
  if (grouped) {
    await page.waitForTimeout(400);
    await captureJourney(page, page, { name: 'grouped-cause', label: `Cause ${grouped.id}`, limit: 2 });
    manifest.groupedCause = grouped;
  }

  manifest.consoleErrors = consoleErrors;
  await context.close();
  await browser.close();
  await cp(VIDEO_DIR, join(OUT, 'video'), { recursive: true }).catch(() => {});
  for (const entry of await readdir(join(OUT, "video")).catch(() => [])) {
    if (entry.endsWith(".webm") && entry !== "continuous-run.webm") {
      await rename(join(OUT, "video", entry), join(OUT, "video", "continuous-run.webm")).catch(() => {});
    }
  }

  await writeFile(join(OUT, 'timeline.json'), `${JSON.stringify({
    generatedAt: manifest.generatedAt,
    runId: manifest.runId,
    viewport: VIEWPORT,
    note: 'atSeconds is the wall-clock second of the capture session at which the beat was on screen; '
      + 'the validator decodes the recorded video at that second and matches the frame to the beat.',
    beats: timeline,
  }, null, 2)}\n`, 'utf8');
  await writeFile(join(OUT, 'capture-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    runId: manifest.runId,
    journeys: manifest.journeys.length,
    beats: manifest.beats,
    consoleErrors: consoleErrors.length,
    families: timeline.filter((entry) => entry.journey.startsWith('family-')).map((entry) => ({
      journey: entry.journey, family: entry.lensFamily, lens: entry.lensVisible,
    })),
  }, null, 1));
  if (consoleErrors.length) {
    console.error('console errors', consoleErrors);
    process.exitCode = 1;
  }
}

try {
  await run();
} finally {
  child.kill();
  await new Promise((resolve) => child.on('close', resolve));
  await rm(RUNS_DIR, { recursive: true, force: true }).catch(() => {});
  await rm(VIDEO_DIR, { recursive: true, force: true }).catch(() => {});
}
