import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

/**
 * Phase 4.1.5 / work packages B, H, I — resolution-aware camera and supplemental page layer.
 *
 * Measured in the running Studio:
 *   - the workshop run captures supplemental 2x evidence and the stage paints it without changing
 *     the CSS geometry or moving a single overlay;
 *   - a playhead before the capture event shows canonical evidence; after it, 2x;
 *   - the guided magnification cap is derived from recorded raster detail and display DPR;
 *   - a tampered, foreign or incompatible sidecar is rejected client-side (canonical fallback);
 *   - a canonical-only Studio and an older recording without a sidecar keep the 1x behaviour.
 */

const PORT = 4481;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
let child = null;
let runsDir = null;
let browser = null;
let page = null;
let runId = null;

async function waitForHealth(base, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* not up */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`studio at ${base} did not become healthy`);
}

async function spawnStudio(port, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), `studio-415-camera-${port}-`));
  const childProcess = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(port)], {
    cwd: ROOT,
    env: { ...process.env, STUDIO_RUNS: dir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { childProcess, dir, base: `http://127.0.0.1:${port}` };
}

async function stopStudio(studio) {
  if (studio.childProcess.exitCode === null) {
    studio.childProcess.kill();
    await new Promise((resolve) => {
      studio.childProcess.once('close', resolve);
      setTimeout(resolve, 3000);
    });
  }
  await rm(studio.dir, { recursive: true, force: true });
}

async function runWorkshop(target, fixtureLabel = 'Inspection workshop') {
  await target.goto(BASE, { waitUntil: 'networkidle' });
  await target.locator('.fixture', { hasText: fixtureLabel }).click();
  await target.locator('#btn-run').click();
  await target.waitForFunction(
    () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
      && document.querySelectorAll('.finding-row').length > 0,
    null, { timeout: 240_000 },
  );
  await target.waitForTimeout(1800);
}

/** Read the Studio's live view of the supplemental model and the stage. */
const inspect = (target) => target.evaluate(() => {
  const studio = window.__studio;
  const state = studio.state;
  const viewportId = state.activeViewportId;
  const rig = studio.rigs.get(viewportId);
  const entry = state.model.viewports.get(viewportId);
  const camera = studio.cameras.get(viewportId);
  const imageRect = rig?.image?.getBoundingClientRect();
  const layerRect = rig?.layer?.getBoundingClientRect();
  const badge = document.querySelector('#stage-detail');
  return {
    runId: state.runId,
    activeViewportId: viewportId,
    supplemental: Boolean(state.supplemental),
    problems: state.supplementalProblems,
    pages2x: [...(state.model.pages2x?.keys() ?? [])],
    counterfactuals: state.model.counterfactuals?.size ?? 0,
    hiresEvents: [...(state.model.hiresAvailability?.entries() ?? [])],
    cfEvents: [...(state.model.cfAvailability?.entries() ?? [])].length,
    imageSrc: rig?.image?.getAttribute('src') ?? null,
    natural: [rig?.image?.naturalWidth ?? 0, rig?.image?.naturalHeight ?? 0],
    imageDensity: rig?.image?.dataset?.density ?? null,
    deviceDetail: rig?.device?.dataset?.detail ?? null,
    badgeVisible: Boolean(badge && !badge.hidden),
    badgeText: badge?.textContent ?? '',
    cameraDensity: camera?.sourceDensity ?? null,
    cameraCap: camera?.usefulMaxScale ?? null,
    cameraScale: camera?.scale ?? null,
    displayDpr: window.devicePixelRatio,
    guidedCap: studio.guidedMaxScale(),
    pageDensity: studio.pageDensityFor(viewportId),
    document: entry ? { width: entry.pageSize?.width ?? entry.width, height: entry.pageSize?.height ?? entry.height } : null,
    imageBox: imageRect ? { w: imageRect.width, h: imageRect.height, x: imageRect.x, y: imageRect.y } : null,
    layerBox: layerRect ? { w: layerRect.width, h: layerRect.height } : null,
  };
});

async function waitForDensity(target, viewportId, density) {
  await target.waitForFunction(({ id, value }) => {
    const studio = window.__studio;
    const rig = studio.rigs.get(id);
    return rig?.image?.dataset?.density === String(value)
      && rig.image.complete && rig.image.naturalWidth > 0;
  }, { id: viewportId, value: density }, { timeout: 20_000 });
}

before(async () => {
  const studio = await spawnStudio(PORT);
  child = studio.childProcess;
  runsDir = studio.dir;
  await waitForHealth(BASE);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await runWorkshop(page);
  runId = await page.evaluate(() => window.__studio.state.runId);
});

after(async () => {
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(resolve, 3000);
    });
  }
  if (runsDir) await rm(runsDir, { recursive: true, force: true });
});

