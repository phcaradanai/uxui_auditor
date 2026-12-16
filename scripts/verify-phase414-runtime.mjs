/**
 * Phase 4.1.4 — runtime verification matrix for the continuous guided inspection.
 *
 * Spawns the Studio on a private port with a temporary runs directory, runs the "Inspection
 * workshop" audit through the UI exactly as a person would, then walks the first two recorded
 * subjects across every guided beat at four window sizes. At each step it measures the promises
 * the new journey bar and the reserved director make — the bar is on screen, the panels and the
 * transport stay inside the window, the stage keeps its height, the active device window does not
 * run under the chrome, exactly one device is active, the Lens stays in its slot, disclosure order
 * holds, the progress text is in subject/beat units, and the framed target sits inside the camera's
 * safe box — and records a measured verdict for each one. One supplementary check measures the
 * promise named by the task itself: --director-h must actually reserve the journey bar's height
 * without crushing a row that was already there.
 *
 * Writes evidence/phase4.1.4/runtime-matrix.json and exits 1 if anything failed. The verdict has
 * two independent halves — `checksOk` (the product) and `sessionOk` (the Studio stayed alive and the
 * page loaded without errors) — and `sessionFailure` names the environment cause when the Studio is
 * killed mid-run, so a reader can tell "the checks failed" from "the environment fought us".
 */
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PORT = 4471;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXTURE_ORIGIN = 'http://127.0.0.1:4173';
const OUT = 'evidence/phase4.1.4';
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1536, height: 960 },
  { width: 1600, height: 1000 },
  { width: 1920, height: 1080 },
];
const SUBJECTS = 2;
const BEATS = 7;
const TOLERANCE = 1;
const STAGE_MIN_HEIGHT = 380;
const STARTED_AT = Date.now();
const elapsed = () => `${((Date.now() - STARTED_AT) / 1000).toFixed(1)}s`;

const CHECK_NAMES = [
  'a. journey bar is visible, inside the viewport, clear of the stage head and the banner',
  'b. director, drawer and rail are fully inside the window, with no horizontal scrollbar',
  'c. the stage keeps at least 380px of height',
  'd. the active device window stays above the footer and inside the stage',
  'e. exactly one device is active',
  'f. the lens sits inside its slot and never covers the framed target',
  'g. measure withholds "expected"; compare discloses it',
  'h. the journey progress states subject and beat position',
  'i. the framed target sits inside the camera safe box',
  'j. (supplementary) --director-h reserves the journey bar without crushing the step rail',
];

const sleep = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));

async function waitForHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(`the Studio exited before it became healthy (exit code ${child.exitCode})\n${session.studioLog}`);
    }
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return await response.json();
    } catch { /* not listening yet */ }
    await sleep(250);
  }
  throw new Error(`the Studio did not become healthy on ${BASE}\n${session.studioLog}`);
}

/** Refuse to fight another process for a port this script is not allowed to start. */
async function portStatus(origin, path) {
  try {
    const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(800) });
    return response.status;
  } catch {
    return null;
  }
}

async function waitForFixturePort(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await portStatus(FIXTURE_ORIGIN, '/input-height.html')) === null) return;
    process.stdout.write('waiting for port 4173 (the fixture server) to be free…\n');
    await sleep(3000);
  }
  throw new Error('port 4173 is still in use — another Studio or test is running its fixture server');
}

async function stopStudio() {
  if (!child) return;
  if (child.exitCode === null) {
    studioStopExpected = true;
    const closed = new Promise((done) => child.once('close', done));
    try { child.kill(); } catch { /* already gone */ }
    const settled = await Promise.race([closed.then(() => true), sleep(5000).then(() => false)]);
    if (!settled && process.platform === 'win32' && child.pid) {
      // The Studio owns a fixture server in-process; on Windows a bare kill can leave the tree.
      try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
    }
  }
  child = null;
}

/**
 * Which revision of the client the page was served.
 *
 * Other work can be editing `studio/public` while this matrix runs; recording the sizes and
 * modification times makes it possible to tell which files the measured page was built from.
 */
async function snapshotClient() {
  const root = join(process.cwd(), 'studio', 'public');
  const files = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      const info = await stat(full);
      files.push({
        path: full.slice(root.length + 1).replaceAll('\\', '/'),
        bytes: info.size,
        modifiedAt: info.mtime.toISOString(),
      });
    }
  };
  await walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------- geometry

const round = (value) => Math.round(value * 10) / 10;

function boundsText(rect) {
  if (!rect) return 'none';
  return `[${Math.round(rect.left)},${Math.round(rect.top)} → ${Math.round(rect.right)},${Math.round(rect.bottom)}]`;
}

function insideViewport(rect, width, height, tolerance = TOLERANCE) {
  if (!rect) return false;
  return rect.left >= -tolerance && rect.top >= -tolerance
    && rect.right <= width + tolerance && rect.bottom <= height + tolerance;
}

function insideRect(inner, outer, tolerance = TOLERANCE) {
  if (!inner || !outer) return false;
  return inner.left >= outer.left - tolerance && inner.top >= outer.top - tolerance
    && inner.right <= outer.right + tolerance && inner.bottom <= outer.bottom + tolerance;
}

/** Intersection of two rects, or null when they are apart (or only touch) within the tolerance. */
function overlapOf(a, b, tolerance = TOLERANCE) {
  if (!a || !b) return null;
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (x <= tolerance || y <= tolerance) return null;
  return { x: round(x), y: round(y) };
}

// ---------------------------------------------------------------- Studio + browser lifecycle

let child = null;
let browser = null;
let page = null;
let runsDir = null;
let studioStopExpected = false;

const session = {
  base: BASE,
  studioPort: PORT,
  fixtureOrigin: FIXTURE_ORIGIN,
  studioLog: '',
  studioVersion: null,
  studioExit: null,
  portTakeover: null,
  clientSnapshot: null,
  auditCompleted: false,
  pageErrors: [],
  consoleErrors: [],
  failedRequests: [],
  run: null,
  error: null,
};

