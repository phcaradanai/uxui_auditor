/**
 * Phase 4.1 evidence: mandatory scenarios A–I plus four screen recordings, all against the
 * real workshop audit. Requires the Studio on :4400.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1';
const VIDEOS = join(OUT, 'recordings');
await mkdir(OUT, { recursive: true });
await mkdir(VIDEOS, { recursive: true });

const browser = await chromium.launch();

async function openInspect(page) {
  const tab = page.locator('.rail__tabs button[data-tab=\"inspect\"]');
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await page.waitForTimeout(200);
}

async function newPage({ video = null } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    ...(video ? { recordVideo: { dir: VIDEOS, size: { width: 1600, height: 1000 } } } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return { context, page, errors };
}

const shot = async (page, name, target) => {
  if (target) await page.locator(target).screenshot({ path: join(OUT, name), animations: 'disabled' });
  else await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
  process.stdout.write(`captured ${name}\n`);
};

async function runWorkshop(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  // Wait for the run this page starts, not for a recording already on disk.
  const before = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs[0]?.runId ?? null);
  await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
  await page.locator('#btn-run').click();
  await page.waitForFunction(async (previous) => {
    const runs = (await (await fetch('/api/runs')).json()).runs;
    return runs.length > 0 && runs[0].runId !== previous
      && document.querySelector('#mode-badge').textContent === 'RECORDED';
  }, before, { timeout: 240_000 });
  await page.waitForFunction(
    () => document.querySelector('#mode-badge').textContent === 'RECORDED'
      && document.querySelectorAll('.finding-row').length > 0
      && document.querySelectorAll('.device').length > 0,
    null, { timeout: 240_000 },
  );
  await page.waitForTimeout(2200);
  await openInspect(page);
}

// ---------------------------------------------------------------- A, B, C, D, E, F, I
{
  const { context, page, errors } = await newPage();
  await runWorkshop(page);
  await page.screenshot({ path: join(OUT, '01-stage-observe.png'), animations: 'disabled' });
  process.stdout.write('captured 01-stage-observe.png\n');

  // B — failing property with verified root cause
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(1400);
  await shot(page, '02-verified-root-cause.png');
  const causeInfo = await page.evaluate(() => ({
    where: document.querySelector('.cause__file')?.textContent?.trim(),
    code: document.querySelector('.cause__code')?.textContent?.trim(),
    proof: document.querySelector('.proof__flow')?.textContent?.replace(/\s+/g, ' ').trim(),
  }));

  // C — grouped cause
  await page.locator('.cause details').last().click();
  await page.waitForTimeout(500);
  await shot(page, '03-grouped-cause.png');
  const grouped = await page.evaluate(() => ({
    affected: document.querySelectorAll('.cause__affected button').length,
    note: document.querySelector('.proof__note')?.textContent?.replace(/\s+/g, ' ').trim(),
  }));

  // F — counterfactual, zoomed onto the evidence
  await page.locator('#btn-focus-element').click();
  await page.waitForTimeout(1100);
  await shot(page, '04-counterfactual-zoom.png');

  // D — responsive viewport transition
  await page.locator('.vp-chip').last().click();
  await page.waitForTimeout(1600);
  await shot(page, '05-viewport-transition.png');

  // Compare
  await page.locator('#view-compare').click();
  await page.waitForTimeout(2000);
  await shot(page, '06-compare-viewports.png');
  await page.locator('#view-focus').click();
  await page.waitForTimeout(800);

  // E — ambiguous classification
  const ambiguousSelector = await page.evaluate(async () => {
    const runs = (await (await fetch('/api/runs')).json()).runs;
    const report = await (await fetch(`/api/runs/${runs[0].runId}/report`)).json();
    const check = report.checks.find(entry => entry.reason === 'classification-ambiguous');
    const state = window.__studio.state;
    const viewport = state.model.viewports.get(state.activeViewportId);
    const element = check ? viewport.elements.get(check.selector) : null;
    return element ? check.selector : null;
  });
  if (ambiguousSelector) {
    await page.evaluate((selector) => {
      const state = window.__studio.state;
      state.selectedKey = selector;
      state.selectedProperty = null;
      window.__studio.renderAll();
    }, ambiguousSelector);
    await page.waitForTimeout(900);
    await shot(page, '07-ambiguous-attribution.png');
  }

  // A — a passing inspection (switch to a component whose checks pass)
  await page.locator('.component-row').first().click();
  await page.waitForTimeout(900);
  await shot(page, '08-passing-component.png');

  // I — large recording with chapters
  await page.locator('.rail__tabs button[data-tab="inspect"]').click();
  await page.waitForTimeout(400);
  await page.evaluate(() => { const chapter = document.querySelectorAll('.chapter')[60]; chapter?.click(); });
  await page.waitForTimeout(900);
  await shot(page, '09-chapters.png');

  // G — playback controls
  await page.evaluate(() => window.__studio.seek(40));
  await page.waitForTimeout(300);
  await page.locator('#btn-play').click();
  await page.waitForTimeout(2000);
  await page.locator('#btn-play').click();
  await page.waitForTimeout(400);
  await shot(page, '10-playback-paused.png');

  // final overview
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(1200);
  await shot(page, '11-studio-overview.png');

  const metrics = await page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const workspace = document.querySelector('.workspace').getBoundingClientRect();
    const interactive = [...document.querySelectorAll('button, select, input, [tabindex]')]
      .filter((element) => element.getBoundingClientRect().width > 0);
    return {
      stageWidthShare: Math.round((stage.width / workspace.width) * 100),
      stageHeightShare: Math.round((stage.height / innerHeight) * 100),
      interactive: interactive.length,
      smallTargets: interactive.filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width < 24 || rect.height < 24;
      }).length,
      visibleText: document.body.innerText.replace(/\s+/g, ' ').length,
    };
  });

  console.log(JSON.stringify({ causeInfo, grouped, metrics, errors: errors.slice(0, 3) }, null, 1));
  await context.close();
}

// ---------------------------------------------------------------- H — reduced motion
{
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await runWorkshop(page);
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(900);
  await page.locator('#btn-focus-element').click();
  await page.waitForTimeout(120);
  await page.screenshot({ path: join(OUT, '12-reduced-motion.png'), animations: 'disabled' });
  process.stdout.write('captured 12-reduced-motion.png\n');
  await context.close();
}

// ---------------------------------------------------------------- recordings
async function record(name, steps) {
  const { context, page, errors } = await newPage({ video: true });
  try {
    await steps(page);
  } finally {
    const video = page.video();
    await context.close();
    if (video) {
      const target = join(VIDEOS, `${name}.webm`);
      await video.saveAs(target);
      process.stdout.write(`recorded recordings/${name}.webm\n`);
    }
    if (errors.length) console.log(`errors during ${name}:`, errors.slice(0, 3));
  }
}

await record('journey-full', async (page) => {
  await runWorkshop(page);
  await page.waitForTimeout(700);
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(1500);
  await page.locator('.cause details').last().click();
  await page.waitForTimeout(1200);
  await page.locator('#btn-focus-element').click();
  await page.waitForTimeout(1500);
  await page.locator('.vp-chip').nth(1).click();
  await page.waitForTimeout(1600);
  await page.locator('.vp-chip').nth(2).click();
  await page.waitForTimeout(1400);
  await page.locator('#view-compare').click();
  await page.waitForTimeout(2000);
  await page.locator('#view-focus').click();
  await page.waitForTimeout(900);
});

await record('viewport-transition', async (page) => {
  await runWorkshop(page);
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(1200);
  for (const index of [0, 1, 2, 1, 0]) {
    await page.locator('.vp-chip').nth(index).click();
    await page.waitForTimeout(1500);
  }
  await page.locator('#view-compare').click();
  await page.waitForTimeout(2400);
});

await record('root-cause-counterfactual', async (page) => {
  await runWorkshop(page);
  await page.locator('.finding-row').first().click();
  await page.waitForTimeout(1600);
  await page.locator('.cause details').last().click();
  await page.waitForTimeout(1400);
  await page.locator('#btn-focus-element').click();
  await page.waitForTimeout(1400);
  await page.locator('#btn-zoom-in').click();
  await page.waitForTimeout(1200);
  await page.locator('#btn-zoom-out').click();
  await page.waitForTimeout(1200);
});

await record('playback-control', async (page) => {
  await runWorkshop(page);
  await page.evaluate(() => window.__studio.seek(30));
  await page.waitForTimeout(600);
  await page.locator('#btn-play').click();
  await page.waitForTimeout(2600);
  await page.locator('#btn-play').click();
  await page.waitForTimeout(700);
  await page.locator('#btn-next').click();
  await page.waitForTimeout(400);
  await page.locator('#btn-next').click();
  await page.waitForTimeout(600);
  await page.locator('#btn-chapter-next').click();
  await page.waitForTimeout(1200);
  await page.locator('#btn-replay').click();
  await page.waitForTimeout(2600);
});

await browser.close();
console.log('phase 4.1 evidence complete');
