/**
 * Phase 4.1.5 — runtime verification matrix for supplemental evidence in the Studio.
 *
 * Spawns the Studio on its own port, runs the workshop audit through the UI once, then at four
 * window sizes (1366×768, 1536×960, 1600×1000, 1920×1080) measures:
 *
 *   a. the 2× page layer is active and the Detail 2× badge states it;
 *   b. swapping between canonical and 2× evidence moves no overlay (zero drift);
 *   c. the verify beat's visual counterfactual lives inside the reserved drawer, fits the window,
 *      does not cover the framed target, and the target sits inside the camera safe box;
 *   d. the journey bar and footer stay inside the window and the device window stays above the footer;
 *   e. the verify beat offers four modes; the divider is operable and its clip follows the slider;
 *   f. no experimental image is revealed before the verify beat;
 *   g. the guided magnification cap respects the recorded raster detail;
 *   h. an old recording without a sidecar falls back to canonical evidence and numeric proof;
 *   i. a failed experiment is shown honestly as not-achieved with identical before/after pixels.
 *
 * Writes evidence/phase4.1.5/runtime-matrix.json and exits 1 if any check fails. The verdict keeps
 * the 4.1.4 split: `checksOk` (the product) vs `sessionOk` (Studio alive, page error-free).
 */
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4486;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXTURE_ORIGIN = 'http://127.0.0.1:4173';
const OUT = 'evidence/phase4.1.5';
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1536, height: 960 },
  { width: 1600, height: 1000 },
  { width: 1920, height: 1080 },
];
const TOLERANCE = 1;
const STAGE_MIN_HEIGHT = 380;
const STARTED_AT = Date.now();
const elapsed = () => `${((Date.now() - STARTED_AT) / 1000).toFixed(1)}s`;
const sleep = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));

let child = null;
let browser = null;
let runsDir = null;
let studioStopExpected = false;

const session = {
  base: BASE,
  studioPort: PORT,
  fixtureOrigin: FIXTURE_ORIGIN,
  studioLog: '',
  studioVersion: null,
  clientSnapshot: null,
  auditCompleted: false,
  runId: null,
  legacyRunId: '1e6ac1d0-4150-4000-8000-000000000002',
  failedRunId: null,
  pageErrors: [],
  consoleErrors: [],
  failedRequests: [],
  badResponses: [],
  error: null,
};

const checks = [];
function record(size, name, ok, measured) {
  checks.push({ size: `${size.width}x${size.height}`, name, ok: Boolean(ok), measured });
  console.log(`  ${ok ? 'PASS' : 'FAIL'} [${size.width}x${size.height}] ${name}`);
}

async function snapshotClient() {
  const root = join(process.cwd(), 'studio', 'public');
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      const info = await stat(full);
      const bytes = await readFile(full);
      files.push({
        path: full.slice(root.length + 1).replaceAll('\\', '/'),
        bytes: info.size,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  };
  await walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

async function portIsFree(path) {
  try {
    await fetch(`${FIXTURE_ORIGIN}${path}`, { signal: AbortSignal.timeout(800) });
    return false;
  } catch {
    return true;
  }
}

async function waitForHealth() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error(`Studio exited early with code ${child.exitCode}\n${session.studioLog}`);
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return response.json();
    } catch { /* not listening yet */ }
    await sleep(250);
  }
  throw new Error(`Studio did not become healthy\n${session.studioLog}`);
}

async function stopStudio() {
  if (!child) return;
  if (child.exitCode === null) {
    studioStopExpected = true;
    const closed = new Promise((done) => child.once('close', done));
    try { child.kill(); } catch { /* gone */ }
    const settled = await Promise.race([closed.then(() => true), sleep(5000).then(() => false)]);
    if (!settled && process.platform === 'win32' && child.pid) {
      try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
    }
  }
  child = null;
}

const round = (value) => Math.round(value * 10) / 10;
const insideViewport = (rect, width, height, tolerance = TOLERANCE) => Boolean(rect)
  && rect.left >= -tolerance && rect.top >= -tolerance
  && rect.right <= width + tolerance && rect.bottom <= height + tolerance;