test('the Studio records 2x page evidence and paints it at the recorded CSS size', async () => {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(health.evidence, 'supplemental');
  await waitForDensity(page, 'mobile', 2);
  const shown = await inspect(page);
  assert.equal(shown.supplemental, true);
  assert.deepEqual(shown.problems, []);
  assert.deepEqual(shown.pages2x.sort(), ['desktop', 'mobile', 'tablet']);
  assert.equal(shown.counterfactuals, 7);
  assert.ok(shown.imageSrc.includes('/files/supplemental/pages/mobile@2x.png'), shown.imageSrc);
  assert.equal(shown.imageDensity, '2');
  assert.equal(shown.deviceDetail, '2x');
  assert.equal(shown.badgeVisible, true);
  assert.match(shown.badgeText, /Detail 2×/);
  assert.equal(shown.cameraDensity, 2);
  assert.equal(shown.cameraCap, 2);
  // 2x raster: the natural size is twice the recorded CSS document.
  assert.deepEqual(shown.natural, [shown.document.width * 2, shown.document.height * 2]);
  assert.equal(shown.natural[0] / shown.document.width, 2);
  // The page layer still occupies exactly the recorded CSS document scaled by the camera.
  assert.ok(Math.abs(shown.imageBox.w / shown.cameraScale - shown.document.width) < 1,
    `image CSS width ${shown.imageBox.w} at scale ${shown.cameraScale} maps to ${(shown.imageBox.w / shown.cameraScale).toFixed(1)} CSS px vs document ${shown.document.width}`);
  assert.ok(Math.abs(shown.imageBox.h / shown.cameraScale - shown.document.height) < 1);
  assert.ok(Math.abs(shown.layerBox.w - shown.imageBox.w) < 1, 'the page layer and the image share one box');

  // Both files are served from this run, and the sidecar checksums describe them.
  const sidecar = JSON.parse(await readFile(join(runsDir, runId, 'supplemental.json'), 'utf8'));
  const pageEntry = sidecar.pages.find((entry) => entry.viewportId === 'mobile');
  assert.equal(pageEntry.canonicalReplaced ?? sidecar.capture.canonicalReplaced, false);
  const canonicalBytes = await (await fetch(`${BASE}/api/runs/${runId}/files/viewports/mobile/page.png`)).arrayBuffer();
  const hdBytes = await (await fetch(`${BASE}/api/runs/${runId}/files/supplemental/pages/mobile@2x.png`)).arrayBuffer();
  assert.equal(createHash('sha256').update(Buffer.from(hdBytes)).digest('hex'), pageEntry.sha256);
  const canonicalPng = PNG.sync.read(Buffer.from(canonicalBytes));
  const hdPng = PNG.sync.read(Buffer.from(hdBytes));
  assert.deepEqual([canonicalPng.width, canonicalPng.height], [shown.document.width, shown.document.height]);
  assert.deepEqual([hdPng.width, hdPng.height], [shown.document.width * 2, shown.document.height * 2]);
  assert.equal(pageEntry.canonical.sha256, createHash('sha256').update(Buffer.from(canonicalBytes)).digest('hex'));
});