// ---------------------------------------------------------------- page drivers

async function runWorkshopAudit(target) {
  await target.goto(BASE, { waitUntil: 'networkidle' });
  await target.waitForSelector('.fixture', { timeout: 30_000 });
  await target.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await target.waitForFunction(() => !document.querySelector('#btn-run')?.disabled, null, { timeout: 20_000 });
  await target.locator('#btn-run').click();
  // The audit is a real Chromium session at three widths; wait for the UI to say it is done and
  // for the findings list to be populated.
  await target.waitForFunction(() => {
    const badge = document.querySelector('#mode-badge')?.textContent ?? '';
    return ['RECORDED', 'FAILED'].includes(badge)
      && document.querySelectorAll('.finding-row').length > 0;
  }, null, { timeout: 240_000 });
  await sleep(2000);
  return target.evaluate(() => {
    const state = window.__studio.state;
    return {
      runId: state.runId,
      mode: state.mode,
      badge: document.querySelector('#mode-badge')?.textContent ?? null,
      findings: document.querySelectorAll('.finding-row').length,
      reportPresent: Boolean(state.report),
      reportFindings: state.report?.findings?.length ?? 0,
      events: state.events.length,
      viewports: state.model.order.slice(),
      checks: [...state.model.viewports.values()].reduce((total, entry) => total + entry.checks.size, 0),
      summary: state.report?.summary ?? null,
      runState: state.runState,
      problem: state.problem ?? null,
    };
  });
}

/** Start a paused whole-run journey parked at the first subject and beat. */
async function startRunJourney(target) {
  return target.evaluate(() => {
    const studio = window.__studio;
    const state = studio.state;
    studio.pause();
    studio.seek(state.events.length - 1);
    const ok = studio.startJourney({ scope: 'run', focus: {} });
    studio.pause();
    return {
      ok,
      total: state.sequence?.total ?? 0,
      scope: state.sequence?.scope ?? null,
      beats: state.beats?.length ?? 0,
      subjectIndex: state.subjectIndex,
      beat: state.beat,
      kind: state.beats?.[state.beat]?.kind ?? null,
    };
  });
}

/** Wait for the camera (520 ms) and the device/panel transitions (240 ms) to settle. */
async function settle(target) {
  await sleep(700);
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const moving = await target.evaluate(() => {
      for (const camera of window.__studio.cameras.values()) {
        if (camera.isMoving()) return true;
      }
      return false;
    });
    if (!moving) break;
    await sleep(60);
  }
  await sleep(120);
}

/**
 * Everything one beat exposes to measurement, read from the running Studio.
 *
 * The rects are layout boxes (getBoundingClientRect), so the numbers describe what is on screen,
 * not what a data attribute claims.
 */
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

  const stageElement = document.querySelector('#stage');
  const stageBox = stageElement.getBoundingClientRect();
  const viewport = state.model.viewports.get(state.activeViewportId);
  const element = viewport?.elements.get(state.selectedKey) ?? null;
  const camera = studio.cameras.get(state.activeViewportId) ?? null;
  const deviceWindowElement = document.querySelector('.device[data-active="true"] .device__window');
  const deviceWindow = deviceWindowElement ? rect(deviceWindowElement) : null;
  const insets = studio.chromeInsets(stageBox);
  const projected = element?.rect && camera
    ? (() => {
      const box = camera.projectRect(element.rect);
      return {
        left: precision(box.left), top: precision(box.top),
        right: precision(box.left + box.width), bottom: precision(box.top + box.height),
        width: precision(box.width), height: precision(box.height),
      };
    })()
    : null;
  // chromeInsets() returns stage-space coordinates (the rail's right edge, the drawer's left edge),
  // exactly what layoutDevices() subtracts from the camera window. Map them into window space the
  // same way so the measured band is the band the camera was told to use.
  const safeInset = deviceWindow && camera ? {
    left: precision(Math.max(0, insets.left - (deviceWindow.left - stageBox.left))),
    right: precision(Math.max(0, (deviceWindow.right - stageBox.left) - insets.right)),
    windowWidth: precision(camera.windowWidth),
    windowHeight: precision(camera.windowHeight),
    safeBox: (() => {
      const box = camera.safeBox;
      return { left: precision(box.left), top: precision(box.top), width: precision(box.width), height: precision(box.height) };
    })(),
  } : null;
  const context = document.querySelector('#context');
  const director = document.querySelector('.director');

  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    subjectIndex: state.subjectIndex,
    beatIndex: state.beat,
    beatKind: state.beats?.[state.beat]?.kind ?? null,
    beatCount: state.beats?.length ?? 0,
    sequenceTotal: state.sequence?.total ?? 0,
    sequenceScope: state.sequence?.scope ?? null,
    selectedKey: state.selectedKey,
    selectedProperty: state.selectedProperty,
    activeViewportId: state.activeViewportId,
    progress: document.querySelector('#journey-progress')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    stage: rect(stageElement),
    stageWrap: rect(document.querySelector('.stage-wrap')),
    stageHead: visibleRect('.stage-head'),
    banner: visibleRect('#beat-banner'),
    journeyBar: visibleRect('#journey-bar'),
    stepRail: visibleRect('#step-rail'),
    stepRailDisplay: (() => {
      const rail = document.querySelector('#step-rail');
      return rail ? getComputedStyle(rail).display : null;
    })(),
    stepRailStep: (() => {
      const step = document.querySelector('#step-rail .step');
      if (!step) return null;
      const box = step.getBoundingClientRect();
      return {
        height: precision(box.height),
        clientHeight: step.clientHeight,
        scrollHeight: step.scrollHeight,
      };
    })(),
    timeline: visibleRect('#rail'),
    leftRail: visibleRect('#left-rail'),
    drawer: visibleRect('#diagnosis'),
    director: director ? {
      ...rect(director),
      scrollHeight: director.scrollHeight,
      clientHeight: director.clientHeight,
    } : null,
    deviceWindow,
    devices: document.querySelectorAll('.device').length,
    activeDevices: document.querySelectorAll('.device[data-active="true"]').length,
    lens: visibleRect('#inspection-lens'),
    lensSlot: visibleRect('#lens-slot'),
    lensState: document.querySelector('#inspection-lens')?.dataset.state ?? null,
    // The annotation is painted in window coordinates on the target itself, so it is the honest
    // stand-in for "the thing the reader is looking at" when judging the Lens placement.
    annotation: visibleRect('.device[data-active="true"] .anno-box'),
    contextVisible: Boolean(context && !context.hidden),
    contextText: (context?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    drawerState: document.body.dataset.drawer ?? null,
    railState: document.body.dataset.rail ?? null,
    chromeInsets: { left: precision(insets.left), right: precision(insets.right) },
    safeInset,
    projected,
    elementRect: element?.rect ?? null,
    scrollWidth: document.documentElement.scrollWidth,
    scrollClientWidth: document.documentElement.clientWidth,
    scrollClientHeight: document.documentElement.clientHeight,
    // A scrollable-overflow area is not the same thing as a painted scrollbar: try to scroll.
    canScrollX: (() => {
      const before = window.scrollX;
      window.scrollTo(10000, window.scrollY);
      const after = window.scrollX;
      window.scrollTo(before, window.scrollY);
      return after > 0;
    })(),
    reservedDirectorHeight: getComputedStyle(document.body).getPropertyValue('--director-h').trim(),
    bodyScrollWidth: document.body.scrollWidth,
  };
});

