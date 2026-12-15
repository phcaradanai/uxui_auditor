/**
 * Phase 4.1.3 evidence: seven beats, reference sizes, contact sheet, and the opt-in DPR-2
 * fidelity pilot (measurement only — the engine is untouched).
 */
import { chromium } from 'playwright';
import { mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const FIXTURE = 'http://127.0.0.1:4173/workshop.html';
const OUT = 'evidence/phase4.1.3';
await mkdir(OUT, { recursive: true });
await mkdir(join(OUT, 'recordings'), { recursive: true });

const BEATS = ['03-beat-observe', '04-beat-acquire', '05-beat-measure', '06-beat-compare',
  '07-beat-diagnose', '08-beat-verify', '09-beat-continue'];

const browser = await chromium.launch();

// ---------------------------------------------------------------- the seven beats
{
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    state.stepFocus = false;
    window.__studio.renderAll();
    window.__studio.startJourney();
    window.__studio.pause();
  });
  for (let beat = 0; beat < 7; beat++) {
    await page.evaluate((index) => window.__studio.goToBeat(index), beat);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(OUT, `${BEATS[beat]}.png`), animations: 'disabled' });
    process.stdout.write(`captured ${BEATS[beat]}.png\n`);
  }
  await page.evaluate(() => window.__studio.goToBeat(3));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(OUT, '02-journey-complete.png'), animations: 'disabled' });
  process.stdout.write('captured 02-journey-complete.png\n');

  // collision proof with both panels open at Compare
  await page.evaluate(() => {
    if (document.body.dataset.rail === 'closed') document.querySelector('#btn-rail').click();
    if (document.body.dataset.drawer === 'closed') document.querySelector('#btn-drawer').click();
  });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: join(OUT, '10-both-panels-open.png'), animations: 'disabled' });
  const collisions = await page.evaluate(() => {
    const r = (selector) => {
      const element = document.querySelector(selector);
      if (!element || element.hidden) return null;
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    };
    const overlaps = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
    const lens = r('#inspection-lens');
    const readout = r('#stage-readout');
    const rail = r('#left-rail');
    const drawer = r('#diagnosis');
    const banner = r('#beat-banner');
    const win = r('.device .device__window');
    const camera = window.__studio.cameras.get(window.__studio.state.activeViewportId);
    const element = window.__studio.state.model.viewports.get(window.__studio.state.activeViewportId)
      .elements.get(window.__studio.state.selectedKey);
    const projected = camera.projectRect(element.rect);
    const target = {
      left: win.left + projected.left, top: win.top + projected.top,
      right: win.left + projected.left + projected.width,
      bottom: win.top + projected.top + projected.height,
    };
    return {
      railOverLens: overlaps(rail, lens),
      railOverReadout: overlaps(rail, readout),
      drawerOverLens: overlaps(drawer, lens),
      drawerOverReadout: overlaps(drawer, readout),
      lensOverTarget: overlaps(lens, target),
      bannerOverTarget: overlaps(banner, target),
    };
  });
  console.log('collisions:', JSON.stringify(collisions));
  if (errors.length) console.log('errors:', errors.slice(0, 4));
  await page.close();
}
// ---------------------------------------------------------------- reference sizes
for (const [width, height, label] of [[1366, 768, '1366x768'], [1536, 960, '1536x960'], [1920, 1080, '1920x1080']]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1700);
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    window.__studio.renderAll();
    window.__studio.startJourney();
    window.__studio.pause();
    window.__studio.goToBeat(3);
  });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: join(OUT, `11-reference-${label}.png`), animations: 'disabled' });
  process.stdout.write(`captured 11-reference-${label}.png\n`);
  await page.close();
}