test('chronological availability: before the high-resolution capture event the stage shows canonical evidence', async () => {
  const indexes = await page.evaluate(() => {
    const events = window.__studio.state.events;
    return {
      canonical: events.findIndex((event) => event.type === 'page.captured' && event.viewportId === 'mobile'),
      highres: events.findIndex((event) => event.type === 'page.highres.captured' && (event.payload?.viewportId ?? event.viewportId) === 'mobile'),
      visualFor: Object.fromEntries(window.__studio.state.report.causes.map((cause) => [
        cause.id,
        events.findIndex((event) => event.type === 'cause.counterfactual.visual' && event.payload?.causeId === cause.id),
      ])),
    };
  });
  assert.ok(indexes.canonical >= 0 && indexes.highres > indexes.canonical, JSON.stringify(indexes));

  // Seek to the canonical capture, before the supplemental capture is recorded.
  const early = await page.evaluate(async (index) => {
    const studio = window.__studio;
    studio.seek(index);
    studio.state.activeViewportId = 'mobile';
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const rig = studio.rigs.get('mobile');
    return {
      density: studio.pageDensityFor('mobile'),
      artifact: studio.pageArtifactFor('mobile') === null,
      src: rig?.image?.getAttribute('src') ?? null,
      dataset: rig?.image?.dataset?.density ?? null,
      badge: document.querySelector('#stage-detail')?.hidden ?? null,
      cameraDensity: studio.cameras.get('mobile')?.sourceDensity ?? null,
    };
  }, indexes.canonical);
  assert.equal(early.artifact, true);
  assert.equal(early.density, 1);
  assert.ok(early.src.includes('/files/viewports/mobile/page.png'), early.src);
  assert.equal(early.dataset, '1');
  assert.equal(early.badge, true);
  assert.equal(early.cameraDensity, 1);

  // The counterfactual visuals are also gated by their own capture events.
  const radiusCause = await page.evaluate(() => {
    const cause = window.__studio.state.report.causes.find((entry) => entry.property === 'border-top-left-radius'
      && entry.affected?.some((item) => item.selector === '#card-basic'));
    return { id: cause.id, visualIndex: window.__studio.state.events.findIndex((event) => event.type === 'cause.counterfactual.visual' && event.payload?.causeId === cause.id) };
  });
  assert.ok(radiusCause.visualIndex > 0);
  const pending = await page.evaluate(async ({ causeId, index }) => {
    const studio = window.__studio;
    studio.seek(index);
    studio.state.activeViewportId = 'mobile';
    studio.state.selectedKey = '#card-basic';
    studio.state.selectedProperty = 'border-top-left-radius';
    studio.state.focusKey = '#card-basic';
    studio.renderAll();
    await new Promise((resolve) => setTimeout(resolve, 250));
    return {
      status: studio.counterfactualVisualState(causeId).status,
      visualBlocks: document.querySelectorAll('#inspector .cf').length,
      proof: document.querySelectorAll('#inspector .proof').length,
    };
  }, { causeId: radiusCause.id, index: radiusCause.visualIndex - 1 });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.visualBlocks, 0, 'no experimental image is revealed before its capture event');
  assert.equal(pending.proof, 1, 'the numeric counterfactual remains available');

  // Back at the end of the recording: 2x evidence and visual counterfactuals are available.
  await page.evaluate(() => { window.__studio.seek(window.__studio.state.events.length - 1); window.__studio.renderAll(); });
  await waitForDensity(page, 'mobile', 2);
  const restored = await inspect(page);
  assert.equal(restored.imageDensity, '2');
  assert.equal(restored.badgeVisible, true);
  assert.deepEqual(restored.problems, []);
  assert.equal(await page.evaluate(({ causeId }) => window.__studio.counterfactualVisualState(causeId).status, { causeId: radiusCause.id }), 'available');
});

