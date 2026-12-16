/**
 * Phase 4.1.5 benchmark — the cost of supplemental high-resolution evidence.
 *
 * Measures, on this machine, the canonical baseline (no supplemental evidence) against the
 * supplemental run (2x page captures + visual counterfactuals):
 *
 *   - audit wall time and peak RSS, twice each, and a breakdown of where the extra time goes;
 *   - artifact bytes by class (canonical pages, 2x pages, counterfactual pairs, sidecar);
 *   - Studio loading, image decode, guided camera response and beat timing for both recordings;
 *   - Studio process memory and page heap after loading and after three repeated journeys.
 *
 * Run with `node scripts/benchmark-phase415.mjs` (needs port 4173 free; owns Studio port 4485).
 * Writes evidence/phase4.1.5/benchmark.json and benchmark.md.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { startFixtureServer } from '../fixtures/server.mjs';
import { verifyRun } from '../dist/manifest.js';

const ROOT = process.cwd();
const OUT = join(ROOT, 'evidence', 'phase4.1.5');
const STUDIO_PORT = 4485;
const BASE = `http://127.0.0.1:${STUDIO_PORT}`;
const HOOK = pathToFileURL(join(ROOT, 'scripts', 'bench-mem-hook.mjs')).href;
// The Studio serves artifact files only for hex run ids (UUID-shaped); benchmark runs are opened in
// the Studio, so give them UUID-shaped ids.
const CANONICAL_ID = 'be0c0000-4150-4000-8000-000000000001';
const SUPPLEMENTAL_ID = 'be0c0000-4150-4000-8000-000000000002';

const round = (value, digits = 1) => (value === null || value === undefined ? null : Number(value.toFixed(digits)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function walk(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await walk(join(dir, entry.name), rel));
    else files.push(rel);
  }
  return files.sort();
}

function classify(path) {
  if (path === 'supplemental.json') return 'sidecar';
  if (path.startsWith('supplemental/pages/')) return 'supplemental-pages';
  if (path.startsWith('supplemental/counterfactual/')) return 'counterfactual-images';
  if (path.startsWith('supplemental/')) return 'supplemental-other';
  if (path.startsWith('viewports/') && path.endsWith('/page.png')) return 'canonical-page-snapshots';
  if (path.startsWith('viewports/') && path.includes('/screenshots/')) return 'canonical-finding-screenshots';
  if (path.startsWith('viewports/')) return 'canonical-other';
  if (path === 'report.json' || path === 'report.html') return 'report';
  if (path === 'manifest.json' || path === 'events.jsonl') return 'manifest-events';
  return 'other';
}

async function storageOf(dir) {
  const files = await walk(dir);
  const classes = {};
  let total = 0;
  for (const file of files) {
    const bytes = (await stat(join(dir, file))).size;
    const kind = classify(file);
    classes[kind] ??= { files: 0, bytes: 0 };
    classes[kind].files += 1;
    classes[kind].bytes += bytes;
    total += bytes;
  }
  return {
    totalBytes: total,
    totalFiles: files.length,
    classes: Object.fromEntries(Object.entries(classes).sort((a, b) => b[1].bytes - a[1].bytes)),
    byExtension: files.reduce((accumulator, file) => {
      const ext = file.slice(file.lastIndexOf('.'));
      accumulator[ext] = (accumulator[ext] ?? 0) + 1;
      return accumulator;
    }, {}),
  };
}

function runAudit(config, out, runId) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(process.execPath, [
      '--import', HOOK, 'dist/cli.js',
      '--config', config, '--out', out, '--record', '--capture-page', '--run-id', runId,
    ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.resume();
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', async (code) => {
      const wallMs = Date.now() - started;
      const memoryMatch = /__BENCH_MEM__ (\{.*\})/.exec(stderr);
      let memory = null;
      try { memory = memoryMatch ? JSON.parse(memoryMatch[1]) : null; } catch { memory = null; }
      const cleanStderr = stderr.replace(/__BENCH_MEM__ .*\n?/g, '').trim();
      try {
        const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
        const eventLines = (await readFile(join(out, 'events.jsonl'), 'utf8')).trim().split('\n');
        const events = eventLines.map((line) => JSON.parse(line));
        resolve({
          runId, config, status: code === null ? 2 : code, wallMs, memory, report, events, stderr: cleanStderr,
        });
      } catch (error) {
        reject(new Error(`audit ${config} failed (code ${code}): ${cleanStderr || error.message}`));
      }
    });
  });
}

/** Event-timestamp breakdown of where the supplemental run spends its time. */
function eventTimeline(run) {
  const at = (event) => Date.parse(event.at);
  const first = (type) => run.events.find((event) => event.type === type);
  const last = (type) => [...run.events].reverse().find((event) => event.type === type);
  const highresDeltas = [];
  for (const event of run.events) {
    if (event.type !== 'page.highres.captured') continue;
    const viewportId = event.payload?.viewportId ?? event.viewportId;
    const captured = run.events.find((candidate) => candidate.type === 'page.captured' && candidate.viewportId === viewportId);
    if (captured) highresDeltas.push({ viewportId, ms: at(event) - at(captured) });
  }
  const visualEvents = run.events.filter((event) => event.type === 'cause.counterfactual.visual');
  const visualSpanMs = visualEvents.length > 1 ? at(visualEvents[visualEvents.length - 1]) - at(visualEvents[0]) : 0;
  const counterfactualEvents = run.events.filter((event) => event.type === 'cause.counterfactual');
  const counterfactualSpanMs = counterfactualEvents.length > 1
    ? at(counterfactualEvents[counterfactualEvents.length - 1]) - at(counterfactualEvents[0]) : 0;
  const startedAt = first('run.started') ? at(first('run.started')) : null;
  const completedAt = last('run.completed') ? at(last('run.completed')) : null;
  return {
    startedAt: first('run.started')?.at ?? null,
    completedAt: last('run.completed')?.at ?? null,
    eventSpanMs: startedAt && completedAt ? completedAt - startedAt : null,
    highresCapture: {
      events: highresDeltas.length,
      totalMs: highresDeltas.reduce((sum, entry) => sum + entry.ms, 0),
      byViewport: highresDeltas.map((entry) => ({ viewportId: entry.viewportId, ms: entry.ms })),
    },
    visualEvents: visualEvents.length,
    visualSpanMs,
    counterfactualEvents: counterfactualEvents.length,
    counterfactualSpanMs,
    events: run.events.length,
  };
}