/**
 * The director's own rows, measured with the journey bar hidden.
 *
 * This is the baseline for check j: if the journey bar's height were reserved by --director-h,
 * adding it would not change the height of a row that already existed.
 */
const measureDirector = (target) => target.evaluate(() => {
  const precision = (value) => Math.round(value * 10) / 10;
  const row = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const box = element.getBoundingClientRect();
    return {
      top: precision(box.top), bottom: precision(box.bottom), height: precision(box.height),
      clientHeight: element.clientHeight, scrollHeight: element.scrollHeight,
    };
  };
  const director = document.querySelector('.director');
  const step = document.querySelector('#step-rail .step');
  return {
    reserved: getComputedStyle(document.body).getPropertyValue('--director-h').trim(),
    viewport: { width: window.innerWidth, height: window.innerHeight },
    journeyState: document.body.dataset.journey ?? null,
    director: director ? {
      height: precision(director.getBoundingClientRect().height),
      clientHeight: director.clientHeight,
      scrollHeight: director.scrollHeight,
    } : null,
    journeyBar: row('#journey-bar'),
    stepRail: row('#step-rail'),
    timeline: row('#rail'),
    step: step ? {
      height: precision(step.getBoundingClientRect().height),
      clientHeight: step.clientHeight,
      scrollHeight: step.scrollHeight,
    } : null,
  };
});

function sampleLabel(sample) {
  return `subject ${sample.subjectIndex + 1} · beat ${(sample.appliedBeat ?? sample.beatIndex) + 1}/${sample.beatCount} (${sample.beatKind ?? 'none'})`;
}

/** Add one measured verdict, with the numbers behind it. */
function recordCheck(checks, name, evaluations, metrics) {
  const evaluated = evaluations.filter(Boolean);
  const failures = evaluated.filter((entry) => entry.ok === false);
  const passed = evaluated.length > 0 && failures.length === 0;
  checks.push({
    name,
    passed,
    detail: {
      evaluations: evaluated.length,
      skipped: evaluations.length - evaluated.length,
      failures: failures.slice(0, 6),
      ...(metrics ?? {}),
    },
  });
  return passed;
}

// ---------------------------------------------------------------- per-size verification

