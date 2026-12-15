/**
 * HF02 acceptance evidence — captured from the real Studio.
 *
 * Writes into evidence/phase4.1.3-hf02/:
 *   01-observe.png … 07-continue.png   one real runtime capture per guided beat
 *   compare-both-panels.png            the acceptance frame: both panels open at compare
 *   11-manual-inspect.png              manual inspection still works after the journey
 *   12-finding-switch.png              a different recorded finding, no stale surface
 *   reduced-motion.png                 the same journey under prefers-reduced-motion
 *   golden-journey.webm                the complete journey, recorded by the browser
 *   runtime-validation.json            measured geometry, surfaces, console, per beat
 *   beat-regions.json                  the painted evidence region per beat (for the sheet)
 *
 * Requires a running Studio: `npm run studio -- --no-open --port 4400`
 */
import { chromium } from 'playwright';
import { mkdir, writeFile, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.3-hf02';
const VIEWPORT = { width: 1600, height: 1000 };
const BEATS = ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'verify', 'continue'];

await mkdir(OUT, { recursive: true });

const runtime = { viewport: VIEWPORT, base: BASE, beats: {}, console: [], pageErrors: [], failedRequests: [] };

const seed = (page) => page.evaluate(() => {
  const studio = window.__studio;
  const state = studio.state;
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
  return {
    id: finding.id, selector: finding.selector, property: finding.property,
    viewportId: finding.viewportId, measured: finding.actual?.value,
    expected: finding.expected?.value ?? finding.expected, beats: state.beats.length,
  };
});

/** Everything a reviewer would otherwise have to take on trust. */
const measure = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const element = document.querySelector(selector);
    if (!element || element.hidden) return null;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null;
    return {
      left: Math.round(box.left), top: Math.round(box.top),
      right: Math.round(box.right), bottom: Math.round(box.bottom),
      width: Math.round(box.width), height: Math.round(box.height),
    };
  };
  const overlaps = (a, b) => Boolean(a && b
    && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const state = window.__studio.state;
  const camera = window.__studio.cameras.get(state.activeViewportId);
  const viewport = state.model.viewports.get(state.activeViewportId);
  const element = viewport?.elements.get(state.selectedKey);
  const windowRect = document.querySelector('.device .device__window').getBoundingClientRect();
  const projected = element?.rect ? camera.projectRect(element.rect) : null;
  const target = projected ? {
    left: Math.round(windowRect.left + projected.left),
    top: Math.round(windowRect.top + projected.top),
    right: Math.round(windowRect.left + projected.left + projected.width),
    bottom: Math.round(windowRect.top + projected.top + projected.height),
  } : null;
  const rail = rect('#left-rail');
  const drawer = rect('#diagnosis');
  const banner = rect('#beat-banner');
  const imageRect = document.querySelector('.device .page-layer img')?.getBoundingClientRect() ?? null;
  const band = {
    left: Math.max(windowRect.left, rail ? rail.right : windowRect.left),
    right: Math.min(windowRect.right, drawer && document.body.dataset.drawer !== 'closed' ? drawer.left : windowRect.right),
    top: Math.max(windowRect.top, windowRect.top),
    bottom: windowRect.bottom,
  };
  const evidenceRegion = imageRect ? {
    x: Math.round(Math.max(imageRect.left, band.left)),
    y: Math.round(Math.max(imageRect.top, band.top)),
    width: Math.max(0, Math.round(Math.min(imageRect.right, band.right) - Math.max(imageRect.left, band.left))),
    height: Math.max(0, Math.round(Math.min(imageRect.bottom, band.bottom) - Math.max(imageRect.top, band.top))),
  } : null;
  const region = document.querySelector('#context');
  return {
    beat: state.beats?.[state.beat]?.kind ?? null,
    beatIndex: state.beat,
    drawer: document.body.dataset.drawer,
    surface: text('#drawer-surface'),
    stage: rect('#stage'),
    banner,
    bannerHeightVar: getComputedStyle(document.body).getPropertyValue('--banner-h').trim(),
    rail,
    drawerRect: drawer,
    window: { width: Math.round(windowRect.width), height: Math.round(windowRect.height) },
    target,
    imageRect: imageRect ? { width: Math.round(imageRect.width), height: Math.round(imageRect.height) } : null,
    evidenceRegion,
    lens: rect('#inspection-lens'),
    lensState: document.querySelector('#inspection-lens')?.dataset.state ?? null,
    lensText: text('#inspection-lens'),
    contextRect: rect('#context'),
    contextText: region && !region.hidden ? region.textContent.replace(/\s+/g, ' ').trim() : '',
    contextClipped: region && !region.hidden ? region.scrollHeight > region.clientHeight + 1 : null,
    causeShown: Boolean(document.querySelector('#context .cause')),
    proofShown: Boolean(document.querySelector('#context .proof__flow')),
    caption: text('#caption'),
    bannerText: text('#beat-banner'),
    overlays: {
      boxes: document.querySelectorAll('.annotations .anno-box').length,
      arcs: document.querySelectorAll('.annotations .anno-arc').length,
      expectedArcs: document.querySelectorAll('.annotations .anno-arc--expected').length,
      labels: document.querySelectorAll('.annotations .anno-label').length,
    },
    scale: Number(camera.scale.toFixed(3)),
    collisions: {
      lensOverTarget: overlaps(rect('#inspection-lens'), target),
      // The drawer floats over the stage by design; what must never happen is the Lens over the
      // inspected element, or a panel over the banner / the target.
      lensInsidePanel: Boolean(rect('#inspection-lens') && rect('#diagnosis')),
      railOverBanner: overlaps(rail, banner),
      drawerOverBanner: overlaps(drawer, banner),
      drawerOverTarget: overlaps(drawer, target),
      bannerOverTarget: overlaps(banner, target),
    },
    surfaceErrors: state.surfaceErrors,
  };
});