test('switching between canonical and 2x evidence moves neither the overlays nor the page layer', async () => {
  const measure = () => page.evaluate(() => {
    const rect = (node) => {
      const box = node?.getBoundingClientRect();
      return box ? { x: Math.round(box.x * 10) / 10, y: Math.round(box.y * 10) / 10, w: Math.round(box.width * 10) / 10, h: Math.round(box.height * 10) / 10 } : null;
    };
    const studio = window.__studio;
    const device = document.querySelector('.device[data-active="true"]');
    return {
      annotation: rect(device?.querySelector('.anno-box.is-selected')),
      annotationCount: device?.querySelectorAll('.anno-box').length ?? 0,
      image: rect(studio.rigs.get('mobile')?.image),
      layer: rect(studio.rigs.get('mobile')?.layer),
      density: studio.rigs.get('mobile')?.image?.dataset?.density ?? null,
    };
  });
  await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.stopJourney({ keepBeats: false });
    studio.seek(state.events.length - 1);
    state.activeViewportId = 'mobile';
    state.selectedKey = '#card-basic';
    state.selectedProperty = 'border-top-left-radius';
    state.focusKey = '#card-basic';
    studio.renderAll();
    studio.focusSelection();
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  await waitForDensity(page, 'mobile', 2);
  const withHires = await measure();
  assert.equal(withHires.density, '2');
  assert.ok(withHires.annotation, 'the selected annotation is drawn');
  assert.equal(withHires.annotationCount, 1, 'only the selected element keeps an overlay box');

  // Force canonical on the same view: the camera and the model do not change, only the bitmap.
  const switched = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    window.__savedPages2x = new Map(state.model.pages2x);
    state.model.pages2x.delete('mobile');
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { density: studio.rigs.get('mobile')?.image?.dataset?.density ?? null };
  });
  assert.equal(switched.density, '1');
  const withCanonical = await measure();
  assert.equal(withCanonical.density, '1');
  assert.deepEqual(withCanonical.annotation, withHires.annotation, 'annotations must not drift when the bitmap changes');
  assert.deepEqual(withCanonical.image, withHires.image, 'the page image keeps its CSS box');
  assert.deepEqual(withCanonical.layer, withHires.layer, 'the page layer keeps its CSS box');
  assert.deepEqual(withCanonical.image, withCanonical.layer, 'the image fills the page layer exactly');
  const restored = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    state.model.pages2x = window.__savedPages2x;
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 700));
    return studio.rigs.get('mobile')?.image?.dataset?.density ?? null;
  });
  assert.equal(restored, '2');
  await waitForDensity(page, 'mobile', 2);
  assert.deepEqual((await measure()).annotation, withHires.annotation, 'restoring 2x evidence does not move the overlay');
});