function overlapOf(a, b, tolerance = TOLERANCE) {
  if (!a || !b) return null;
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (x <= tolerance || y <= tolerance) return null;
  return { x: round(x), y: round(y) };
}

/** Read all geometry for the current frame in one evaluate. */
const measure = (target) => target.evaluate(() => {
  const studio = window.__studio;
  const state = studio.state;
  const precision = (value) => Math.round(value * 10) / 10;
  const rect = (element) => {
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return {
      left: precision(box.left), top: precision(box.top),
      right: precision(box.right), bottom: precision(box.bottom),
      width: precision(box.width), height: precision(box.height),
    };
  };
  const visibleRect = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null;
    return rect(element);
  };
  const viewport = state.model.viewports.get(state.activeViewportId);
  const element = viewport?.elements.get(state.selectedKey) ?? null;
  const camera = studio.cameras.get(state.activeViewportId) ?? null;
  const context = document.querySelector('#context');
  const contextBody = document.querySelector('#context-body');
  const drawer = document.querySelector('#diagnosis');
  const stage = document.querySelector('#stage');
  const rig = studio.rigs.get(state.activeViewportId);
  const cf = document.querySelector('.cf');
  const cfStage = document.querySelector('.cf__stage');
  const cfPanel = document.querySelector('.cf__panel[data-role="after"] img');
  const cfBefore = document.querySelector('.cf__panel[data-role="before"] img');
  const divider = document.querySelector('.cf__divider');
  const slider = document.querySelector('#cf-divider');
  const annotation = document.querySelector('.device[data-active="true"] .anno-box.is-selected');
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    viewportId: state.activeViewportId,
    selector: state.selectedKey,
    property: state.selectedProperty,
    beat: state.beat,
    kind: studio.contextBeat()?.kind ?? null,
    subjectIndex: state.subjectIndex,
    sequenceTotal: state.sequence?.total ?? 0,
    guidedCap: studio.guidedMaxScale(),
    cameraScale: camera?.scale ?? null,
    cameraSafeBox: camera ? {
      left: precision(camera.safeBox.left), top: precision(camera.safeBox.top),
      width: precision(camera.safeBox.width), height: precision(camera.safeBox.height),
    } : null,
    imageDensity: rig?.image?.dataset?.density ?? null,
    imageNatural: [rig?.image?.naturalWidth ?? 0, rig?.image?.naturalHeight ?? 0],
    imageSrc: rig?.image?.getAttribute('src') ?? null,
    detailBadge: {
      hidden: document.querySelector('#stage-detail')?.hidden ?? null,
      text: document.querySelector('#stage-detail')?.textContent ?? '',
    },
    pageArtifact: studio.pageArtifactFor(state.activeViewportId) ? true : false,
    document: viewport?.pageSize
      ? { width: viewport.pageSize.width, height: viewport.pageSize.height }
      : { width: viewport?.width ?? 0, height: viewport?.height ?? 0 },
    stage: rect(stage),
    stageHead: visibleRect('.stage-head'),
    banner: visibleRect('#beat-banner'),
    journeyBar: visibleRect('#journey-bar'),
    footer: visibleRect('footer.director'),
    drawer: rect(drawer),
    drawerStyle: drawer ? { display: getComputedStyle(drawer).display } : null,
    context: rect(context),
    contextScroll: context ? { scrollWidth: context.scrollWidth, clientWidth: context.clientWidth } : null,
    contextBodyScroll: contextBody ? { scrollHeight: contextBody.scrollHeight, clientHeight: contextBody.clientHeight, scrollWidth: contextBody.scrollWidth, clientWidth: contextBody.clientWidth } : null,
    stepRail: visibleRect('#step-rail'),
    deviceWindow: visibleRect('.device[data-active="true"] .device__window'),
    annotation: rect(annotation),
    projected: element?.rect && camera ? (() => {
      const box = camera.projectRect(element.rect);
      return {
        left: precision(box.left), top: precision(box.top),
        right: precision(box.left + box.width), bottom: precision(box.top + box.height),
        width: precision(box.width), height: precision(box.height),
      };
    })() : null,
    cf: cf ? {
      outcome: cf.dataset.outcome ?? null,
      aligned: cf.dataset.aligned ?? null,
      rect: rect(cf),
      stageMode: cfStage?.dataset.mode ?? null,
      modes: [...cf.querySelectorAll('[data-cf-mode]')].map((button) => button.dataset.cfMode),
      sliderRect: rect(slider),
      slider: slider ? { value: slider.value, rect: rect(slider) } : null,
      dividerHidden: divider ? divider.hidden : null,
      dividerRect: rect(divider),
      afterRect: rect(cfPanel),
      beforeRect: rect(cfBefore),
      afterComplete: Boolean(cfPanel?.complete && cfPanel.naturalWidth > 0),
      beforeComplete: Boolean(cfBefore?.complete && cfBefore.naturalWidth > 0),
      afterExperimental: cfPanel?.getAttribute('data-experimental') ?? null,
      scope: cf.querySelector('.cf__scope')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    } : null,
    contextText: context?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    proof: document.querySelectorAll('#context .proof').length,
    experimentalImages: document.querySelectorAll('img[data-experimental="true"]').length,
    cfCount: document.querySelectorAll('.cf').length,
    cfOnStage: document.querySelectorAll('#stage .cf').length,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
});