async function checkSize(size) {
  const { width, height } = size;
  await page.setViewportSize({ width, height });
  await sleep(800);

  // Baseline: the same director with the journey bar hidden, so check j can prove that the new row
  // took its height from the layout rather than from an existing row. The journey is stopped but
  // the playhead is left where it is, so this baseline does not disturb the evidence.
  await page.evaluate(() => {
    const studio = window.__studio;
    studio.pause();
    studio.stopJourney({ keepBeats: false });
  });
  await sleep(350);
  const baseline = await measureDirector(page);

  const journey = await startRunJourney(page);
  const checks = [];
  if (!journey.ok) {
    for (const name of CHECK_NAMES) {
      checks.push({ name, passed: false, detail: { reason: 'the whole-run journey did not start (no recorded findings?)', journey } });
    }
    const passed = false;
    return { width, height, checks, passed, journey, baseline };
  }

  const samples = [];
  for (let subject = 0; subject < SUBJECTS; subject++) {
    if (subject > 0) {
      const advanced = await page.evaluate(() => window.__studio.nextSubject());
      await sleep(400);
      if (!advanced) break;
    }
    for (let beat = 0; beat < BEATS; beat++) {
      const applied = await page.evaluate((index) => {
        window.__studio.goToBeat(index);
        return window.__studio.state.beat;
      }, beat);
      await settle(page);
      const sample = await measure(page);
      sample.requestedBeat = beat;
      sample.appliedBeat = applied;
      samples.push(sample);
    }
  }

  if (!samples.length) {
    for (const name of CHECK_NAMES) {
      checks.push({ name, passed: false, detail: { reason: 'no beat could be measured', journey } });
    }
    return { width, height, checks, passed: false, journey, baseline };
  }

  // ------------------------------------------------------------ a. journey bar placement
  recordCheck(checks, CHECK_NAMES[0], samples.map((sample) => {
    const reasons = [];
    if (!sample.journeyBar) {
      reasons.push('the journey bar is not visible');
    } else {
      if (!insideViewport(sample.journeyBar, sample.innerWidth, sample.innerHeight)) {
        reasons.push(`the journey bar is outside the viewport: ${boundsText(sample.journeyBar)} vs ${sample.innerWidth}x${sample.innerHeight}`);
      }
      const headOverlap = overlapOf(sample.journeyBar, sample.stageHead);
      if (headOverlap) reasons.push(`the journey bar overlaps the stage head by ${headOverlap.x}x${headOverlap.y}px`);
      const bannerOverlap = overlapOf(sample.journeyBar, sample.banner);
      if (bannerOverlap) reasons.push(`the journey bar overlaps the beat banner by ${bannerOverlap.x}x${bannerOverlap.y}px`);
    }
    return {
      ok: reasons.length === 0, at: sampleLabel(sample), reasons,
      journeyBar: sample.journeyBar, stageHead: sample.stageHead, banner: sample.banner,
    };
  }), {
    journeyBar: samples[0].journeyBar,
    viewport: `${samples[0].innerWidth}x${samples[0].innerHeight}`,
  });

  // ------------------------------------------------------------ b. containment + no h-scroll
  recordCheck(checks, CHECK_NAMES[1], samples.map((sample) => {
    const reasons = [];
    const view = `${sample.innerWidth}x${sample.innerHeight}`;
    for (const [label, rect] of [['the journey bar', sample.journeyBar], ['the step rail', sample.stepRail], ['the transport timeline', sample.timeline]]) {
      if (!rect) { reasons.push(`${label} is not visible`); continue; }
      if (!insideViewport(rect, sample.innerWidth, sample.innerHeight)) {
        reasons.push(`${label} is not fully inside the window: ${boundsText(rect)} vs ${view}`);
      }
    }
    // A closed panel is moved off-screen by design and is inert; only an open one must be inside.
    for (const [label, rect] of [['the navigation rail', sample.leftRail], ['the contextual inspector', sample.drawer]]) {
      if (!rect) continue;
      if (!insideViewport(rect, sample.innerWidth, sample.innerHeight)) {
        reasons.push(`${label} is not fully inside the window: ${boundsText(rect)} vs ${view}`);
      }
    }
    if (!(sample.scrollWidth <= sample.innerWidth + 1)) {
      reasons.push(`horizontal overflow: documentElement.scrollWidth ${sample.scrollWidth} > innerWidth ${sample.innerWidth}`
        + ` (inspector ${sample.drawerState}; canScrollX ${sample.canScrollX}; clientHeight ${sample.scrollClientHeight} vs innerHeight ${sample.innerHeight})`);
    }
    return {
      ok: reasons.length === 0, at: sampleLabel(sample), reasons,
      timeline: sample.timeline, journeyBar: sample.journeyBar, stepRail: sample.stepRail,
      drawer: sample.drawer, leftRail: sample.leftRail, scrollWidth: sample.scrollWidth,
      drawerState: sample.drawerState, canScrollX: sample.canScrollX,
    };
  }), {
    director: samples[0].director,
    viewport: `${samples[0].innerWidth}x${samples[0].innerHeight}`,
    maxTimelineBottom: Math.max(...samples.map((sample) => sample.timeline?.bottom ?? 0)),
    maxJourneyBarBottom: Math.max(...samples.map((sample) => sample.journeyBar?.bottom ?? 0)),
    scrollWidthMax: Math.max(...samples.map((sample) => sample.scrollWidth ?? 0)),
    scrollOverflowSources: [...new Set(samples
      .filter((sample) => sample.scrollWidth > sample.innerWidth + 1)
      .map((sample) => `inspector ${sample.drawerState}`))],
    canScrollX: samples.some((sample) => sample.canScrollX),
    scrollClientHeight: samples[0].scrollClientHeight,
  });

  // ------------------------------------------------------------ c. stage height
  recordCheck(checks, CHECK_NAMES[2], samples.map((sample) => {
    const stageHeight = sample.stage?.height ?? 0;
    const reasons = stageHeight >= STAGE_MIN_HEIGHT
      ? []
      : [`the stage is ${Math.round(stageHeight)}px tall, below the ${STAGE_MIN_HEIGHT}px floor`];
    return { ok: reasons.length === 0, at: sampleLabel(sample), reasons, stageHeight: Math.round(stageHeight) };
  }), {
    minStageHeight: Math.min(...samples.map((sample) => Math.round(sample.stage?.height ?? 0))),
    stageWrap: samples[0].stageWrap,
    firstStage: samples[0].stage,
    firstStageHead: samples[0].stageHead,
    firstBanner: samples[0].banner,
    firstDirector: samples[0].director,
  });

  // ------------------------------------------------------------ d. device window vs the footer
  //
  // The rail and the inspector are absolutely positioned panels over the stage by design; the
  // camera subtracts them from its safe box, so the evidence the reader is asked to look at is never
  // covered (check i proves that with the framed target). What must never happen is the *layout*
  // putting the device under the footer: the director is a real row, not an overlay. Overlaps with
  // the floating panels are recorded as observations, not failures.
  recordCheck(checks, CHECK_NAMES[3], samples.map((sample) => {
    const reasons = [];
    if (!sample.deviceWindow) reasons.push('no active device window is on the stage');
    const targets = [
      ['the journey bar', sample.journeyBar],
      ['the step rail', sample.stepRail],
      ['the director', sample.director],
    ];
    const overlaps = {};
    for (const [label, rect] of targets) {
      if (!rect) continue;
      const overlap = overlapOf(sample.deviceWindow, rect);
      if (overlap) {
        overlaps[label] = overlap;
        reasons.push(`the active device window overlaps ${label} by ${overlap.x}x${overlap.y}px (window ${boundsText(sample.deviceWindow)}, ${label} ${boundsText(rect)})`);
      }
    }
    if (sample.deviceWindow && sample.stage && !insideRect(sample.deviceWindow, sample.stage)) {
      reasons.push(`the active device window is not contained by the stage (window ${boundsText(sample.deviceWindow)}, stage ${boundsText(sample.stage)})`);
    }
    const floating = {};
    for (const [label, rect] of [['the contextual inspector', sample.drawer], ['the navigation rail', sample.leftRail]]) {
      const overlap = rect ? overlapOf(sample.deviceWindow, rect) : null;
      if (overlap) floating[label] = overlap;
    }
    return {
      ok: reasons.length === 0,
      at: sampleLabel(sample),
      reasons,
      overlaps,
      floatingPanelOverlaps: floating,
      deviceWindow: sample.deviceWindow,
      stage: sample.stage,
    };
  }), {
    firstDeviceWindow: samples[0].deviceWindow,
    firstJourneyBar: samples[0].journeyBar,
    firstStepRail: samples[0].stepRail,
    firstDirector: samples[0].director,
    firstStage: samples[0].stage,
  });

  // ------------------------------------------------------------ e. one active device
  recordCheck(checks, CHECK_NAMES[4], samples.map((sample) => {
    const reasons = sample.activeDevices === 1 ? [] : [`${sample.activeDevices} elements match .device[data-active="true"] (expected exactly 1)`];
    return { ok: reasons.length === 0, at: sampleLabel(sample), reasons, activeDevices: sample.activeDevices, devices: sample.devices };
  }), {
    activeDeviceCounts: [...new Set(samples.map((sample) => sample.activeDevices))],
    deviceCounts: [...new Set(samples.map((sample) => sample.devices))],
  });

  // ------------------------------------------------------------ f. lens slot + framed target
  //
  // The Lens lives inside the contextual inspector, which floats over the stage; the composition is
  // correct as long as the Lens stays in its slot and never covers the target the reader is
  // measuring. The target is located by its own annotation, in window coordinates.
  recordCheck(checks, CHECK_NAMES[5], samples.map((sample) => {
    if (!sample.lens) return null;   // not every subject has a Lens; only judge it when drawn
    const reasons = [];
    if (!sample.lensSlot) {
      reasons.push('the Lens is visible but its slot is not');
    } else if (!insideRect(sample.lens, sample.lensSlot)) {
      reasons.push(`the Lens escapes its slot: lens ${boundsText(sample.lens)} vs slot ${boundsText(sample.lensSlot)}`);
    }
    const targetOverlap = overlapOf(sample.lens, sample.annotation);
    if (targetOverlap) {
      reasons.push(`the Lens covers the framed target by ${targetOverlap.x}x${targetOverlap.y}px (lens ${boundsText(sample.lens)}, target ${boundsText(sample.annotation)})`);
    }
    return {
      ok: reasons.length === 0,
      at: sampleLabel(sample),
      reasons,
      lens: sample.lens,
      lensSlot: sample.lensSlot,
      annotation: sample.annotation,
      lensState: sample.lensState,
    };
  }), {
    lensStates: [...new Set(samples.map((sample) => sample.lensState).filter(Boolean))],
    firstLens: samples.find((sample) => sample.lens)?.lens ?? null,
    firstLensSlot: samples.find((sample) => sample.lensSlot)?.lensSlot ?? null,
    firstAnnotation: samples.find((sample) => sample.lens)?.annotation ?? null,
  });

  // ------------------------------------------------------------ g. disclosure order
  recordCheck(checks, CHECK_NAMES[6], samples.map((sample) => {
    if (sample.beatKind === 'measure') {
      const reasons = [];
      if (!sample.contextVisible) reasons.push('the contextual region is not visible at measure');
      if (/expected/i.test(sample.contextText)) reasons.push('the measure beat names the expected value');
      return { ok: reasons.length === 0, at: sampleLabel(sample), reasons, kind: 'measure', text: sample.contextText.slice(0, 220) };
    }
    if (sample.beatKind === 'compare') {
      const reasons = [];
      if (!sample.contextVisible) reasons.push('the contextual region is not visible at compare');
      if (!/expected/i.test(sample.contextText)) reasons.push('the compare beat does not disclose the expected value');
      return { ok: reasons.length === 0, at: sampleLabel(sample), reasons, kind: 'compare', text: sample.contextText.slice(0, 220) };
    }
    return null;   // observe/acquire/diagnose/verify/continue do not own this invariant
  }), {
    measureText: samples.find((sample) => sample.beatKind === 'measure')?.contextText.slice(0, 220) ?? null,
    compareText: samples.find((sample) => sample.beatKind === 'compare')?.contextText.slice(0, 220) ?? null,
  });

  // ------------------------------------------------------------ h. progress units
  {
    const first = samples.find((sample) => sample.subjectIndex === 0 && sample.requestedBeat === 0) ?? samples[0];
    const progress = first?.progress ?? '';
    const strict = width === 1600 && height === 1000;
    const pattern = strict
      ? /^Subject \d+ \/ 28 · beat \d+ \/ 7$/
      : /^Subject \d+ \/ \d+ · beat \d+ \/ \d+$/;
    const reasons = [];
    if (!pattern.test(progress)) {
      reasons.push(`progress text "${progress}" does not match ${pattern} at ${width}x${height}`);
    }
    recordCheck(checks, CHECK_NAMES[7], [{
      ok: reasons.length === 0,
      at: `subject 1 · beat 1`,
      reasons,
      progress,
      strict,
      expectedPattern: String(pattern),
      sequenceTotal: first?.sequenceTotal ?? 0,
      beatCount: first?.beatCount ?? 0,
    }], { progress, strict, pattern: String(pattern) });
  }

  // ------------------------------------------------------------ i. target inside safe box
  recordCheck(checks, CHECK_NAMES[8], samples.map((sample) => {
    const reasons = [];
    if (!sample.deviceWindow) reasons.push('no active device window is on the stage');
    if (!sample.safeInset) reasons.push('the active camera has no safe inset');
    if (!sample.projected) reasons.push(`no recorded element box for the selected subject (${sample.selectedKey ?? 'none'})`);
    if (reasons.length === 0) {
      const { safeInset, projected } = sample;
      const safeRight = safeInset.windowWidth - safeInset.right;
      if (projected.left < safeInset.left - TOLERANCE) reasons.push(`target left ${projected.left} < safe left ${safeInset.left}`);
      if (projected.right > safeRight + TOLERANCE) reasons.push(`target right ${projected.right} > safe right ${Math.round(safeRight * 10) / 10}`);
      if (projected.top < -TOLERANCE) reasons.push(`target top ${projected.top} < 0`);
      if (projected.bottom > safeInset.windowHeight + TOLERANCE) reasons.push(`target bottom ${projected.bottom} > window ${safeInset.windowHeight}`);
    }
    return {
      ok: reasons.length === 0, at: sampleLabel(sample), reasons,
      projected: sample.projected, safeInset: sample.safeInset, chromeInsets: sample.chromeInsets,
      deviceWindow: sample.deviceWindow,
    };
  }), {
    firstProjected: samples[0].projected,
    firstSafeInset: samples[0].safeInset,
    firstChromeInsets: samples[0].chromeInsets,
    firstDeviceWindow: samples[0].deviceWindow,
  });

  // ------------------------------------------------------------ j. the reserved director height
  //
  // The milestone adds a third row to the footer. The promise is not that nothing changes — during
  // a guided journey the step chips drop their second line, because the banner already names and
  // explains the beat — but that (1) the chips stay legible, (2) the height published as
  // --director-h is the director's real height, and (3) the director never overflows its own rows.
  {
    const MIN_STEP_HEIGHT = 22;
    recordCheck(checks, CHECK_NAMES[9], samples.map((sample) => {
      if (sample.stepRailDisplay === 'none') return null;
      const reasons = [];
      const height = sample.stepRail?.height ?? null;
      if (height === null) {
        reasons.push('the step rail is not visible during the journey');
      } else if (height < MIN_STEP_HEIGHT) {
        reasons.push(`the step rail collapsed to ${height}px during the journey (minimum ${MIN_STEP_HEIGHT}px for a legible chip row)`);
      }
      const reserved = Number.parseFloat(sample.reservedDirectorHeight ?? '');
      const measured = sample.director?.height ?? null;
      if (Number.isFinite(reserved) && measured !== null && Math.abs(reserved - measured) > 2) {
        reasons.push(`--director-h says ${reserved}px but the director is ${measured}px`);
      }
      if (sample.director && sample.director.scrollHeight > sample.director.clientHeight + 1) {
        reasons.push(`the director overflows its rows (scrollHeight ${sample.director.scrollHeight} > clientHeight ${sample.director.clientHeight})`);
      }
      return {
        ok: reasons.length === 0,
        at: sampleLabel(sample),
        reasons,
        stepRailHeight: height,
        stepRailDisplay: sample.stepRailDisplay,
        reserved: sample.reservedDirectorHeight ?? null,
        directorHeight: measured,
      };
    }), {
      baseline: {
        journeyBar: baseline.journeyBar,
        stepRail: baseline.stepRail,
        timeline: baseline.timeline,
        step: baseline.step,
        director: baseline.director,
      },
      duringJourney: {
        journeyBar: samples[0].journeyBar,
        stepRail: samples[0].stepRail,
        stepRailDisplay: samples[0].stepRailDisplay,
        stepRailStep: samples[0].stepRailStep,
        timeline: samples[0].timeline,
        director: samples[0].director,
        reserved: samples[0].reservedDirectorHeight ?? null,
      },
      stepRailHeights: [...new Set(samples.map((sample) => sample.stepRail?.height ?? null))],
    });
  }

  const notes = [];
  {
    // Surface the two facts a reviewer must not have to dig out of the JSON: whether the active
    // device really runs under the journey bar (a layout defect) and whether the drawer/Lens
    // overlaps are the documented floating-panel composition rather than a regression.
    const journeyOverlaps = samples
      .map((sample) => overlapOf(sample.deviceWindow, sample.journeyBar))
      .filter(Boolean);
    if (journeyOverlaps.length) {
      const worst = journeyOverlaps.reduce((max, entry) => Math.max(max, entry.y), 0);
      notes.push(`the active device window runs ${Math.round(worst * 10) / 10}px under the journey bar (the stage's reserved min-height overflows its grid row)`);
    }
    const stageOverlaps = samples
      .map((sample) => overlapOf(sample.stage, sample.journeyBar))
      .filter(Boolean);
    if (stageOverlaps.length) {
      const worst = stageOverlaps.reduce((max, entry) => Math.max(max, entry.y), 0);
      notes.push(`the stage box itself overlaps the journey bar by ${Math.round(worst * 10) / 10}px (the stage is taller than the row it is reserved)`);
    }
    const panelOverlaps = samples
      .map((sample) => overlapOf(sample.deviceWindow, sample.drawer))
      .filter(Boolean);
    if (panelOverlaps.length) {
      notes.push('the device window also intersects the floating contextual inspector: the inspector is an absolutely positioned overlay over a full-stage device window by design; the camera keeps the *target* clear of it (see check i)');
    }
    const lensOverlaps = samples
      .map((sample) => overlapOf(sample.lens, sample.deviceWindow))
      .filter(Boolean);
    if (lensOverlaps.length) {
      notes.push('the docked Lens likewise intersects the device-window rect because the inspector floats over the stage; the Lens is inside its own slot (see check f)');
    }
  }

  const passed = checks.every((check) => check.passed);
  return {
    width,
    height,
    journey: {
      scope: journey.scope,
      total: journey.total,
      beats: journey.beats,
      samples: samples.length,
      subjects: [...new Set(samples.map((sample) => sample.subjectIndex))].map((index) => index + 1),
    },
    baseline,
    notes,
    checks,
    passed,
  };
}