test('the guided magnification cap is derived from raster detail and the display DPR', async () => {
  const rules = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.seek(state.events.length - 1);
    state.activeViewportId = 'mobile';
    state.selectedKey = '#card-basic';
    state.selectedProperty = 'border-top-left-radius';
    state.focusKey = '#card-basic';
    studio.renderAll();
    studio.startJourney();
    studio.pause();
    const camera = studio.cameras.get('mobile');
    const before = { guided: studio.guidedMaxScale(), cameraCap: camera.usefulMaxScale, cameraDensity: camera.sourceDensity };
    camera.setContext({ sourceDensity: 2, displayDpr: 2 });
    const dpr2 = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 2, displayDpr: 1.25 });
    const dpr125 = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 2, displayDpr: 1 });
    const dpr1 = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 1, displayDpr: 2 });
    const canonicalOnRetina = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 4, displayDpr: 1 });
    const fourX = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 8, displayDpr: 1 });
    const capped = camera.usefulMaxScale;
    camera.setContext({ sourceDensity: 2, displayDpr: 1 });
    // Without supplemental evidence the cap falls back to the canonical 1x rule.
    const saved = new Map(state.model.pages2x);
    const savedEvents = new Map(state.model.hiresAvailability);
    state.model.pages2x.clear();
    state.model.hiresAvailability.clear();
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const fallback = { guided: studio.guidedMaxScale(), cameraDensity: studio.cameras.get('mobile').sourceDensity };
    state.model.pages2x = saved;
    state.model.hiresAvailability = savedEvents;
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 450));
    const restored = { guided: studio.guidedMaxScale(), cameraDensity: studio.cameras.get('mobile').sourceDensity };
    studio.stopJourney({ keepBeats: false });
    return { before, dpr2, dpr125, dpr1, canonicalOnRetina, fourX, capped, fallback, restored };
  });
  assert.deepEqual(rules.before, { guided: 2, cameraCap: 2, cameraDensity: 2 });
  assert.equal(rules.dpr2, 1, 'a 2x capture on a 2x display has no extra detail to spend');
  assert.equal(rules.dpr125, 1.6, '2 / 1.25 = 1.6 useful scale');
  assert.equal(rules.dpr1, 2);
  assert.equal(rules.canonicalOnRetina, 1, 'the cap is never below the historical 1x rule');
  assert.equal(rules.fourX, 4);
  assert.equal(rules.capped, 4, 'the derived cap is clamped at 4');
  assert.deepEqual(rules.fallback, { guided: 1, cameraDensity: 1 });
  assert.deepEqual(rules.restored, { guided: 2, cameraDensity: 2 });
});