const settle = async (target) => {
  await sleep(800);
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const moving = await target.evaluate(() => {
      for (const camera of window.__studio.cameras.values()) if (camera.isMoving()) return true;
      return false;
    });
    if (!moving) break;
    await sleep(60);
  }
  await sleep(140);
};

async function runWorkshop(target) {
  await target.goto(BASE, { waitUntil: 'networkidle' });
  await target.waitForSelector('.fixture', { timeout: 30_000 });
  await target.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await target.waitForFunction(() => !document.querySelector('#btn-run')?.disabled, null, { timeout: 20_000 });
  await target.locator('#btn-run').click();
  await target.waitForFunction(() => {
    const badge = document.querySelector('#mode-badge')?.textContent ?? '';
    return ['RECORDED', 'FAILED'].includes(badge) && document.querySelectorAll('.finding-row').length > 0;
  }, null, { timeout: 240_000 });
  await sleep(2000);
  return target.evaluate(() => ({
    runId: window.__studio.state.runId,
    findings: window.__studio.state.report?.findings?.length ?? 0,
    causes: window.__studio.state.report?.causes?.length ?? 0,
    events: window.__studio.state.events.length,
    supplemental: Boolean(window.__studio.state.supplemental),
    pages: [...(window.__studio.state.model.pages2x?.keys() ?? [])],
  }));
}

/** Open a recorded run from the run list (reload opens the latest run). */
async function openRun(target, runId) {
  await target.goto(BASE, { waitUntil: 'networkidle' });
  await target.locator('.rail__tabs button[data-tab="run"]').click();
  await target.locator(`.run-item[data-run-id="${runId}"]`).click();
  await target.waitForFunction((id) => {
    const state = window.__studio.state;
    return state.runId === id && state.report && document.querySelectorAll('.finding-row').length > 0;
  }, runId, { timeout: 60_000 });
  await sleep(1200);
}

/** Start a paused journey on #card-basic border-top-left-radius, parked at the verify beat. */
const startVerifyJourney = (target) => target.evaluate(() => {
  const studio = window.__studio;
  const state = studio.state;
  studio.stopJourney({ keepBeats: false });
  studio.seek(state.events.length - 1);
  state.activeViewportId = 'mobile';
  state.selectedKey = '#card-basic';
  state.selectedProperty = 'border-top-left-radius';
  state.focusKey = '#card-basic';
  state.stepFocus = false;
  studio.renderAll();
  const ok = studio.startJourney();
  studio.pause();
  if (ok) studio.goToBeat(5);
  return { ok, kinds: state.beats?.map((beat) => beat.kind) ?? [], kind: studio.contextBeat()?.kind ?? null };
});