const browser = await chromium.launch();

// ------------------------------------------------------------------ the seven beats
const page = await browser.newPage({ viewport: VIEWPORT });
page.on('console', (message) => { if (message.type() === 'error') runtime.console.push(message.text()); });
page.on('pageerror', (error) => runtime.pageErrors.push(error.message));
page.on('requestfailed', (request) => runtime.failedRequests.push(`${request.url()} :: ${request.failure()?.errorText}`));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
runtime.finding = await seed(page);
if (!runtime.finding) throw new Error('the golden finding is not in the loaded run');

const regions = {};
for (let index = 0; index < BEATS.length; index++) {
  await page.evaluate((target) => window.__studio.goToBeat(target), index);
  await page.waitForTimeout(1500);
  const measured = await measure(page);
  runtime.beats[BEATS[index]] = measured;
  if (measured.evidenceRegion && measured.evidenceRegion.width > 0) regions[BEATS[index]] = measured.evidenceRegion;
  const file = `${String(index + 1).padStart(2, '0')}-${BEATS[index]}.png`;
  await page.screenshot({ path: join(OUT, file), animations: 'disabled' });
  process.stdout.write(`captured ${file}\n`);
}

// both panels open, at the compare beat — the acceptance frame
await page.evaluate(() => window.__studio.goToBeat(3));
await page.waitForTimeout(500);
await page.evaluate(() => {
  if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
  if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
});
await page.waitForTimeout(1600);
runtime.bothPanels = await measure(page);
await page.screenshot({ path: join(OUT, 'compare-both-panels.png'), animations: 'disabled' });
process.stdout.write('captured compare-both-panels.png\n');

// manual inspection still works, and switching finding leaves no stale surface
await page.evaluate(() => {
  window.__studio.stopJourney({ keepBeats: false });
  window.__studio.renderAll();
});
await page.waitForTimeout(900);
runtime.manual = await measure(page);
await page.screenshot({ path: join(OUT, '11-manual-inspect.png'), animations: 'disabled' });
await page.locator('.finding-row', { hasText: '#basic-cta' }).first().click();
await page.waitForTimeout(1500);
runtime.switched = await measure(page);
await page.screenshot({ path: join(OUT, '12-finding-switch.png'), animations: 'disabled' });
process.stdout.write('captured manual inspection and finding switch\n');
await page.close();

// ------------------------------------------------------------------ reduced motion
{
  const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion: 'reduce' });
  const reduced = await context.newPage();
  await reduced.goto(BASE, { waitUntil: 'networkidle' });
  await reduced.waitForTimeout(1700);
  await seed(reduced);
  await reduced.evaluate(() => window.__studio.goToBeat(3));
  await reduced.waitForTimeout(900);
  runtime.reducedMotion = await measure(reduced);
  await reduced.screenshot({ path: join(OUT, 'reduced-motion.png'), animations: 'disabled' });
  process.stdout.write('captured reduced-motion.png\n');
  await context.close();
}

// ------------------------------------------------------------------ recording
{
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: join(OUT, 'recordings'), size: VIEWPORT },
  });
  const recorder = await context.newPage();
  await recorder.goto(BASE, { waitUntil: 'networkidle' });
  await recorder.waitForTimeout(1800);
  await seed(recorder);
  await recorder.evaluate(() => {
    window.__studio.goToBeat(0);
    document.querySelector('#btn-play').click();
  });
  // Durations at 1× sum to 13.8 s; leave a margin for the opening and closing frames.
  await recorder.waitForTimeout(17_500);
  const video = recorder.video();
  await context.close();
  if (video) {
    await video.saveAs(join(OUT, 'golden-journey.webm'));
    const info = await stat(join(OUT, 'golden-journey.webm'));
    runtime.recording = { file: 'golden-journey.webm', bytes: info.size };
    process.stdout.write(`recorded golden-journey.webm (${info.size} bytes)\n`);
    // The staging copy is byte-identical; only the named artifact is delivered.
    await rm(join(OUT, 'recordings'), { recursive: true, force: true });
  } else {
    runtime.recording = null;
  }
}

// ------------------------------------------------------------------ reference window sizes
runtime.referenceSizes = {};
for (const [width, height] of [[1366, 768], [1536, 960], [1600, 1000], [1920, 1080]]) {
  const sized = await browser.newPage({ viewport: { width, height } });
  await sized.goto(BASE, { waitUntil: 'networkidle' });
  await sized.waitForTimeout(1700);
  await seed(sized);
  await sized.evaluate(() => window.__studio.goToBeat(3));
  await sized.waitForTimeout(500);
  await sized.evaluate(() => {
    if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
    if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
  });
  await sized.waitForTimeout(1500);
  runtime.referenceSizes[`${width}x${height}`] = await measure(sized);
  await sized.screenshot({ path: join(OUT, `reference-${width}x${height}.png`), animations: 'disabled' });
  process.stdout.write(`captured reference-${width}x${height}.png\n`);
  await sized.close();
}

await writeFile(join(OUT, 'beat-regions.json'), `${JSON.stringify(regions, null, 2)}\n`);
await writeFile(join(OUT, 'runtime-validation.json'), `${JSON.stringify(runtime, null, 2)}\n`);
console.log(JSON.stringify({
  beats: Object.keys(runtime.beats),
  console: runtime.console.length,
  pageErrors: runtime.pageErrors.length,
  failedRequests: runtime.failedRequests.length,
  collisions: Object.fromEntries(Object.entries(runtime.beats)
    .map(([kind, value]) => [kind, value.collisions])),
}, null, 1));
await browser.close();