test('a tampered, foreign or incompatible sidecar is rejected client-side and the canonical evidence is shown', async () => {
  const outcome = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.stopJourney({ keepBeats: false });
    studio.seek(state.events.length - 1);
    state.activeViewportId = 'mobile';
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const savedSidecar = state.supplemental;
    const savedProblems = [...state.supplementalProblems];
    const clone = () => JSON.parse(JSON.stringify(savedSidecar));
    const attempt = async (mutate) => {
      const sidecar = clone();
      mutate?.(sidecar);
      state.supplemental = sidecar;
      state.supplementalProblems = [];
      studio.applySupplemental(state.model);
      studio.renderAll();
      studio.syncDeviceAssets();
      await new Promise((resolve) => setTimeout(resolve, 450));
      const rig = studio.rigs.get('mobile');
      return {
        pages: [...state.model.pages2x.keys()],
        problems: [...state.supplementalProblems],
        src: rig?.image?.getAttribute('src') ?? null,
        density: rig?.image?.dataset?.density ?? null,
        cameraDensity: studio.cameras.get('mobile')?.sourceDensity ?? null,
        guidedCap: studio.pageDensityFor('mobile'),
        badge: document.querySelector('#stage-detail')?.hidden ?? null,
      };
    };

    // 1. The sidecar says the page state is not equivalent to the canonical capture.
    const notEquivalent = await attempt((sidecar) => {
      sidecar.pages.find((entry) => entry.viewportId === 'mobile').compatibility.equivalent = false;
    });
    // 2. The sidecar raster does not match CSS x density.
    const rasterMismatch = await attempt((sidecar) => {
      sidecar.pages.find((entry) => entry.viewportId === 'mobile').raster.width += 1;
    });
    // 3. The sidecar describes a different canonical snapshot.
    const canonicalMismatch = await attempt((sidecar) => {
      sidecar.pages.find((entry) => entry.viewportId === 'mobile').canonical.sha256 = 'f'.repeat(64);
    });
    // 4. A sidecar from another run.
    const foreignRun = await attempt((sidecar) => { sidecar.runId = 'another-run'; });
    // 5. A counterfactual record whose images point outside its own directory loses the images and
    //    stops claiming a visual pair; the numbers stay, the pictures do not.
    const counterfactualPaths = (() => {
      const sidecar = clone();
      const target = sidecar.counterfactuals.find((entry) => entry.images?.before && entry.images?.after);
      if (!target) return { skipped: true };
      target.images.before.path = 'viewports/mobile/page.png';
      state.supplemental = sidecar;
      state.supplementalProblems = [];
      studio.applySupplemental(state.model);
      const entry = state.model.counterfactuals.get(target.causeId);
      const result = {
        hasBefore: Boolean(entry?.images?.before),
        hasAfter: Boolean(entry?.images?.after),
        outcome: entry?.outcome ?? null,
        aligned: entry?.aligned ?? null,
        problems: [...state.supplementalProblems],
      };
      // Restore before continuing.
      state.supplemental = savedSidecar;
      state.supplementalProblems = savedProblems;
      studio.applySupplemental(state.model);
      return result;
    })();
    // 5. Malformed / foreign sidecars are ignored by the loader entirely.
    const loader = {
      valid: studio.validSidecar(savedSidecar, state.runId) !== null,
      foreign: studio.validSidecar(savedSidecar, 'other-run') === null,
      wrongKind: studio.validSidecar({ ...savedSidecar, kind: 'report' }, state.runId) === null,
      nullSidecar: studio.validSidecar(null, state.runId) === null,
    };
    // Restore the real sidecar: 2x evidence returns.
    state.supplemental = savedSidecar;
    state.supplementalProblems = savedProblems;
    studio.applySupplemental(state.model);
    studio.renderAll();
    studio.syncDeviceAssets();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const restored = {
      pages: [...state.model.pages2x.keys()],
      problems: [...state.supplementalProblems],
      density: studio.rigs.get('mobile')?.image?.dataset?.density ?? null,
    };
    return { notEquivalent, rasterMismatch, canonicalMismatch, foreignRun, counterfactualPaths, loader, restored };
  });
  for (const [name, result] of Object.entries({
    notEquivalent: outcome.notEquivalent,
    rasterMismatch: outcome.rasterMismatch,
    canonicalMismatch: outcome.canonicalMismatch,
    foreignRun: outcome.foreignRun,
  })) {
    assert.equal(result.pages.includes('mobile'), false, `${name}: the rejected viewport must not be used`);
    assert.ok(result.problems.length > 0, `${name}: the reason is recorded`);
    assert.ok(result.src.includes('/files/viewports/mobile/page.png'), `${name}: canonical image is shown`);
    assert.equal(result.density, '1', `${name}: canonical density`);
    assert.equal(result.cameraDensity, 1, `${name}: the camera loses the detail claim`);
    assert.equal(result.badge, true, `${name}: the detail badge is hidden`);
  }
  assert.match(outcome.notEquivalent.problems[0], /page state not established as equivalent/);
  assert.match(outcome.rasterMismatch.problems[0], /raster does not equal CSS × density/);
  assert.match(outcome.canonicalMismatch.problems[0], /canonical snapshot hash differs/);
  assert.match(outcome.foreignRun.problems[0], /belongs to run another-run/);
  // A counterfactual image outside its own directory is not shown, and no visual pair is claimed.
  assert.equal(outcome.counterfactualPaths.skipped ?? false, false);
  assert.equal(outcome.counterfactualPaths.hasBefore, false, 'the rejected image is dropped');
  assert.equal(outcome.counterfactualPaths.hasAfter, true, 'the untouched image stays');
  assert.equal(outcome.counterfactualPaths.aligned, false, 'a pair that lost an image cannot be aligned');
  assert.equal(outcome.counterfactualPaths.outcome, 'numeric-only', 'the cause falls back to numeric wording');
  assert.ok(outcome.counterfactualPaths.problems.some((problem) => /before image rejected/.test(problem)),
    outcome.counterfactualPaths.problems.join('; '));
  assert.deepEqual(outcome.loader, { valid: true, foreign: true, wrongKind: true, nullSidecar: true });
  assert.deepEqual(outcome.restored.pages.sort(), ['desktop', 'mobile', 'tablet']);
  assert.deepEqual(outcome.restored.problems, []);
  assert.equal(outcome.restored.density, '2');
});