async function verifyBeatLayout(target, size, label, { scopePattern }) {
  const sample = await measure(target);
  record(size, `${label}: verify beat is the verify beat`, sample.kind === 'verify' && sample.cf !== null, {
    kind: sample.kind, outcome: sample.cf?.outcome, aligned: sample.cf?.aligned, modes: sample.cf?.modes,
  });
  record(size, `${label}: the comparison sits inside the reserved drawer and the window`,
    sample.drawer !== null && sample.cf !== null
      && sample.cf.rect.left >= sample.drawer.left - TOLERANCE && sample.cf.rect.right <= sample.drawer.right + TOLERANCE
      // On a short window the comparison column may be taller than the drawer and scroll inside its
      // body (the 'no horizontal overflow' check covers the scroll container). Horizontally it must
      // fit, and it must begin inside the visible drawer area.
      && sample.cf.rect.top >= sample.drawer.top - TOLERANCE
      && insideViewport(sample.drawer, sample.innerWidth, sample.innerHeight)
      && sample.cfOnStage === 0,
    { drawer: sample.drawer, cf: sample.cf?.rect, onStage: sample.cfOnStage, inner: [sample.innerWidth, sample.innerHeight] });
  record(size, `${label}: the comparison covers no part of the framed target`,
    sample.annotation !== null && sample.cf !== null && overlapOf(sample.annotation, sample.cf.rect) === null,
    { annotation: sample.annotation, cf: sample.cf?.rect, overlap: overlapOf(sample.annotation, sample.cf?.rect) });
  record(size, `${label}: the framed target sits inside the device window and the camera safe box`,
    sample.annotation !== null && sample.deviceWindow !== null
      && sample.annotation.left >= sample.deviceWindow.left - TOLERANCE
      && sample.annotation.right <= sample.deviceWindow.right + TOLERANCE
      && sample.annotation.top >= sample.deviceWindow.top - TOLERANCE
      && sample.annotation.bottom <= sample.deviceWindow.bottom + TOLERANCE
      && sample.cameraSafeBox !== null
      && sample.annotation.left >= sample.cameraSafeBox.left - TOLERANCE
      && sample.annotation.right <= sample.cameraSafeBox.left + sample.cameraSafeBox.width + TOLERANCE,
    { annotation: sample.annotation, deviceWindow: sample.deviceWindow, safeBox: sample.cameraSafeBox });
  record(size, `${label}: the journey bar and footer are inside the window and clear of the stage head`,
    sample.journeyBar !== null && sample.footer !== null
      && insideViewport(sample.journeyBar, sample.innerWidth, sample.innerHeight)
      && insideViewport(sample.footer, sample.innerWidth, sample.innerHeight)
      && overlapOf(sample.journeyBar, sample.stageHead) === null
      && overlapOf(sample.journeyBar, sample.banner) === null,
    { journeyBar: sample.journeyBar, footer: sample.footer, stageHead: sample.stageHead, banner: sample.banner });
  record(size, `${label}: the device window stays above the footer and the stage keeps its height`,
    sample.deviceWindow !== null && sample.footer !== null && sample.stage !== null
      && sample.deviceWindow.bottom <= sample.footer.top + TOLERANCE
      && sample.stage.height >= STAGE_MIN_HEIGHT,
    { deviceBottom: sample.deviceWindow?.bottom, footerTop: sample.footer?.top, stageHeight: sample.stage?.height });
  record(size, `${label}: no horizontal overflow and the comparison column fits its drawer`,
    sample.horizontalOverflow === false
      && sample.contextScroll !== null && sample.contextScroll.scrollWidth <= sample.contextScroll.clientWidth + 1
      && sample.contextBodyScroll !== null && sample.contextBodyScroll.scrollWidth <= sample.contextBodyScroll.clientWidth + 1,
    { horizontalOverflow: sample.horizontalOverflow, contextScroll: sample.contextScroll, bodyScroll: sample.contextBodyScroll });
  record(size, `${label}: after image is the isolated experimental artifact and not applied`,
    sample.cf !== null && sample.cf.afterComplete && sample.cf.beforeComplete
      && sample.cf.afterExperimental === 'true'
      && sample.cf.afterRect.width <= sample.drawer.width
      && sample.cf.modes.join(',') === 'before,after,side,divider'
      && sample.cf.aligned === 'true',
    { afterComplete: sample.cf?.afterComplete, beforeComplete: sample.cf?.beforeComplete, experimental: sample.cf?.afterExperimental, afterRect: sample.cf?.afterRect, modes: sample.cf?.modes });
  record(size, `${label}: grouped cause states its representative scope`,
    scopePattern.test(sample.cf?.scope ?? ''),
    { scope: sample.cf?.scope });
  return sample;
}