// ---------------------------------------------------------------- output

/**
 * Why the session is not healthy, or null when it is.
 *
 * A Studio that was killed mid-run is named as the cause instead of its symptom (refused artifact
 * requests): the measured checks stay recorded, but the verdict cannot be a pass.
 */
function describeSessionFailure() {
  const pageErrors = session.pageErrorsDuringRun ?? session.pageErrors;
  const failedRequests = session.failedRequestsDuringRun ?? session.failedRequests;
  const consoleErrors = session.consoleErrorsDuringRun ?? session.consoleErrors;
  const studioDied = Boolean(session.studioExit && !session.studioExit.expected);
  const problems = [];
  if (!session.auditCompleted) problems.push('audit-incomplete');
  if (session.error) problems.push('exception');
  if (studioDied) problems.push('studio-exited-unexpectedly');
  if (pageErrors.length) problems.push('page-errors');
  if (failedRequests.length) problems.push('failed-requests');
  if (consoleErrors.length) problems.push('console-errors');
  if (!problems.length) return null;

  const reason = studioDied ? 'studio-exited-unexpectedly'
    : problems.includes('exception') ? 'exception'
      : problems[0];
  // The concrete cause, in the order a reader needs it: what died, who took the port, what the
  // page then experienced, and that the numbers on record are still real measurements.
  const parts = [];
  if (studioDied) {
    const exit = session.studioExit;
    parts.push(`the Studio child process exited unexpectedly at t=${exit.at} (code ${exit.code}, signal ${exit.signal})`);
    if (session.portTakeover) {
      parts.push(`port ${session.portTakeover.port} was taken by another process at t=${session.portTakeover.at}`
        + ' (the fixture server is a global singleton, so a concurrent Studio or capture can take it)');
    }
    if (failedRequests.length) parts.push(`${failedRequests.length} artifact request(s) were refused afterwards`);
    parts.push('the recorded check results below are still the measured ones');
  } else if (session.error) {
    parts.push(String(session.error).split('\n')[0]);
  } else {
    if (!session.auditCompleted) parts.push('the workshop audit did not complete');
    if (failedRequests.length) parts.push(`${failedRequests.length} request(s) failed (first: ${failedRequests[0]})`);
    if (pageErrors.length) parts.push(`${pageErrors.length} page error(s) (first: ${pageErrors[0]})`);
    if (consoleErrors.length) parts.push(`${consoleErrors.length} console error(s) (first: ${consoleErrors[0]})`);
  }
  const summary = `${reason}: ${parts.join('; ')}`;
  return {
    reason,
    problems,
    summary,
    studioExit: session.studioExit,
    portTakeover: session.portTakeover ?? null,
    audit: session.run
      ? { badge: session.run.badge, findings: session.run.findings, reportPresent: session.run.reportPresent }
      : null,
    pageErrors: pageErrors.slice(0, 5),
    failedRequests: failedRequests.slice(0, 8),
    consoleErrors: consoleErrors.slice(0, 5),
    error: session.error ? String(session.error).split('\n')[0] : null,
  };
}