test('an older recording without a sidecar loaded into the supplemental Studio falls back to canonical evidence', { timeout: 300_000 }, async () => {
  // Produce a 4.1.4-shaped run (no supplemental evidence) while the Studio's fixture server is up.
  // The Studio only serves artifact paths for hex run ids (UUID-shaped); use one so the canonical
  // image is actually loadable in this test.
  const oldRunId = '1e6ac1d0-4150-4000-8000-000000000001';
  const oldOut = join(runsDir, oldRunId);
  const legacy = await new Promise((resolve) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', 'config/workshop-v4.json', '--out', oldOut,
      '--record', '--capture-page', '--run-id', oldRunId,
    ], (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stderr }));
  });
  assert.equal(legacy.status, 1, legacy.stderr);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator(`.run-item[data-run-id="${oldRunId}"]`).click();
  await page.waitForFunction((id) => window.__studio.state.runId === id
    && window.__studio.state.report && document.querySelectorAll('.finding-row').length > 0, oldRunId, { timeout: 60_000 });
  await page.waitForTimeout(1200);
  const state = await page.evaluate(() => {
    const studio = window.__studio;
    const snapshot = studio.state;
    studio.seek(snapshot.events.length - 1);
    snapshot.activeViewportId = 'mobile';
    snapshot.selectedKey = '#card-basic';
    snapshot.selectedProperty = 'border-top-left-radius';
    snapshot.focusKey = '#card-basic';
    studio.renderAll();
    const rig = studio.rigs.get('mobile');
    return {
      supplemental: snapshot.supplemental,
      requested: snapshot.model.supplementalRequested,
      problems: snapshot.supplementalProblems,
      pages: [...(snapshot.model.pages2x?.keys() ?? [])],
      src: rig?.image?.getAttribute('src') ?? null,
      natural: [rig?.image?.naturalWidth ?? 0, rig?.image?.naturalHeight ?? 0],
      complete: Boolean(rig?.image?.complete),
      density: rig?.image?.dataset?.density ?? null,
      badgeHidden: document.querySelector('#stage-detail')?.hidden ?? null,
      cameraDensity: studio.cameras.get('mobile')?.sourceDensity ?? null,
      visualBlocks: document.querySelectorAll('#inspector .cf').length,
      proof: document.querySelectorAll('#inspector .proof').length,
    };
  });
  assert.equal(state.supplemental, null);
  assert.equal(state.requested, false);
  assert.deepEqual(state.problems, []);
  assert.deepEqual(state.pages, []);
  assert.ok(state.src.includes('/files/viewports/mobile/page.png'), state.src);
  assert.equal(state.complete, true, 'the legacy canonical image actually loads');
  assert.ok(state.natural[0] > 0 && state.natural[1] > 0, 'the legacy canonical image has real pixels');
  assert.equal(state.density, '1');
  assert.equal(state.badgeHidden, true);
  assert.equal(state.cameraDensity, 1);
  assert.equal(state.visualBlocks, 0, 'an old recording has no experimental images to show');
  assert.equal(state.proof, 1, 'its numeric counterfactual is still presented');

  const verify = await page.evaluate(() => {
    const studio = window.__studio;
    studio.startJourney();
    studio.pause();
    studio.goToBeat(5);
    return {
      kind: studio.contextBeat()?.kind ?? null,
      visual: document.querySelectorAll('.cf').length,
      proof: document.querySelectorAll('#context .proof').length,
      cap: studio.guidedMaxScale(),
      region: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    };
  });
  assert.equal(verify.kind, 'verify');
  assert.equal(verify.visual, 0);
  assert.equal(verify.proof, 1);
  assert.equal(verify.cap, 1, 'an old recording keeps the historical 1x guided cap');
  assert.match(verify.region, /counterfactual/i);
});

