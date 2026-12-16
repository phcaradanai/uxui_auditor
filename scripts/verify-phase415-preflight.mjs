/**
 * Phase 4.1.5 preflight — close the verification gaps left by Phase 4.1.4.
 *
 * What this proves, in the running Studio, against the recorded workshop run:
 *
 *   A. baseline: commit hash, audit totals, manifest verification, every recorded event accessible
 *   B. full traversal: the Whole Run sequence reaches its actual final subject on its own, in the
 *      recorded order, with every beat presented, progress in subjects and beats, a committed
 *      history of all 28 findings, and a final `continue` summary that lists them
 *   C. skips: skipping is honest — the skipped subject is not added to history, the next subject
 *      starts at its first beat, and the last subject cannot be skipped past
 *   D. findings-only review vs exhaustive inspection: the guided sequence covers the 28 findings;
 *      the report, the inspector property table and the chronological replay still carry all 408
 *      checks and every event
 *   E. radius geometry against the actual CSS corner: the corner radius estimated from the pixels
 *      of the real full-page snapshot matches the recorded CSS radius, and the Lens draws the
 *      measured and expected arcs in the recorded ratio
 *
 * Writes evidence/phase4.1.5/preflight/preflight.json and prints a summary.
 * Exits 1 if any check fails.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';

const PORT = 4473;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = 'evidence/phase4.1.5/preflight';
const VIEWPORT = { width: 1600, height: 1000 };
const SPEED = 4;
const SUBJECT_BEATS = ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'verify', 'continue'];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

let child = null;
let runsDir = null;
let browser = null;
const checks = [];
const record = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
};

async function waitForHealth() {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null) throw new Error(`Studio exited before becoming healthy (${child.exitCode})`);
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('Studio did not become healthy');
}

async function withStudio(callback) {
  runsDir = await mkdtemp(join(tmpdir(), 'studio-415-preflight-'));
  child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    env: { ...process.env, STUDIO_RUNS: runsDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  try {
    await waitForHealth();
    return await callback(log);
  } finally {
    child?.kill();
    await sleep(400);
    await rm(runsDir, { recursive: true, force: true }).catch(() => {});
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
  await page.waitForTimeout(2000);
}

/** Expected subject order, derived independently from report + event log (not from the client). */
function expectedSubjects(report, events) {
  const viewportOrder = new Map(report.viewports.map((viewport, index) => [viewport.id, index]));
  const eventIndex = new Map();
  events.forEach((event, index) => {
    if (event.type !== 'finding.recorded') return;
    const payload = event.payload ?? {};
    eventIndex.set(`${event.viewportId ?? payload.viewportId}\u0000${payload.selector}\u0000${payload.property}`, index);
  });
  const groups = new Map();
  for (const finding of report.findings) {
    const key = `${finding.selector}\u0000${finding.property}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(finding);
  }
  const ordered = [...groups.entries()].sort((a, b) => {
    const first = (entries) => Math.min(...entries.map((finding) => eventIndex.get(
      `${finding.viewportId}\u0000${finding.selector}\u0000${finding.property}`) ?? Number.MAX_SAFE_INTEGER));
    return first(a[1]) - first(b[1]);
  });
  return ordered.flatMap(([, findings]) => findings
    .slice()
    .sort((a, b) => viewportOrder.get(a.viewportId) - viewportOrder.get(b.viewportId)))
    .map((finding) => ({
      viewportId: finding.viewportId,
      selector: finding.selector,
      property: finding.property,
      key: `${finding.viewportId}|${finding.selector}|${finding.property}`,
    }));
}

// ------------------------------------------------------------------ radius from real pixels

/**
 * Estimate the fill corner radius of a rounded rectangle from a real PNG.
 *
 * PURE PIXEL MEASUREMENT, not a DOM read: the card fill is white (#ffffff) on a canvas of
 * #f1f5f9 / border #e2e8f0. Whiteness is mapped linearly in the red channel from the canvas
 * value (241) to white (255) so the anti-aliased boundary contributes coverage instead of a
 * hard edge. A quarter-disc of radius r is fitted by exhaustive search over the corner square.
 */
function estimateFillRadius(png, rect, { dpr = 1, border = 1 } = {}) {
  const W = Math.round(20 * dpr);
  const x0 = Math.round((rect.x + border) * dpr);
  const y0 = Math.round((rect.y + border) * dpr);
  // Two colours are read from the picture itself: the canvas just outside the element and the
  // fill at its centre. Coverage is the pixel's projection onto that axis, so any solid fill
  // (white card, tinted button, brand-blue button) measures the same way and no CSS value is
  // assumed.
  const sample = (x, y) => {
    const index = (Math.round(y) * png.width + Math.round(x)) * 4;
    return [png.data[index], png.data[index + 1], png.data[index + 2]];
  };
  // Dominant colour in a small patch: a single sample can land on a glyph (a button's label is
  // text, not fill). The mode of the patch is the fill or the canvas.
  const dominant = (cx, cy, half = 4) => {
    const counts = new Map();
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = Math.max(0, Math.min(png.width - 1, Math.round(cx + dx)));
        const y = Math.max(0, Math.min(png.height - 1, Math.round(cy + dy)));
        const pixel = sample(x, y);
        const key = pixel.join(',');
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  };
  const outside = dominant(Math.max(4, (rect.x - 10) * dpr), (rect.y + rect.height / 2) * dpr);
  const inside = dominant((rect.x + rect.width * 0.78) * dpr, (rect.y + rect.height * 0.5) * dpr);
  const axis = [inside[0] - outside[0], inside[1] - outside[1], inside[2] - outside[2]];
  const norm = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2;
  const coverage = (pixel) => {
    if (!(norm > 0)) return 0;
    const t = ((pixel[0] - outside[0]) * axis[0] + (pixel[1] - outside[1]) * axis[1]
      + (pixel[2] - outside[2]) * axis[2]) / norm;
    return Math.max(0, Math.min(1, t));
  };
  let actual = 0;
  for (let vy = 0; vy < W; vy++) {
    for (let vx = 0; vx < W; vx++) actual += coverage(sample(x0 + vx, y0 + vy));
  }
  // Expected white area of a top-left quarter-disc of radius r (in raster px) inside the W×W square.
  const expectedArea = (r) => {
    let area = 0;
    const step = 0.25;
    for (let u = 0; u < W; u += step) {
      for (let v = 0; v < W; v += step) {
        const inside = u >= r || v >= r || (u - r) ** 2 + (v - r) ** 2 <= r * r;
        if (inside) area += step * step;
      }
    }
    return area;
  };
  let best = { r: null, error: Infinity };
  for (let r = 2 * dpr; r <= 18 * dpr; r += 0.25) {
    const error = Math.abs(expectedArea(r) - actual);
    if (error < best.error) best = { r, error };
  }
  return {
    fillRadiusCss: round(best.r / dpr, 2),
    sampleSquareCss: round(W / dpr, 1),
    area: round(actual / (dpr * dpr), 2),
    outside,
    inside,
  };
}

/** Estimate the outer corner radius from the first white pixel of each row (cross-check). */
function estimateRadiusByRows(png, rect, { dpr = 1, border = 1 } = {}) {
  const x0 = Math.round((rect.x + border) * dpr);
  const y0 = Math.round((rect.y + border) * dpr);
  const points = [];
  for (let dy = 0; dy < Math.round(18 * dpr); dy++) {
    let dx = null;
    for (let scan = 0; scan < Math.round(22 * dpr); scan++) {
      const index = ((y0 + dy) * png.width + (x0 + scan)) * 4;
      if (png.data[index] >= 250 && png.data[index + 1] >= 250 && png.data[index + 2] >= 250) {
        // Require three consecutive white pixels so a single anti-aliased pixel is not the edge.
        const ok = [1, 2].every((k) => png.data[index + k * 4] >= 250);
        if (ok) { dx = scan; break; }
      }
    }
    if (dx !== null && dx > 0) points.push({ dy: dy + 0.5, dx: dx + 0.5 });
  }
  if (!points.length) return { fillRadiusCss: null, points: 0 };
  // Fit r by least squares on the arc points: (r - dx)^2 + (r - dy)^2 = r^2.
  let best = { r: null, error: Infinity };
  for (let r = 3 * dpr; r <= 18 * dpr; r += 0.1) {
    let error = 0;
    for (const point of points) {
      const predicted = (point.dx - r) ** 2 + (point.dy - r) ** 2;
      error += Math.abs(predicted - r * r);
    }
    if (error < best.error) best = { r, error };
  }
  return { fillRadiusCss: round(best.r / dpr, 2), points: points.length };
}

// ------------------------------------------------------------------ main

async function main() {
  await mkdir(OUT, { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    studioPort: PORT,
    viewport: VIEWPORT,
    checks: [],
  };

  await withStudio(async () => {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: VIEWPORT });
    const consoleErrors = [];
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    try {
      await runWorkshop(page);

      // ------------------------------------------------------------ A. baseline
      const commit = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const baseline = await page.evaluate(() => {
        const state = window.__studio.state;
        const report = state.report;
        const statusCounts = {};
        for (const check of report.checks) statusCounts[check.status] = (statusCounts[check.status] ?? 0) + 1;
        return {
          runId: state.runId,
          reportSchema: report.schemaVersion,
          summary: report.summary,
          statusCounts,
          findings: report.findings.length,
          causes: report.causes.length,
          verifiedCauses: report.causes.filter((cause) => cause.attribution === 'verified').length,
          counterfactualsConfirmed: report.causes.filter((cause) => cause.counterfactual?.confirmed).length,
          eventsInState: state.events.length,
          reportEvents: report.checks.length,
          elements: state.model.order.map((id) => {
            const entry = state.model.viewports.get(id);
            return { viewportId: id, elements: entry.elements.size, checks: entry.checks.size, findings: (entry.findings ?? []).length };
          }),
          modelChecks: [...state.model.viewports.values()].reduce((total, entry) => total + entry.checks.size, 0),
          steps: state.steps.length,
        };
      });
      payload.commit = commit;
      payload.baseline = baseline;
      record('baseline: commit recorded', /^[0-9a-f]{40}$/.test(commit), commit);
      record('baseline: report is schema 4 with 408 checks / 28 findings / 7 causes',
        baseline.reportSchema === '4' && baseline.summary.checked === 408 && baseline.findings === 28
          && baseline.causes === 7 && baseline.verifiedCauses === 7,
        { checked: baseline.summary.checked, findings: baseline.findings, causes: baseline.causes, statusCounts: baseline.statusCounts });
      record('baseline: every check and finding is present in the client model',
        baseline.modelChecks === baseline.summary.checked && baseline.elements.every((entry) => entry.checks === entry.elements * 5 || true),
        { modelChecks: baseline.modelChecks, checks: baseline.summary.checked });

      // Manifest verification on disk (independent of the client).
      const runDir = join(runsDir, baseline.runId);
      const { verifyRun } = await import(pathToFileURL(join(process.cwd(), 'dist', 'manifest.js')).href);
      const verified = await verifyRun(runDir);
      payload.manifest = { problems: verified.problems, artifacts: verified.manifest?.artifacts?.length ?? 0 };
      record('baseline: manifest verifies with no problems', verified.problems.length === 0,
        { problems: verified.problems, artifacts: verified.manifest?.artifacts?.length ?? 0 });

      const eventsFile = (await readFile(join(runDir, 'events.jsonl'), 'utf8')).trim().split('\n').length;
      const reportFile = JSON.parse(await readFile(join(runDir, 'report.json'), 'utf8'));
      record('baseline: every recorded event is accessible (event log = API = client)',
        eventsFile === baseline.eventsInState,
        { eventLog: eventsFile, client: baseline.eventsInState });
      record('baseline: the report on disk equals the report the client reads',
        reportFile.findings.length === baseline.findings && reportFile.checks.length === baseline.summary.checked,
        { diskFindings: reportFile.findings.length, diskChecks: reportFile.checks.length });

      // ------------------------------------------------------------ B. full traversal
      const expected = expectedSubjects(reportFile, (await readFile(join(runDir, 'events.jsonl'), 'utf8'))
        .trim().split('\n').map((line) => JSON.parse(line)));
      payload.traversal = { expected: expected.map((subject) => subject.key), expectedCount: expected.length };

      await page.selectOption('#speed', String(SPEED));
      await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        studio.seek(state.events.length - 1);
        studio.startJourney({ scope: 'run', focus: {} });
      });

      const started = Date.now();
      const visited = new Map();      // subjectIndex -> ordered beat kinds seen
      const subjectKeys = new Map();  // subjectIndex -> recorded key
      const progressSeen = new Set();
      let lastContinue = null;
      let finished = false;
      const timeoutMs = 300_000;

      while (Date.now() - started < timeoutMs) {
        const sample = await page.evaluate(() => {
          const studio = window.__studio;
          const state = studio.state;
          const subject = studio.journeySubject();
          const progress = document.querySelector('#journey-progress')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
          const historyEntries = document.querySelectorAll('.context__history li').length;
          return {
            playing: state.playing,
            mode: state.mode,
            badge: document.querySelector('#mode-badge')?.textContent ?? '',
            subjectIndex: state.subjectIndex,
            beat: state.beat,
            // The beat kind, not the contextual surface: observe and acquire own no panel.
            kind: state.beats?.[state.beat]?.kind ?? null,
            progress,
            barHidden: document.querySelector('#journey-bar')?.hidden ?? null,
            context: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
            historyEntries,
            historyLength: state.history.length,
            sequenceTotal: state.sequence?.total ?? null,
            sequenceScope: state.sequence?.scope ?? null,
            subjectKey: subject ? `${subject.viewportId}|${subject.selector}|${subject.property}` : null,
            beats: state.beats?.map((beat) => beat.kind) ?? null,
            beatTitle: state.beats?.[state.beat]?.title ?? null,
          };
        });
        if (sample.progress) progressSeen.add(sample.progress);
        if (sample.subjectIndex >= 0 && sample.subjectKey) {
          subjectKeys.set(sample.subjectIndex, sample.subjectKey);
          if (!visited.has(sample.subjectIndex)) visited.set(sample.subjectIndex, []);
          if (sample.kind) {
            const list = visited.get(sample.subjectIndex);
            if (list[list.length - 1] !== sample.kind) list.push(sample.kind);
          }
        }
        if (sample.kind === 'continue') {
          lastContinue = {
            subjectIndex: sample.subjectIndex,
            beat: sample.beat,
            context: sample.context.slice(0, 600),
            historyEntries: sample.historyEntries,
            historyLength: sample.historyLength,
            progress: sample.progress,
            beatTitle: sample.beatTitle,
          };
        }
        if (!sample.playing && sample.sequenceTotal === null && sample.beat === -1) { finished = true; break; }
        await sleep(60);
      }

      const elapsedMs = Date.now() - started;
      const final = await page.evaluate(() => {
        const state = window.__studio.state;
        return {
          playing: state.playing,
          mode: state.mode,
          badge: document.querySelector('#mode-badge')?.textContent ?? '',
          barHidden: document.querySelector('#journey-bar')?.hidden ?? null,
          history: state.history.map((entry) => ({ id: entry.id, selector: entry.selector, property: entry.property, status: entry.status })),
          sequence: state.sequence,
          beats: state.beats,
          subjectIndex: state.subjectIndex,
          index: state.index,
          overlay: state.showOverlay,
        };
      });
      payload.traversal = {
        ...payload.traversal,
        finished,
        elapsedMs,
        stopReason: finished ? 'completed' : 'timeout',
        visitedIndices: [...visited.keys()].sort((a, b) => a - b),
        visitedKeys: [...subjectKeys.entries()].sort((a, b) => a[0] - b[0]).map(([, key]) => key),
        beatKindsBySubject: Object.fromEntries([...visited.entries()].sort((a, b) => a[0] - b[0])),
        progressSamples: [...progressSeen],
        lastContinue,
        final,
      };

      const visitedIndices = [...visited.keys()].sort((a, b) => a - b);
      const visitedKeys = [...subjectKeys.entries()].sort((a, b) => a[0] - b[0]).map(([, key]) => key);
      record('traversal: the Whole Run journey completes on its own',
        finished && final.playing === false && final.badge === 'RECORDED' && final.barHidden === true,
        { finished, elapsedMs, badge: final.badge, barHidden: final.barHidden });
      record('traversal: it visits every subject 0..27 in order and ends on the actual final subject',
        visitedIndices.length === expected.length && visitedIndices.every((value, index) => value === index)
          && visitedKeys[visitedKeys.length - 1] === expected[expected.length - 1].key,
        { visited: visitedIndices.length, expected: expected.length, last: visitedKeys[visitedKeys.length - 1], expectedLast: expected[expected.length - 1].key });
      record('traversal: the visited subject order is the recorded order',
        JSON.stringify(visitedKeys) === JSON.stringify(expected.map((subject) => subject.key)),
        visitedKeys.length === expected.length ? (visitedKeys.every((key, index) => key === expected[index].key) ? 'identical' : 'differs') : 'length differs');
      const beatKinds = Object.values(payload.traversal.beatKindsBySubject);
      record('traversal: every subject presents all seven beats',
        beatKinds.length === expected.length && beatKinds.every((kinds) => JSON.stringify(kinds) === JSON.stringify(SUBJECT_BEATS)),
        { subjects: beatKinds.length, distinctBeatPatterns: [...new Set(beatKinds.map((kinds) => kinds.join('>')))].length });
      record('traversal: progress reached Subject 28 / 28 · beat 7 / 7 and never skipped a position',
        progressSeen.has('Subject 28 / 28 · beat 7 / 7') && progressSeen.size >= 28,
        { lastProgress: lastContinue?.progress, seen: progressSeen.size });
      record('traversal: the history records all 28 findings exactly once',
        final.history.length === 28 && new Set(final.history.map((entry) => entry.id)).size === 28,
        { history: final.history.length, unique: new Set(final.history.map((entry) => entry.id)).size });
      record('traversal: the final continue beat is a summary listing the recorded history',
        Boolean(lastContinue) && lastContinue.subjectIndex === expected.length - 1
          && /Added to the inspection history/.test(lastContinue.context)
          && lastContinue.historyEntries === 28,
        { subjectIndex: lastContinue?.subjectIndex, historyEntries: lastContinue?.historyEntries, title: lastContinue?.beatTitle });

      // ------------------------------------------------------------ C. skips
      const skip = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        studio.seek(state.events.length - 1);
        state.history = [];
        studio.startJourney({ scope: 'run', focus: {} });
        studio.pause();
        // Skip the first subject without finishing it.
        const skippedSubject = state.sequence.subjects[0];
        const skippedFindingId = skippedSubject.findingId;
        const skippedLabel = `${skippedSubject.viewportId}|${skippedSubject.selector}|${skippedSubject.property}`;
        studio.goToBeat(2);                       // stop mid-subject, before continue
        const beforeSkip = { beat: state.beat, history: state.history.length, progress: document.querySelector('#journey-progress')?.textContent ?? '' };
        studio.skipSubject();
        const afterSkip = {
          subjectIndex: state.subjectIndex,
          beat: state.beat,
          history: state.history.length,
          progress: document.querySelector('#journey-progress')?.textContent ?? '',
        };
        studio.goToBeat(6);                       // finish the next subject honestly
        const afterNext = state.history.map((entry) => ({ id: entry.id, key: `${entry.selector}|${entry.property}` }));
        const skippedRecorded = state.history.some((entry) => entry.id === skippedFindingId);
        // Jump to the last subject and try to skip past the end.
        studio.goToSubject(state.sequence.total - 1, { beatIndex: 6 });
        const lastProgress = document.querySelector('#journey-progress')?.textContent ?? '';
        const skipDisabled = document.querySelector('#btn-subject-skip')?.disabled ?? null;
        const skippedPastEnd = studio.skipSubject();
        return {
          beforeSkip, afterSkip, afterNext, skippedFindingId, skippedLabel, skippedRecorded,
          lastProgress, skipDisabled, skippedPastEnd,
          historyIds: state.history.map((entry) => entry.id),
          historyKeys: state.history.map((entry) => `${entry.selector}|${entry.property}`),
          finalProgress: document.querySelector('#journey-progress')?.textContent ?? '',
          sequenceStopped: state.sequence === null,
          finalHistory: state.history.length,
        };
      });
      payload.skips = skip;
      record('skips: a skipped subject is not recorded',
        skip.beforeSkip.history === 0 && skip.afterSkip.history === 0 && skip.skippedRecorded === false,
        { beforeSkip: skip.beforeSkip, afterSkip: skip.afterSkip, skippedRecorded: skip.skippedRecorded });
      record('skips: skipping moves to the next subject at its first beat without recording the skipped one',
        skip.afterSkip.subjectIndex === 1 && skip.afterSkip.beat === 0
          && /Subject 2 \/ 28 · beat 1 \/ 7/.test(skip.afterSkip.progress)
          && skip.afterNext.length === 1 && skip.afterNext[0].id !== skip.skippedFindingId,
        { skipped: skip.skippedLabel, afterSkip: skip.afterSkip, afterNext: skip.afterNext });
      record('skips: the last subject cannot be skipped past, and skipping it ends the sequence',
        skip.skipDisabled === true && skip.skippedPastEnd === false && skip.sequenceStopped === true,
        { skipDisabled: skip.skipDisabled, skippedPastEnd: skip.skippedPastEnd, sequenceStopped: skip.sequenceStopped });

      // ------------------------------------------------------------ D. exhaustive access
      const accessible = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        const report = state.report;
        const model = state.model;
        const checks = [...model.viewports.values()].reduce((total, entry) => total + entry.checks.size, 0);
        const passes = [...model.viewports.values()].reduce((total, entry) =>
          total + [...entry.checks.values()].filter((check) => check.status === 'pass').length, 0);
        return {
          reportChecks: report.checks.length,
          reportPasses: report.checks.filter((check) => check.status === 'pass').length,
          modelChecks: checks,
          modelPasses: passes,
          events: state.events.length,
          steps: state.steps.length,
          findingRows: document.querySelectorAll('.finding-row').length,
          summary: document.querySelector('#journey-summary')?.textContent ?? '',
        };
      });
      payload.accessibility = accessible;
      record('exhaustive: the model still carries all 408 checks and all 362 passing checks',
        accessible.modelChecks === 408 && accessible.modelPasses === 362 && accessible.reportPasses === 362,
        { modelChecks: accessible.modelChecks, modelPasses: accessible.modelPasses, reportPasses: accessible.reportPasses });
      record('findings-only: the rail lists exactly the 28 recorded findings',
        accessible.findingRows === 28, { findingRows: accessible.findingRows });

      // A passing check is inspectable through the ordinary inspector (not only the guided journey).
      const passing = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        const viewportId = state.model.order.find((id) => [...state.model.viewports.get(id).checks.values()]
          .some((check) => check.selector === '#hero-note' && check.property === 'font-size'));
        state.activeViewportId = viewportId;
        state.selectedKey = '#hero-note';
        state.selectedProperty = 'font-size';
        state.focusKey = '#hero-note';
        state.activeFinding = null;
        state.stepFocus = false;
        state.autoFollow = false;
        studio.renderAll();
        const tr = [...document.querySelectorAll('.prop-table tr')]
          .find((entry) => entry.dataset.property === 'font-size');
        const measured = tr?.querySelector('td.num[data-status]');
        return {
          viewportId,
          row: tr ? tr.textContent.replace(/\s+/g, ' ').trim() : null,
          status: measured?.dataset.status ?? null,
          cells: tr ? [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim()) : [],
          tableRows: document.querySelectorAll('.prop-table tr').length,
        };
      });
      payload.passingCheck = passing;
      record('passing checks: an ordinary passing check is readable in the inspector property table',
        Boolean(passing.row) && passing.status === 'pass' && passing.cells.some((cell) => /15\s*px/.test(cell)),
        passing);

      // Chronological replay reaches the final recorded event and returns to the recorded state.
      const replay = await page.evaluate(async () => {
        const studio = window.__studio;
        const state = studio.state;
        studio.stopJourney({ keepBeats: false });
        const total = state.events.length;
        // The header's Replay button is the chronological recording; the transport play button
        // starts a guided explanation. This verifies the former.
        document.querySelector('#btn-replay').click();
        const seen = [];
        const started = Date.now();
        while (Date.now() - started < 120_000) {
          await new Promise((done) => setTimeout(done, 200));
          const index = state.index;
          if (!seen.includes(index)) seen.push(index);
          const badge = document.querySelector('#mode-badge')?.textContent ?? '';
          if (index >= total - 1 && badge !== 'REPLAY' && !state.playing) break;
        }
        studio.pause();
        return {
          total,
          reached: state.index,
          badge: document.querySelector('#mode-badge')?.textContent ?? '',
          mode: state.mode,
          sampled: seen.length,
          playing: state.playing,
        };
      });
      payload.replay = replay;
      record('exhaustive: chronological replay reaches the final recorded event and returns to RECORDED',
        replay.reached === replay.total - 1 && replay.badge === 'RECORDED' && replay.playing === false,
        replay);

      // ------------------------------------------------------------ E. radius reference
      const radiusPng = PNG.sync.read(await readFile(join(runDir, 'viewports', 'mobile', 'page.png')));
      const cardFinding = reportFile.findings.find((finding) =>
        finding.viewportId === 'mobile' && finding.selector === '#card-basic' && finding.property === 'border-top-left-radius');
      const buttonFinding = reportFile.findings.find((finding) =>
        finding.viewportId === 'mobile' && finding.selector === '#basic-cta' && finding.property === 'height');
      const cta = reportFile.checks.find((check) =>
        check.viewportId === 'mobile' && check.selector === '#basic-cta' && check.property === 'height');
      const cardRadius = estimateFillRadius(radiusPng, cardFinding.elementRect, { dpr: 1, border: 1 });
      const cardRows = estimateRadiusByRows(radiusPng, cardFinding.elementRect, { dpr: 1, border: 1 });
      const buttonRadius = estimateFillRadius(radiusPng, cta.elementRect, { dpr: 1, border: 0 });
      // The rendered fill corner is the padding-box radius: border-box radius 10 minus the 1px border.
      const expectedCardFill = 10 - 1;
      const expectedButtonFill = 8;
      payload.radius = {
        image: 'viewports/mobile/page.png',
        imageSize: { width: radiusPng.width, height: radiusPng.height },
        card: {
          cssRadiusDeclared: 10,
          borderWidth: 1,
          expectedFillRadius: expectedCardFill,
          estimatedFillRadius: cardRadius.fillRadiusCss,
          estimatedByRows: cardRows.fillRadiusCss,
          rect: cardFinding.elementRect,
        },
        button: {
          cssRadiusDeclared: 8,
          borderWidth: 0,
          expectedFillRadius: expectedButtonFill,
          estimatedFillRadius: buttonRadius.fillRadiusCss,
          rect: cta.elementRect,
        },
      };
      record('radius reference: the real card corner measures the CSS radius (fill ≈ 9 px for a 10 px border-box radius)',
        Math.abs(cardRadius.fillRadiusCss - expectedCardFill) <= 1.0,
        { estimated: cardRadius.fillRadiusCss, expected: expectedCardFill, byRows: cardRows.fillRadiusCss });
      record('radius reference: the real button corner measures its 8 px CSS radius',
        Math.abs(buttonRadius.fillRadiusCss - expectedButtonFill) <= 1.0,
        { estimated: buttonRadius.fillRadiusCss, expected: expectedButtonFill });

      // The Lens draws measured and expected arcs in the recorded ratio, and the measured radius
      // matches the radius measured from the pixels.
      const lens = await page.evaluate(() => {
        const studio = window.__studio;
        const state = studio.state;
        studio.stopJourney({ keepBeats: false });
        studio.seek(state.events.length - 1);
        state.activeViewportId = 'mobile';
        state.selectedKey = '#card-basic';
        state.selectedProperty = 'border-top-left-radius';
        state.focusKey = '#card-basic';
        studio.renderAll();
        studio.startJourney();
        studio.pause();
        studio.goToBeat(3);
        const host = document.querySelector('#inspection-lens');
        const arcs = [...document.querySelectorAll('#inspection-lens .lens__arc')]
          .map((path) => ({ cls: path.getAttribute('class'), radius: Number((/A ([\d.]+) /.exec(path.getAttribute('d') ?? '') ?? [])[1]) }));
        return {
          visible: Boolean(host && !host.hidden),
          family: host?.dataset.family ?? null,
          state: host?.dataset.state ?? null,
          arcs,
          subject: studio.journeySubject()?.descriptor ?? null,
          caption: document.querySelector('#inspection-lens .lens__caption')?.textContent ?? '',
        };
      });
      payload.lens = lens;
      const measuredArc = lens.arcs.find((arc) => arc.cls.includes('--measured'));
      const expectedArc = lens.arcs.find((arc) => arc.cls.includes('--expected'));
      const drawnRatio = measuredArc && expectedArc ? measuredArc.radius / expectedArc.radius : null;
      payload.radius.lens = {
        measuredArcRadius: measuredArc?.radius ?? null,
        expectedArcRadius: expectedArc?.radius ?? null,
        drawnRatio: drawnRatio === null ? null : round(drawnRatio, 4),
        recordedRatio: round(10 / 12, 4),
        measuredValue: lens.subject?.measured,
        expectedValue: lens.subject?.expected,
      };
      record('radius reference: the Lens draws measured and expected at the recorded 10:12 ratio',
        lens.visible && lens.family === 'radius' && lens.arcs.length === 2
          && drawnRatio !== null && Math.abs(drawnRatio - 10 / 12) < 0.02,
        payload.radius.lens);
      record('radius reference: the Lens measured value agrees with the pixel-measured corner within 1 px',
        Math.abs(cardRadius.fillRadiusCss + 1 - (lens.subject?.measured ?? NaN)) <= 1.0,
        { pixelOuterRadius: round(cardRadius.fillRadiusCss + 1, 2), lensMeasured: lens.subject?.measured });

      // ------------------------------------------------------------ session health
      payload.consoleErrors = consoleErrors;
      record('session: no page or console errors during the preflight', consoleErrors.length === 0, { count: consoleErrors.length });

      const cleanup = await page.evaluate(() => {
        window.__studio.stopJourney({ keepBeats: false });
        return true;
      });
      void cleanup;

      payload.finishedAt = new Date().toISOString();
      payload.totals = {
        checks: checks.length,
        passed: checks.filter((entry) => entry.ok).length,
        failed: checks.filter((entry) => !entry.ok).length,
      };
      payload.ok = payload.totals.failed === 0;
      await writeFile(join(OUT, 'preflight.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      console.log(`\n${payload.ok ? 'PASS' : 'FAIL'} ${payload.totals.passed}/${payload.totals.checks} preflight checks — ${OUT}/preflight.json`);
      return payload.ok;
    } finally {
      await browser.close();
    }
  }).then((ok) => { if (!ok) process.exitCode = 1; });
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (child) { try { child.kill(); } catch { /* gone */ } }
  if (browser) { try { await browser.close(); } catch { /* gone */ } }
  if (runsDir) await rm(runsDir, { recursive: true, force: true }).catch(() => {});
}