// ---------------------------------------------------------------- contact sheet (runtime screenshots only)
{
  const page = await browser.newPage({ viewport: { width: 1600, height: 1180 } });
  const files = BEATS.map(name => `file:///${resolve(OUT, `${name}.png`).replace(/\\/g, '/')}`);
  const titles = ['01 Observe', '02 Acquire', '03 Measure', '04 Compare', '05 Diagnose', '06 Verify', '07 Continue'];
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#070a0e;font-family:system-ui;color:#e7edf6">
    <div style="padding:18px 22px;font:600 15px system-ui">Golden inspection journey — runtime captures, in order</div>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;padding:0 22px 22px">
      ${files.map((file, index) => `<figure style="margin:0;position:relative;border:1px solid #242e3b;border-radius:10px;overflow:hidden">
        <img src="${file}" style="width:100%;display:block">
        <figcaption style="position:absolute;left:8px;top:8px;background:rgba(7,10,14,.9);border:1px solid #2a3542;border-radius:6px;padding:4px 8px;font:600 11px system-ui">${titles[index]}</figcaption>
      </figure>`).join('')}
    </div></body></html>`, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(OUT, '12-contact-sheet.png'), fullPage: true });
  process.stdout.write('captured 12-contact-sheet.png\n');
  await page.close();
}

// ---------------------------------------------------------------- recording
{
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    recordVideo: { dir: join(OUT, 'recordings'), size: { width: 1600, height: 1000 } },
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1700);
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    window.__studio.renderAll();
    document.querySelector('#btn-play').click();
  });
  await page.waitForTimeout(15500);
  const video = page.video();
  await context.close();
  if (video) {
    await video.saveAs(join(OUT, 'recordings', 'golden-journey-4.1.3.webm'));
    process.stdout.write('recorded recordings/golden-journey-4.1.3.webm\n');
  }
}

// ---------------------------------------------------------------- DPR pilot
const pilot = { dpr1: null, dpr2: null, equivalence: null, benchmark: null };
{
  for (const dpr of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    const started = Date.now();
    await page.goto(FIXTURE, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    const state = await page.evaluate(() => {
      const card = document.querySelector('#card-basic');
      const style = getComputedStyle(card);
      const rect = card.getBoundingClientRect();
      return {
        mediaQueries: {
          narrow: matchMedia('(max-width: 480px)').matches,
          wide: matchMedia('(min-width: 1024px)').matches,
        },
        cardRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        radii: [style.borderTopLeftRadius, style.borderTopRightRadius],
        fontSize: getComputedStyle(document.querySelector('#hero-note') ?? card).fontSize,
        devicePixelRatio: window.devicePixelRatio,
        documentHeight: document.documentElement.scrollHeight,
      };
    });
    const buffer = await page.screenshot({ fullPage: true });
    const elapsed = Date.now() - started;
    const file = join(OUT, `pilot-dpr${dpr}.png`);
    await writeFile(file, buffer);
    const info = await stat(file);
    pilot[`dpr${dpr}`] = {
      ...state,
      pngBytes: info.size,
      captureMs: elapsed,
      pixelSize: `${375 * dpr}×${Math.round(state.documentHeight * dpr)}`,
    };
    await context.close();
  }
  pilot.equivalence = {
    sameMediaQueries: JSON.stringify(pilot.dpr1.mediaQueries) === JSON.stringify(pilot.dpr2.mediaQueries),
    sameGeometry: JSON.stringify(pilot.dpr1.cardRect) === JSON.stringify(pilot.dpr2.cardRect),
    sameRadii: JSON.stringify(pilot.dpr1.radii) === JSON.stringify(pilot.dpr2.radii),
    sameFontSize: pilot.dpr1.fontSize === pilot.dpr2.fontSize,
    sameDocumentHeight: Math.abs(pilot.dpr1.documentHeight - pilot.dpr2.documentHeight) < 1,
  };
  // Source pixels per screen pixel at the Focus magnification measured in the Studio (~2x).
  pilot.benchmark = {
    focusMagnification: 2.0,
    dpr1SourcePxPerScreenPx: 1 / 2.0,
    dpr2SourcePxPerScreenPx: 2 / 2.0,
    bytesRatio: Number((pilot.dpr2.pngBytes / pilot.dpr1.pngBytes).toFixed(2)),
    captureTimeRatio: Number((pilot.dpr2.captureMs / pilot.dpr1.captureMs).toFixed(2)),
  };
  await writeFile(join(OUT, 'dpr-pilot.json'), `${JSON.stringify(pilot, null, 2)}\n`);
  console.log('pilot:', JSON.stringify(pilot.benchmark), JSON.stringify(pilot.equivalence));
}

await browser.close();
console.log('phase 4.1.3 evidence complete');