test('a canonical-only Studio keeps the 1x path and records no supplemental evidence', { timeout: 300_000 }, async () => {
  // Port 4173 is a global singleton: the primary Studio must release it before a second Studio starts.
  await browser?.close();
  browser = null;
  page = null;
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(resolve, 3000);
    });
    child = null;
  }
  await new Promise((resolve) => setTimeout(resolve, 800));
  const studio = await spawnStudio(4482, { STUDIO_EVIDENCE: 'canonical' });
  let browserLocal = null;
  try {
    await waitForHealth(studio.base);
    const health = await (await fetch(`${studio.base}/api/health`)).json();
    assert.equal(health.evidence, 'canonical');
    browserLocal = await chromium.launch();
    const target = await browserLocal.newPage({ viewport: { width: 1600, height: 1000 } });
    await target.goto(studio.base, { waitUntil: 'networkidle' });
    await target.locator('.fixture', { hasText: 'Inspection workshop' }).click();
    await target.locator('#btn-run').click();
    await target.waitForFunction(
      () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
        && document.querySelectorAll('.finding-row').length > 0,
      null, { timeout: 240_000 },
    );
    await target.waitForTimeout(1500);
    const state = await target.evaluate(() => {
      const studio = window.__studio;
      const snapshot = studio.state;
      const rig = studio.rigs.get(snapshot.activeViewportId);
      return {
        runId: snapshot.runId,
        supplemental: snapshot.supplemental,
        requested: snapshot.model.supplementalRequested,
        pages: [...(snapshot.model.pages2x?.keys() ?? [])],
        src: rig?.image?.getAttribute('src') ?? null,
        density: rig?.image?.dataset?.density ?? null,
        detail: rig?.device?.dataset?.detail ?? null,
        badgeHidden: document.querySelector('#stage-detail')?.hidden ?? null,
        cameraDensity: studio.cameras.get(snapshot.activeViewportId)?.sourceDensity ?? null,
        hiresEvents: snapshot.events.filter((event) => event.type === 'page.highres.captured').length,
        visualEvents: snapshot.events.filter((event) => event.type === 'cause.counterfactual.visual').length,
      };
    });
    assert.equal(state.supplemental, null);
    assert.equal(state.requested, false);
    assert.deepEqual(state.pages, []);
    assert.ok(state.src.includes('/files/viewports/'), state.src);
    assert.equal(state.density, '1');
    assert.equal(state.detail, '1x');
    assert.equal(state.badgeHidden, true);
    assert.equal(state.cameraDensity, 1);
    assert.equal(state.hiresEvents, 0);
    assert.equal(state.visualEvents, 0);
    // The numeric counterfactual still works: verify beat shows the proof, not images.
    const verify = await target.evaluate(() => {
      const studio = window.__studio;
      const snapshot = studio.state;
      studio.seek(snapshot.events.length - 1);
      snapshot.activeViewportId = 'mobile';
      snapshot.selectedKey = '#card-basic';
      snapshot.selectedProperty = 'border-top-left-radius';
      snapshot.focusKey = '#card-basic';
      studio.renderAll();
      studio.startJourney();
      studio.pause();
      studio.goToBeat(5);
      return {
        kind: studio.contextBeat()?.kind ?? null,
        visual: document.querySelectorAll('.cf').length,
        proof: document.querySelectorAll('#context .proof').length,
        cap: studio.guidedMaxScale(),
        region: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      };
    });
    assert.equal(verify.kind, 'verify');
    assert.equal(verify.visual, 0, 'no visual counterfactual is invented for a canonical-only run');
    assert.equal(verify.proof, 1, 'the numeric proof is shown');
    assert.equal(verify.cap, 1);
    assert.match(verify.region, /counterfactual/i);
    // The run directory contains no sidecar.
    const sidecarResponse = await fetch(`${studio.base}/api/runs/${state.runId}/files/supplemental.json`);
    assert.notEqual(sidecarResponse.status, 200, 'no supplemental.json is written in canonical mode');
  } finally {
    await browserLocal?.close();
    await stopStudio(studio);
  }
});