async function main() {
  if (!(await portIsFree('/input-height.html'))) {
    throw new Error('port 4173 is in use — another Studio or audit is running');
  }
  runsDir = await mkdtemp(join(tmpdir(), 'studio-415-runtime-'));
  child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    cwd: process.cwd(),
    env: { ...process.env, STUDIO_RUNS: runsDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { session.studioLog += chunk.toString(); });
  child.stderr.on('data', (chunk) => { session.studioLog += chunk.toString(); });
  const health = await waitForHealth();
  session.studioVersion = health.version ?? null;
  session.clientSnapshot = await snapshotClient();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', (error) => session.pageErrors.push(String(error?.message ?? error)));
  page.on('console', (message) => { if (message.type() === 'error') session.consoleErrors.push(message.text()); });
  page.on('response', (response) => {
    if (response.status() >= 400) session.badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => {
    // A deliberately aborted fixture request is not a failure of the recording.
    if (/127\.0\.0\.1:4173/.test(request.url()) && request.failure()?.errorText === 'net::ERR_FAILED') return;
    session.failedRequests.push(`${request.url()} :: ${request.failure()?.errorText ?? 'failed'}`);
  });

  console.log('running the workshop audit through the Studio UI...');
  const audit = await runWorkshop(page);
  session.auditCompleted = true;
  session.runId = audit.runId;
  console.log(`  run ${audit.runId}: ${audit.findings} findings, ${audit.causes} causes, supplemental=${audit.supplemental}`);
  record({ width: 1600, height: 1000 }, 'audit completed with supplemental evidence', audit.supplemental && audit.pages.length === 3 && audit.causes === 7, audit);

  // A 4.1.4-shaped recording (no supplemental evidence) written while the Studio owns the fixture server.
  const legacyOut = join(runsDir, session.legacyRunId);
  await new Promise((resolve) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', 'config/workshop-v4.json', '--out', legacyOut,
      '--record', '--capture-page', '--run-id', session.legacyRunId,
    ], (error, _stdout, stderr) => resolve({ status: error?.code ?? 0, stderr }));
  });

  for (const size of SIZES) {
    console.log(`size ${size.width}x${size.height}`);
    await page.setViewportSize(size);
    await openRun(page, session.runId);
    await page.waitForFunction(() => {
      const studio = window.__studio;
      const rig = studio.rigs.get('mobile');
      return rig?.image?.dataset?.density === '2' && rig.image.complete && rig.image.naturalWidth > 0;
    }, null, { timeout: 30_000 });
    await sleep(500);

    // a. 2x page layer + badge
    const active = await measure(page);
    const expectedNatural = [active.document.width * 2, active.document.height * 2];
    record(size, '2x page layer is active with the Detail badge and native raster size',
      active.imageDensity === '2' && active.detailBadge.hidden === false && /Detail 2×/.test(active.detailBadge.text)
        && active.imageNatural[0] === expectedNatural[0] && active.imageNatural[1] === expectedNatural[1]
        && active.pageArtifact === true && active.guidedCap === null,
      { density: active.imageDensity, badge: active.detailBadge, natural: active.imageNatural, document: active.document });

    // b. zero drift between canonical and 2x on the same selection
    await page.evaluate(async () => {
      const studio = window.__studio;
      const state = studio.state;
      studio.seek(state.events.length - 1);
      state.activeViewportId = 'mobile';
      state.selectedKey = '#card-basic';
      state.selectedProperty = 'border-top-left-radius';
      state.focusKey = '#card-basic';
      studio.renderAll();
      studio.focusSelection();
    });
    await settle(page);
    const hi = await measure(page);
    const canonicalState = await page.evaluate(async () => {
      const studio = window.__studio;
      const state = studio.state;
      window.__savedPages = new Map(state.model.pages2x);
      state.model.pages2x.delete('mobile');
      studio.renderAll();
      studio.syncDeviceAssets();
      await new Promise((resolve) => setTimeout(resolve, 500));
      return { density: studio.rigs.get('mobile')?.image?.dataset?.density ?? null };
    });
    const canonical = await measure(page);
    const drift = (field) => {
      if (!hi[field] || !canonical[field]) return null;
      return Math.max(...['left', 'top', 'right', 'bottom', 'width', 'height'].map((key) => Math.abs(hi[field][key] - canonical[field][key])));
    };
    record(size, 'switching canonical ↔ 2x evidence moves no annotation, image or layer',
      canonicalState.density === '1' && hi.annotation !== null && canonical.annotation !== null
        && drift('annotation') <= 0.5 && drift('deviceWindow') <= 0.5,
      { canonicalDensity: canonicalState.density, annotationDriftPx: drift('annotation'), deviceWindowDriftPx: drift('deviceWindow') });
    await page.evaluate(async () => {
      const studio = window.__studio;
      studio.state.model.pages2x = window.__savedPages;
      studio.renderAll();
      studio.syncDeviceAssets();
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    await page.waitForFunction(() => {
      const rig = window.__studio.rigs.get('mobile');
      return rig?.image?.dataset?.density === '2' && rig.image.complete;
    }, null, { timeout: 20_000 });

    // c-f. verify beat
    const started = await startVerifyJourney(page);
    await settle(page);
    await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0
      && document.querySelector('.cf__panel[data-role="before"] img')?.naturalWidth > 0, null, { timeout: 20_000 });
    const sample = await verifyBeatLayout(page, size, 'workshop', {
      scopePattern: /Representative element #card-basic at Mobile · 9 findings share this cause; the other 8 were not independently re-tested/,
    });
    record(size, 'workshop: guided magnification stays inside the recorded raster detail',
      sample.guidedCap === 2 && sample.cameraScale !== null && sample.cameraScale <= 2.001,
      { guidedCap: sample.guidedCap, cameraScale: sample.cameraScale });

    // Before the verify beat no experimental image exists anywhere in the DOM.
    const premature = await page.evaluate(async () => {
      const studio = window.__studio;
      const hits = [];
      for (let beat = 0; beat <= 4; beat++) {
        studio.goToBeat(beat);
        await new Promise((resolve) => setTimeout(resolve, 120));
        hits.push({
          beat,
          kind: studio.contextBeat()?.kind ?? null,
          experimentalImages: document.querySelectorAll('img[data-experimental="true"]').length,
          cf: document.querySelectorAll('.cf').length,
          diagnoseText: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        });
      }
      studio.goToBeat(5);
      return hits;
    });
    const diagnose = premature.find((entry) => entry.kind === 'diagnose');
    record(size, 'no experimental image or counterfactual is revealed before the verify beat',
      premature.every((entry) => entry.experimentalImages === 0 && entry.cf === 0)
        && diagnose && /before|experimental/i.test(diagnose.diagnoseText) === false,
      { beats: premature.map((entry) => ({ beat: entry.beat, kind: entry.kind, images: entry.experimentalImages, cf: entry.cf })) });
    await settle(page);
    await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0, null, { timeout: 20_000 });

    // Divider: click, move to 30%, verify clip and slider bounds.
    const dividerResult = await page.evaluate(async () => {
      const button = document.querySelector('[data-cf-mode="divider"]');
      if (!button) return { available: false };
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 120));
      const stage = document.querySelector('.cf__stage');
      const after = document.querySelector('.cf__divider .cf__after');
      const slider = document.querySelector('#cf-divider');
      const divider = document.querySelector('.cf__divider');
      const drawer = document.querySelector('#diagnosis').getBoundingClientRect();
      const before = {
        mode: stage?.dataset.mode ?? null,
        clip: after ? getComputedStyle(after).clipPath : null,
        sliderValue: slider?.value ?? null,
        sliderVisible: slider ? getComputedStyle(slider.closest('.cf__slider')).display !== 'none' : false,
      };
      if (slider) {
        slider.value = '30';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
      const dividerRect = divider?.getBoundingClientRect();
      const sliderRect = slider?.getBoundingClientRect();
      return {
        available: true,
        mode: stage?.dataset.mode ?? null,
        dividerHidden: divider?.hidden ?? null,
        before,
        after: {
          split: stage?.style.getPropertyValue('--cf-split') ?? null,
          clip: after ? getComputedStyle(after).clipPath : null,
          readout: document.querySelector('.cf__split-value')?.textContent ?? null,
        },
        dividerInsideDrawer: dividerRect ? dividerRect.left >= drawer.left - 1 && dividerRect.right <= drawer.right + 1 : false,
        sliderInsideDrawer: sliderRect ? sliderRect.left >= drawer.left - 1 && sliderRect.right <= drawer.right + 1 : false,
        dividerWidth: dividerRect ? dividerRect.width : null,
        drawerWidth: drawer.width,
      };
    });
    record(size, 'divider mode is available, interactive and fits the drawer',
      dividerResult.available && dividerResult.mode === 'divider' && dividerResult.dividerHidden === false
        && /30%/.test(dividerResult.after.clip ?? '') && dividerResult.after.split === '30%'
        && /30% experimental/.test(dividerResult.after.readout ?? '')
        && dividerResult.dividerInsideDrawer && dividerResult.sliderInsideDrawer,
      dividerResult);

    // h. legacy recording fallback at the smallest size
    if (size.width === 1366) {
      await openRun(page, session.legacyRunId);
      const legacyActive = await measure(page);
      record(size, 'legacy: an old recording loads canonical 1x evidence with no detail badge or supplemental problems',
        legacyActive.imageDensity === '1' && legacyActive.detailBadge.hidden === true
          && legacyActive.pageArtifact === false && /\/viewports\/mobile\/page\.png/.test(legacyActive.imageSrc ?? '')
          && (await page.evaluate(() => window.__studio.state.supplementalProblems.length)) === 0,
        { density: legacyActive.imageDensity, badgeHidden: legacyActive.detailBadge.hidden, src: legacyActive.imageSrc });
      const legacyJourney = await startVerifyJourney(page);
      await settle(page);
      const legacySample = await measure(page);
      record(size, 'legacy: guided cap stays 1x and the verify beat keeps numeric proof instead of inventing images',
        legacyJourney.ok && legacySample.kind === 'verify' && legacySample.guidedCap === 1
          && legacySample.cfCount === 0 && legacySample.experimentalImages === 0 && legacySample.proof === 1
          && /counterfactual/i.test(legacySample.contextText),
        { guidedCap: legacySample.guidedCap, cf: legacySample.cfCount, experimental: legacySample.experimentalImages, proof: legacySample.proof, kind: legacySample.kind });
      record(size, 'legacy: layout invariants still hold without supplemental evidence',
        legacySample.journeyBar !== null && insideViewport(legacySample.journeyBar, legacySample.innerWidth, legacySample.innerHeight)
          && legacySample.footer !== null && insideViewport(legacySample.footer, legacySample.innerWidth, legacySample.innerHeight)
          && legacySample.deviceWindow !== null && legacySample.footer !== null && legacySample.deviceWindow.bottom <= legacySample.footer.top + TOLERANCE
          && legacySample.annotation !== null && legacySample.deviceWindow !== null
          && legacySample.annotation.right <= legacySample.deviceWindow.right + TOLERANCE
          && legacySample.horizontalOverflow === false,
        { journeyBar: legacySample.journeyBar, footer: legacySample.footer, deviceWindow: legacySample.deviceWindow, annotation: legacySample.annotation });
    }
  }

  // i. failed experiment at 1536x960
  console.log('failed-experiment example at 1536x960');
  await page.setViewportSize({ width: 1536, height: 960 });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.rail__tabs button[data-tab="run"]').click();
  const previousRun = await page.evaluate(() => window.__studio.state.runId);
  await page.locator('.fixture', { hasText: 'Failed experiment' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction((previous) => {
    const state = window.__studio.state;
    return state.runId && state.runId !== previous && state.report
      && ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0
      && state.model.order.includes('mobile');
  }, previousRun, { timeout: 240_000 });
  await sleep(1600);
  session.failedRunId = await page.evaluate(() => window.__studio.state.runId);
  const failedRun = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.seek(state.events.length - 1);
    const finding = state.report.findings.find((entry) => entry.selector === '#dup' && entry.property === 'height');
    studio.activateFinding(finding, finding.viewportId);
    state.activeViewportId = finding.viewportId;
    state.selectedKey = '#dup';
    state.selectedProperty = 'height';
    state.focusKey = '#dup';
    studio.renderAll();
    const ok = studio.startJourney();
    studio.pause();
    studio.goToBeat(5);
    await new Promise((resolve) => setTimeout(resolve, 700));
    return { ok, kind: studio.contextBeat()?.kind ?? null };
  });
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0
    && document.querySelector('.cf__panel[data-role="before"] img')?.naturalWidth > 0, null, { timeout: 20_000 });
  const failedSize = { width: 1536, height: 960 };
  await verifyBeatLayout(page, failedSize, 'failed-experiment', {
    scopePattern: /Representative element #dup at Mobile · tested once/,
  });
  const failed = await measure(page);
  record(failedSize, 'failed experiment: shown as not-achieved with 36px → 36px against a 40px expectation',
    failed.cf?.outcome === 'not-achieved' && failed.cf?.aligned === 'true'
      && /did not reach the expected value/.test(failed.contextText) === true
      && /was applied, but the value stayed at 36px instead of reaching 40px/.test(failed.contextText),
    { outcome: failed.cf?.outcome, aligned: failed.cf?.aligned, context: failed.contextText.slice(0, 300) });
  const identical = await page.evaluate(async () => {
    const load = async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    };
    const before = document.querySelector('.cf__panel[data-role="before"] img')?.getAttribute('src');
    const after = document.querySelector('.cf__panel[data-role="after"] img')?.getAttribute('src');
    const left = await load(before);
    const right = await load(after);
    let changed = 0;
    for (let index = 0; index < left.data.length; index += 4) {
      if (left.data[index] !== right.data[index] || left.data[index + 1] !== right.data[index + 1] || left.data[index + 2] !== right.data[index + 2]) changed += 1;
    }
    return { size: [left.width, left.height], changedPixels: changed };
  });
  record(failedSize, 'failed experiment: before and after pixels are identical (nothing fabricated)',
    identical.changedPixels === 0 && identical.size[0] > 0, identical);

  session.studioExit = { expected: studioStopExpected, code: child?.exitCode ?? null };
}