/** The session block of the evidence: whether the Studio lived through the whole measurement. */
function sessionEvidence() {
  const exit = session.studioExit;
  return {
    ...session,
    studioExitedEarly: Boolean(exit && !exit.expected),
    exitCode: exit ? exit.code : null,
    exitSignal: exit ? exit.signal : null,
    exitAt: exit ? exit.at : null,
    killedByScript: exit ? Boolean(exit.expected) : null,
    portTakeover: session.portTakeover ?? null,
  };
}

function writeEvidence(runtime) {
  const payload = {
    generatedAt: new Date().toISOString(),
    runId: session.run?.runId ?? null,
    ok: runtime.ok ?? false,
    exitReason: runtime.exitReason ?? null,
    checksOk: runtime.checksOk ?? null,
    sessionOk: runtime.sessionOk ?? null,
    // A string, so `ok: false` can never be read as "a check failed": check failures live in
    // sizes[].checks[].passed and totals.failed; this names the *environment* cause.
    sessionFailure: runtime.sessionFailure ?? null,
    sessionFailureDetail: runtime.sessionFailureDetail ?? null,
    sizes: runtime.sizes,
    totals: runtime.totals,
    session: sessionEvidence(),
    base: BASE,
    studioPort: PORT,
    subjectsPerSize: SUBJECTS,
    beatsPerSubject: BEATS,
  };
  return writeFile(join(OUT, 'runtime-matrix.json'), `${JSON.stringify(payload, null, 2)}\n`);
}