async function studioRss(pid) {
  try {
    const { spawnSync } = await import('node:child_process');
    const result = spawnSync('powershell', [
      '-NoProfile', '-Command',
      `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).WorkingSet64`,
    ], { encoding: 'utf8', timeout: 5000 });
    const value = Number(String(result.stdout ?? '').trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

async function waitForHealth(base, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* not up */ }
    await sleep(250);
  }
  throw new Error('studio did not become healthy');
}

/** Studio-side timings for one recorded run (supplemental or canonical). */
async function measureStudio(page, runId, expectDensity) {
  const started = Date.now();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator(`.run-item[data-run-id="${runId}"]`).click();
  await page.waitForFunction((id) => window.__studio.state.runId === id
    && window.__studio.state.report
    && document.querySelectorAll('.finding-row').length > 0, runId, { timeout: 60_000 });
  const loadMs = Date.now() - started;
  await page.waitForFunction(({ id, density }) => {
    const studio = window.__studio;
    const rig = studio.rigs.get('mobile');
    return rig?.image?.complete && rig.image.dataset.density === String(density) && rig.image.naturalWidth > 0;
  }, { id: runId, density: expectDensity }, { timeout: 30_000 });
  await page.waitForTimeout(400);

  const pageDecode = await page.evaluate(async () => {
    const state = window.__studio.state;
    const canonicalPath = state.report.viewports.find((entry) => entry.id === 'mobile').snapshot.path;
    const hiresPath = state.supplemental?.pages?.find((entry) => entry.viewportId === 'mobile')?.path ?? null;
    const timeDecode = async (path) => {
      const samples = [];
      for (let index = 0; index < 5; index++) {
        const started = performance.now();
        const response = await fetch(`/api/runs/${state.runId}/files/${path}`);
        const blob = await response.blob();
        await createImageBitmap(blob).then((bitmap) => bitmap.close());
        samples.push(performance.now() - started);
      }
      samples.sort((a, b) => a - b);
      return { medianMs: samples[2], minMs: samples[0], maxMs: samples[4] };
    };
    const canonical = await timeDecode(canonicalPath);
    const hires = hiresPath ? await timeDecode(hiresPath) : null;
    const rig = window.__studio.rigs.get('mobile');
    const image = rig.image;
    const rect = image.getBoundingClientRect();
    return {
      canonical,
      hires,
      shown: {
        src: image.getAttribute('src'),
        density: image.dataset.density,
        natural: [image.naturalWidth, image.naturalHeight],
        displayedCss: [Math.round(rect.width), Math.round(rect.height)],
      },
    };
  });

  // Memory: heap after load, then after three repeated guided journeys of one subject.
  const heapBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.seek(state.events.length - 1);
    state.activeViewportId = 'mobile';
    state.selectedKey = '#card-basic';
    state.selectedProperty = 'border-top-left-radius';
    state.focusKey = '#card-basic';
    studio.renderAll();
  });
  await page.waitForTimeout(300);

  const camera = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    // Target computation cost: cameraTarget() is the pure framing function a beat uses.
    const computeSamples = [];
    for (let index = 0; index < 30; index++) {
      const started = performance.now();
      studio.cameraTarget(state.model.viewports.get('mobile'));
      computeSamples.push(performance.now() - started);
    }
    computeSamples.sort((a, b) => a - b);
    // Beat application: goToBeat + wait until the camera transform stops changing.
    studio.startJourney();
    studio.pause();
    const settle = async () => {
      let stable = 0;
      let last = '';
      const started = performance.now();
      while (performance.now() - started < 1500) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const rig = studio.rigs.get('mobile');
        const cameraInstance = studio.cameras.get(state.activeViewportId);
        const transform = `${rig?.layer?.style.transform ?? ''}|${cameraInstance?.scale?.toFixed?.(4) ?? ''}`;
        if (transform === last) stable += 1; else { stable = 0; last = transform; }
        if (stable >= 3) break;
      }
      return performance.now() - started;
    };
    const beatTimes = [];
    for (let beat = 0; beat < 7; beat++) {
      const started = performance.now();
      studio.goToBeat(beat);
      const settled = await settle();
      beatTimes.push({ beat, applyMs: settled, totalMs: performance.now() - started });
    }
    return {
      targetCompute: { medianMs: computeSamples[15], p95Ms: computeSamples[28] },
      beats: beatTimes,
      totalMs: beatTimes.reduce((sum, entry) => sum + entry.totalMs, 0),
      guidedCap: studio.guidedMaxScale(),
      scaleAtVerify: studio.cameras.get(state.activeViewportId).scale,
    };
  });

  // Three repeated journeys (subject replay equivalent): time and heap growth.
  const repeat = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    const started = performance.now();
    for (let round = 0; round < 3; round++) {
      studio.stopJourney({ keepBeats: false });
      studio.seek(state.events.length - 1);
      state.activeViewportId = 'mobile';
      state.selectedKey = '#card-basic';
      state.selectedProperty = 'border-top-left-radius';
      state.focusKey = '#card-basic';
      studio.renderAll();
      studio.startJourney();
      studio.pause();
      for (let beat = 0; beat < 7; beat++) {
        studio.goToBeat(beat);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      studio.stopJourney({ keepBeats: false });
    }
    return { totalMs: performance.now() - started };
  });
  await page.waitForTimeout(400);
  const heapAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);

  return {
    runId,
    expectDensity,
    loadMs: { clickToReportMs: loadMs },
    decode: pageDecode,
    camera,
    repeatedJourneys: {
      rounds: 3,
      totalMs: round(repeat.totalMs),
      heapBeforeBytes: heapBefore,
      heapAfterBytes: heapAfter,
      heapDeltaBytes: heapBefore !== null && heapAfter !== null ? heapAfter - heapBefore : null,
    },
    rss: null,
  };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const fixture = await startFixtureServer();
  let fixtureOpen = true;
  const closeFixture = async () => {
    if (!fixtureOpen) return;
    fixtureOpen = false;
    await new Promise((resolve) => fixture.close(resolve));
  };
  const root = await mkdtemp(join(tmpdir(), 'bench-415-'));
  const runsDir = join(root, 'runs');
  await mkdir(runsDir, { recursive: true });

  const results = {
    phase: '4.1.5',
    generatedAt: new Date().toISOString(),
    environment: {
      platform: platform(), release: release(), node: process.version,
      cpu: cpus()[0]?.model ?? null, cpuCount: cpus().length,
      totalMemoryBytes: totalmem(),
      playwright: JSON.parse(await readFile(join(ROOT, 'node_modules/playwright/package.json'), 'utf8')).version,
      display: null,
      note: 'Studio was driven headlessly at 1600x1000, DPR 1; no GPU compositor timings are claimed.',
    },
    audits: { canonical: [], supplemental: [] },
    studio: {},
    decision: {},
  };

  let studio = null;
  let browser = null;
  try {
    // ---- audit benchmark: two runs each, with a warm-up so the first Chromium launch is not counted.
    const warm = await runAudit('config/workshop-v4.json', join(root, 'warm'), 'be0c0000-4150-4000-8000-000000000000');
    console.log(`warm-up audit ${warm.wallMs} ms`);
    for (let index = 0; index < 2; index++) {
      const canonicalOut = join(runsDir, CANONICAL_ID);
      const canonical = await runAudit('config/workshop-v4.json', canonicalOut, CANONICAL_ID);
      const canonicalStorage = await storageOf(canonicalOut);
      results.audits.canonical.push({
        run: index + 1,
        status: canonical.status,
        wallMs: canonical.wallMs,
        reportDurationMs: canonical.report.run.durationMs,
        peakRssMb: canonical.memory?.maxRssKb ? round(canonical.memory.maxRssKb / 1024) : null,
        userCpuMs: canonical.memory?.userCpuMs ?? null,
        systemCpuMs: canonical.memory?.systemCpuMs ?? null,
        events: canonical.events.length,
        storage: canonicalStorage,
        timeline: eventTimeline(canonical),
        verified: (await verifyRun(canonicalOut)).problems.length === 0,
        checks: canonical.report.checks.length, findings: canonical.report.findings.length, causes: canonical.report.causes.length,
      });

      const supplementalOut = join(runsDir, SUPPLEMENTAL_ID);
      const supplemental = await runAudit('config/workshop-v4-evidence.json', supplementalOut, SUPPLEMENTAL_ID);
      const supplementalStorage = await storageOf(supplementalOut);
      results.audits.supplemental.push({
        run: index + 1,
        status: supplemental.status,
        wallMs: supplemental.wallMs,
        reportDurationMs: supplemental.report.run.durationMs,
        peakRssMb: supplemental.memory?.maxRssKb ? round(supplemental.memory.maxRssKb / 1024) : null,
        userCpuMs: supplemental.memory?.userCpuMs ?? null,
        systemCpuMs: supplemental.memory?.systemCpuMs ?? null,
        events: supplemental.events.length,
        storage: supplementalStorage,
        timeline: eventTimeline(supplemental),
        verified: (await verifyRun(supplementalOut)).problems.length === 0,
        checks: supplemental.report.checks.length, findings: supplemental.report.findings.length, causes: supplemental.report.causes.length,
      });
      console.log(`round ${index + 1}: canonical ${canonical.wallMs} ms / ${(canonicalStorage.totalBytes / 1048576).toFixed(2)} MB; supplemental ${supplemental.wallMs} ms / ${(supplementalStorage.totalBytes / 1048576).toFixed(2)} MB`);
    }

    // ---- studio benchmark: one server loads both recordings.
    // The Studio starts its own fixture server on 4173, so release the audit fixture server first.
    await closeFixture();
    const studioDir = await mkdtemp(join(tmpdir(), 'bench-415-studio-'));
    studio = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(STUDIO_PORT)], {
      cwd: ROOT,
      env: { ...process.env, STUDIO_RUNS: runsDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHealth(BASE);
    browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });

    const rssBase = await studioRss(studio.pid);
    let rssPeak = rssBase ?? 0;
    const rssAfter = async () => {
      const value = await studioRss(studio.pid);
      if (value && value > rssPeak) rssPeak = value;
      return value;
    };
    // Interleave: canonical first, then supplemental, so an image cache cannot favour one.
    const canonicalStudio = await measureStudio(page, CANONICAL_ID, 1);
    canonicalStudio.rss = { idleBytes: rssBase, afterRunBytes: await rssAfter() };
    const supplementalStudio = await measureStudio(page, SUPPLEMENTAL_ID, 2);
    supplementalStudio.rss = { idleBytes: rssBase, afterRunBytes: await rssAfter() };
    results.studio = {
      serverRss: { idleBytes: rssBase, peakBytes: rssPeak },
      canonical: canonicalStudio,
      supplemental: supplementalStudio,
    };
    await rm(studioDir, { recursive: true, force: true });
  } finally {
    if (browser) await browser.close();
    if (studio && studio.exitCode === null) {
      studio.kill();
      await new Promise((resolve) => {
        studio.once('close', resolve);
        setTimeout(resolve, 3000);
      });
    }
    await closeFixture();
    await rm(root, { recursive: true, force: true });
  }

  // ---- comparison + declared defaults.
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const canonicalWall = mean(results.audits.canonical.map((entry) => entry.wallMs));
  const supplementalWall = mean(results.audits.supplemental.map((entry) => entry.wallMs));
  const canonicalSize = results.audits.canonical[0].storage.totalBytes;
  const supplementalSize = results.audits.supplemental[0].storage.totalBytes;
  const extraBytes = supplementalSize - canonicalSize;
  const timeline = results.audits.supplemental[0].timeline;
  const pageBytes = results.audits.supplemental[0].storage.classes['supplemental-pages']?.bytes ?? 0;
  const counterfactualBytes = results.audits.supplemental[0].storage.classes['counterfactual-images']?.bytes ?? 0;
  const sidecarBytes = results.audits.supplemental[0].storage.classes['sidecar']?.bytes ?? 0;
  results.comparison = {
    auditWallMs: { canonicalMean: round(canonicalWall), supplementalMean: round(supplementalWall), deltaMs: round(supplementalWall - canonicalWall), ratio: round(supplementalWall / canonicalWall, 2) },
    peakRssMb: {
      canonicalMean: round(mean(results.audits.canonical.map((entry) => entry.peakRssMb ?? 0))),
      supplementalMean: round(mean(results.audits.supplemental.map((entry) => entry.peakRssMb ?? 0))),
    },
    storage: {
      canonicalBytes: canonicalSize,
      supplementalBytes: supplementalSize,
      extraBytes,
      ratio: round(supplementalSize / canonicalSize, 2),
      compositionOfSupplemental: {
        supplementalPages: { bytes: pageBytes, share: round((pageBytes / supplementalSize) * 100) },
        counterfactualImages: { bytes: counterfactualBytes, share: round((counterfactualBytes / supplementalSize) * 100) },
        sidecar: { bytes: sidecarBytes, share: round((sidecarBytes / supplementalSize) * 100) },
      },
    },
    breakdownOfSupplementalTime: {
      eventSpanMs: timeline.eventSpanMs,
      highresCaptureMs: timeline.highresCapture.totalMs,
      highresByViewport: timeline.highresCapture.byViewport,
      visualExperimentsMs: timeline.visualSpanMs,
      note: 'highresCaptureMs is measured from the canonical page event to the high-resolution event; visualExperimentsMs spans the recorded visual counterfactual events. The rest is the canonical audit plus sidecar assembly.',
    },
    studio: {
      decodeCanonicalMs: round(results.studio.canonical.decode.canonical.medianMs, 2),
      decodeSupplementalMs: round(results.studio.supplemental.decode.hires?.medianMs ?? null, 2),
      supplementalLoadMs: results.studio.supplemental.loadMs.clickToReportMs,
      canonicalLoadMs: results.studio.canonical.loadMs.clickToReportMs,
      oneSubjectJourneyMs: {
        canonical: round(results.studio.canonical.camera.totalMs),
        supplemental: round(results.studio.supplemental.camera.totalMs),
      },
      cameraTargetComputeMs: {
        canonical: round(results.studio.canonical.camera.targetCompute.medianMs, 4),
        supplemental: round(results.studio.supplemental.camera.targetCompute.medianMs, 4),
      },
      heapDeltaAfterThreeJourneysBytes: {
        canonical: results.studio.canonical.repeatedJourneys.heapDeltaBytes,
        supplemental: results.studio.supplemental.repeatedJourneys.heapDeltaBytes,
      },
      heapNote: 'The page heap delta over three repeated journeys is noisy: garbage collection is not forced or observable, so a negative delta means a collection ran. It is reported for transparency, not used to claim a memory saving.',
      serverRssPeakBytes: results.studio.serverRss.peakBytes,
    },
    decision: {
      studioDefault: 'supplemental',
      cliAndConfigDefault: 'off',
      rationale: `the supplemental run adds ${round((supplementalWall - canonicalWall) / 1000)} s and ${round(extraBytes / 1048576, 2)} MB per workshop run while adding 2x page evidence and 7 visual experiments; Studio therefore requests it by default and keeps STUDIO_EVIDENCE=canonical as the opt-out, while the CLI/config stays opt-in so libraries and CI inherit no extra cost or files.`,
    },
  };
  results.decision = results.comparison.decision;

  await writeFile(join(OUT, 'benchmark.json'), `${JSON.stringify(results, null, 2)}\n`, 'utf8');

  const md = [];
  md.push('# Phase 4.1.5 benchmark — canonical vs supplemental evidence', '');
  md.push(`Measured ${results.generatedAt} on Node ${results.environment.node}, ${results.environment.platform} ${results.environment.release}, ${results.environment.cpuCount}× ${results.environment.cpu}.`);
  md.push('', 'All timings are wall-clock on this machine; Studio was driven headlessly at 1600×1000, DPR 1. No GPU compositor timings are claimed.', '');
  md.push('## Audit (two measured runs each, after a warm-up)', '');
  md.push('| | canonical | supplemental | delta |', '|---|---:|---:|---:|');
  md.push(`| wall time (mean) | ${results.comparison.auditWallMs.canonicalMean} ms | ${results.comparison.auditWallMs.supplementalMean} ms | +${results.comparison.auditWallMs.deltaMs} ms (${results.comparison.auditWallMs.ratio}×) |`);
  md.push(`| peak RSS (mean) | ${results.comparison.peakRssMb.canonicalMean} MB | ${results.comparison.peakRssMb.supplementalMean} MB | +${round(results.comparison.peakRssMb.supplementalMean - results.comparison.peakRssMb.canonicalMean)} MB |`);
  md.push(`| run directory | ${(canonicalSize / 1048576).toFixed(2)} MB | ${(supplementalSize / 1048576).toFixed(2)} MB | +${(extraBytes / 1048576).toFixed(2)} MB |`);
  md.push('', 'Supplemental additions:', '');
  md.push(`- 2× page captures: ${results.comparison.storage.compositionOfSupplemental.supplementalPages.bytes} bytes (${results.comparison.storage.compositionOfSupplemental.supplementalPages.share}% of the run)`);
  md.push(`- counterfactual before/after pairs: ${results.comparison.storage.compositionOfSupplemental.counterfactualImages.bytes} bytes (${results.comparison.storage.compositionOfSupplemental.counterfactualImages.share}%)`);
  md.push(`- sidecar: ${results.comparison.storage.compositionOfSupplemental.sidecar.bytes} bytes (${results.comparison.storage.compositionOfSupplemental.sidecar.share}%)`);
  md.push('', `Time breakdown inside the supplemental run: 2× capture ${timeline.highresCapture.totalMs} ms across ${timeline.highresCapture.byViewport.map((entry) => `${entry.viewportId} ${entry.ms} ms`).join(', ')}; visual experiments ${timeline.visualSpanMs} ms; event span ${timeline.eventSpanMs} ms.`, '');
  md.push('## Studio', '');
  md.push(`- decode median (mobile page): canonical ${results.comparison.studio.decodeCanonicalMs?.toFixed?.(1)} ms, 2× ${results.comparison.studio.decodeSupplementalMs?.toFixed?.(1)} ms`);
  md.push(`- click-to-report load: canonical ${results.comparison.studio.canonicalLoadMs} ms, supplemental ${results.comparison.studio.supplementalLoadMs} ms`);
  md.push(`- one 7-beat subject journey (settle time): canonical ${results.comparison.studio.oneSubjectJourneyMs.canonical} ms, supplemental ${results.comparison.studio.oneSubjectJourneyMs.supplemental} ms`);
  md.push(`- camera target computation (median): canonical ${results.comparison.studio.cameraTargetComputeMs.canonical?.toFixed?.(3)} ms, supplemental ${results.comparison.studio.cameraTargetComputeMs.supplemental?.toFixed?.(3)} ms`);
  md.push(`- heap delta after 3 repeated journeys: canonical ${results.studio.canonical.repeatedJourneys.heapDeltaBytes} bytes, supplemental ${results.studio.supplemental.repeatedJourneys.heapDeltaBytes} bytes`);
  md.push(`- Studio server RSS peak: ${(results.studio.serverRss.peakBytes / 1048576).toFixed(1)} MB`);
  md.push('', '## Defaults', '', results.decision.rationale, '');
  md.push('Raw data: `evidence/phase4.1.5/benchmark.json`.');
  await writeFile(join(OUT, 'benchmark.md'), `${md.join('\n')}\n`, 'utf8');

  console.log(JSON.stringify(results.comparison, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