try {
  await main();
} catch (error) {
  session.error = String(error?.stack ?? error);
  console.error('runtime matrix failed to finish:', error);
} finally {
  if (browser) await browser.close().catch(() => {});
  await stopStudio();
  if (runsDir) await rm(runsDir, { recursive: true, force: true }).catch(() => {});
}

const sessionOk = Boolean(session.auditCompleted) && session.error === null
  && session.pageErrors.length === 0 && session.consoleErrors.length === 0 && session.failedRequests.length === 0
  && session.badResponses.length === 0;
const checksOk = checks.length > 0 && checks.every((check) => check.ok);
const report = {
  phase: '4.1.5',
  generatedAt: new Date().toISOString(),
  durationMs: Date.now() - STARTED_AT,
  note: 'Runtime verification matrix for supplemental evidence, measured in the running Studio at four window sizes; no vision model was used.',
  session,
  summary: {
    checks: checks.length,
    passed: checks.filter((check) => check.ok).length,
    failed: checks.filter((check) => !check.ok).length,
    failedChecks: checks.filter((check) => !check.ok).map((check) => `[${check.size}] ${check.name}`),
    checksOk,
    sessionOk,
  },
  checks,
};
if (!session.error && session.auditCompleted) {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'runtime-matrix.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\n${report.summary.passed}/${report.summary.checks} checks passed; checksOk=${checksOk} sessionOk=${sessionOk} (${elapsed()})`);
}
if (!checksOk || !sessionOk) {
  if (session.summary) console.log(JSON.stringify(report.summary, null, 2));
  process.exitCode = 1;
}