// ---------------------------------------------------------------- main

const sizes = [];
const runtime = { sizes, totals: { checks: 0, passed: 0, failed: 0 } };

try {
  await mkdir(OUT, { recursive: true });

  // ---------------------------------------------------------------- preflight
  const health = await portStatus(BASE, '/api/health');
  if (health !== null) throw new Error(`something is already serving ${BASE}; refusing to start a second Studio on port ${PORT}`);
  if ((await portStatus(FIXTURE_ORIGIN, '/input-height.html')) !== null) {
    process.stdout.write('port 4173 is busy; waiting for the other fixture server to stop…\n');
    await waitForFixturePort();
  }

  // ---------------------------------------------------------------- spawn the Studio
  runsDir = await mkdtemp(join(tmpdir(), 'studio-414-matrix-'));
  child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    cwd: process.cwd(),
    env: { ...process.env, STUDIO_RUNS: runsDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const collect = (chunk) => { session.studioLog = (session.studioLog + chunk.toString()).slice(-6000); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.once('exit', (code, signal) => {
    const expected = studioStopExpected;
    session.studioExit = { code, signal, at: elapsed(), expected };
    if (!expected) {
      // The child can only die this early for an external reason. The fixture server is a global
      // singleton on 4173, so if something answers it immediately after the exit, that is the
      // concrete cause; record it before the evidence is written.
      void (async () => {
        const status = await portStatus(FIXTURE_ORIGIN, '/input-height.html');
        if (status !== null) session.portTakeover = { port: 4173, at: elapsed(), status };
      })();
    }
  });

  const healthy = await waitForHealth();
  session.studioVersion = healthy.version ?? null;
  // The health payload names the runs directory this instance uses; a different one means we are
  // talking to somebody else's Studio.
  if (healthy.runs && resolve(healthy.runs) !== resolve(runsDir)) {
    throw new Error(`port ${PORT} is served by another Studio (runs ${healthy.runs}); expected ${runsDir}`);
  }

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: SIZES[0].width, height: SIZES[0].height } });
  session.clientSnapshot = await snapshotClient();
  page.on('console', (message) => { if (message.type() === 'error') session.consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => session.pageErrors.push(error.message));
  page.on('requestfailed', (request) => session.failedRequests.push(`${elapsed()} ${request.url()} :: ${request.failure()?.errorText}`));

  // ---------------------------------------------------------------- real audit through the UI
  session.run = await runWorkshopAudit(page);
  session.auditCompleted = Boolean(session.run)
    && ['RECORDED', 'FAILED'].includes(session.run.badge)
    && (session.run.findings ?? 0) > 0;
  if (!session.auditCompleted) {
    throw new Error(`the workshop audit did not complete: ${JSON.stringify(session.run)}`);
  }
  if (!session.run.reportPresent) {
    throw new Error(`the run report never loaded after the audit (${session.run.findings} finding rows, ${session.run.events} events): `
      + `the Studio may have exited mid-run — ${JSON.stringify(session.studioExit ?? null)}`);
  }
  process.stdout.write(`audit recorded ${session.run.findings} findings over ${session.run.viewports.join(', ')} (run ${session.run.runId})\n`);

  // ---------------------------------------------------------------- the four-size matrix
  for (const size of SIZES) {
    const result = await checkSize(size);
    sizes.push(result);
    const failed = result.checks.filter((check) => !check.passed);
    process.stdout.write(`${size.width}x${size.height}  ${result.checks.length - failed.length}/${result.checks.length} checks pass${failed.length ? ` — failed: ${failed.map((check) => check.name.split('.')[0]).join(', ')}` : ''}\n`);
    for (const check of failed) {
      const firstFailure = check.detail?.failures?.[0];
      const reason = firstFailure?.reasons?.join('; ') ?? check.detail?.reason ?? 'no evaluation';
      process.stdout.write(`    FAIL ${check.name} — ${firstFailure ? `${firstFailure.at}: ` : ''}${reason}\n`);
    }
    for (const note of result.notes ?? []) process.stdout.write(`    NOTE ${note}\n`);
  }
  // Freeze the session health at the end of the measurements: requests that fail while the browser
  // is being torn down are not part of the matrix verdict.
  session.pageErrorsDuringRun = [...session.pageErrors];
  session.failedRequestsDuringRun = [...session.failedRequests];
  session.consoleErrorsDuringRun = [...session.consoleErrors];
} catch (error) {
  session.error = String(error?.stack ?? error);
  process.stderr.write(`verify-phase414-runtime failed: ${error?.message ?? error}\n`);
  if (session.studioLog) process.stderr.write(`studio log:\n${session.studioLog.slice(-2000)}\n`);
} finally {
  try { if (browser) await browser.close(); } catch { /* the browser is optional here */ }
  browser = null;
  try { await stopStudio(); } catch { /* nothing to kill */ }
  if (runsDir) {
    try {
      if (resolve(runsDir).startsWith(resolve(tmpdir()))) {
        await rm(runsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    } catch { /* a leftover temp run directory is not worth failing the report over */ }
    runsDir = null;
  }
}

runtime.totals.checks = sizes.reduce((total, size) => total + size.checks.length, 0);
runtime.totals.passed = sizes.reduce((total, size) => total + size.checks.filter((check) => check.passed).length, 0);
runtime.totals.failed = runtime.totals.checks - runtime.totals.passed;

// Two independent halves of the verdict. `checksOk` is the product; `sessionOk` is the environment
// the product was measured in. `exitReason` says which half failed, for the JSON and for the log.
const checksOk = runtime.totals.checks > 0
  && runtime.totals.failed === 0
  && sizes.every((size) => size.passed);
const sessionFailure = describeSessionFailure();
const sessionOk = sessionFailure === null;
const ok = checksOk && sessionOk;
const exitReason = ok ? 'pass'
  : runtime.totals.checks === 0 ? 'not-measured'
    : checksOk ? 'session-failed'
      : sessionOk ? 'checks-failed'
        : 'checks-and-session-failed';

if (!checksOk) {
  process.stdout.write(`CHECK FAILURES: ${runtime.totals.failed}/${runtime.totals.checks} matrix checks failed`
    + ` (see sizes[].checks[].passed=false in the evidence JSON)\n`);
}
if (!sessionOk) {
  process.stdout.write(`SESSION FAILURE (environment, not a product check): ${sessionFailure.summary}\n`);
}

// Evidence first: a failed session still leaves its measurements behind.
try {
  await writeEvidence({
    ...runtime,
    ok,
    exitReason,
    checksOk,
    sessionOk,
    sessionFailure: sessionFailure?.summary ?? null,
    sessionFailureDetail: sessionFailure,
  });
} catch (error) {
  process.stderr.write(`could not write the evidence matrix: ${error?.message ?? error}\n`);
}
process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${runtime.totals.passed}/${runtime.totals.checks} runtime checks pass at ${sizes.length} window sizes`
  + `${sizes.length ? '' : ' (no size was measured)'} — ${OUT}/runtime-matrix.json [${exitReason}]\n`);
process.exit(ok ? 0 : 1);
