/**
 * Phase 4.1.2 — golden journey capture.
 * Runs the seven-beat inspection for #card-basic / border-top-left-radius and screenshots
 * every beat, then records the uninterrupted journey, an interruption/resume clip and a
 * reduced-motion clip.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.2';
await mkdir(OUT, { recursive: true });
await mkdir(join(OUT, 'recordings'), { recursive: true });

const BEAT_SHOTS = ['03-beat-observe', '04-beat-acquire', '05-beat-measure', '06-beat-compare',
  '07-beat-diagnose', '08-beat-verify', '09-beat-continue'];

const browser = await chromium.launch();

async function open({ width = 1600, height = 1000, reducedMotion = 'no-preference', video = false } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion,
    ...(video ? { recordVideo: { dir: join(OUT, 'recordings'), size: { width, height } } } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { context, page, errors };
}

async function selectGolden(page) {
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
    state.activeViewportId = finding.viewportId;
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    state.stepFocus = false;
    window.__studio.renderAll();
  });
  await page.waitForTimeout(500);
}

async function playAndCapture(page) {
  await page.evaluate(() => document.querySelector('#btn-play').click());
  const seen = new Set();
  for (let tick = 0; tick < 40 && seen.size < 7; tick++) {
    await page.waitForTimeout(350);
    const beat = await page.evaluate(() => window.__studio.state.beat);
    if (beat >= 0 && beat < 7 && !seen.has(beat)) {
      seen.add(beat);
      await page.screenshot({ path: join(OUT, `${BEAT_SHOTS[beat]}.png`), animations: 'disabled' });
      process.stdout.write(`captured ${BEAT_SHOTS[beat]}\n`);
    }
  }
}

// ---------------------------------------------------------------- beats + reference sizes
{
  const { context, page, errors } = await open();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: join(OUT, '00-baseline.png'), animations: 'disabled' });
  process.stdout.write('captured 00-baseline.png\n');
  await selectGolden(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(OUT, '01-composition-fixed.png'), animations: 'disabled' });
  process.stdout.write('captured 01-composition-fixed.png\n');
  await playAndCapture(page);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(OUT, '10-journey-complete.png'), animations: 'disabled' });
  process.stdout.write('captured 10-journey-complete.png\n');
  if (errors.length) console.log('errors:', errors.slice(0, 4));
  await context.close();
}

for (const [width, height, label] of [[1366, 768, '1366x768'], [1536, 960, '1536x960'], [1920, 1080, '1920x1080']]) {
  const { context, page } = await open({ width, height });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1700);
  await selectGolden(page);
  await page.waitForTimeout(900);
  await page.evaluate(() => document.querySelector('#btn-play').click());
  await page.waitForTimeout(3200);
  await page.screenshot({ path: join(OUT, `11-reference-${label}.png`), animations: 'disabled' });
  process.stdout.write(`captured 11-reference-${label}.png\n`);
  await context.close();
}

// ---------------------------------------------------------------- recordings
async function record(name, run) {
  const { context, page, errors } = await open({ video: true });
  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1700);
    await selectGolden(page);
    await run(page);
  } finally {
    const video = page.video();
    await context.close();
    if (video) {
      await video.saveAs(join(OUT, 'recordings', `${name}.webm`));
      process.stdout.write(`recorded recordings/${name}.webm\n`);
    }
    if (errors.length) console.log(`errors in ${name}:`, errors.slice(0, 3));
  }
}

await record('golden-journey', async (page) => {
  await page.evaluate(() => document.querySelector('#btn-play').click());
  await page.waitForTimeout(6000);
  await page.evaluate(() => {
    const all = document.querySelectorAll('.cause details');
    all[all.length - 1]?.click();
  });
  await page.waitForTimeout(9000);
});

await record('interruption-resume', async (page) => {
  await page.evaluate(() => document.querySelector('#btn-play').click());
  await page.waitForTimeout(2400);
  await page.evaluate(() => document.querySelector('#btn-play').click());  // pause mid-journey
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelector('#btn-next').click());   // manual step
  await page.waitForTimeout(1400);
  await page.evaluate(() => document.querySelector('#btn-play').click());   // resume
  await page.waitForTimeout(5000);
});

{
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
    recordVideo: { dir: join(OUT, 'recordings'), size: { width: 1600, height: 1000 } },
  });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1700);
  await selectGolden(page);
  await page.evaluate(() => document.querySelector('#btn-play').click());
  await page.waitForTimeout(11000);
  const video = page.video();
  await context.close();
  if (video) {
    await video.saveAs(join(OUT, 'recordings', 'reduced-motion.webm'));
    process.stdout.write('recorded recordings/reduced-motion.webm\n');
  }
}

await browser.close();
console.log('phase 4.1.2 evidence complete');
