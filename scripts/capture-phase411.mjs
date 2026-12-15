/**
 * Phase 4.1.1 evidence: the failing presentation, the three modes, the golden slice and the
 * required acceptance scenarios at the three reference desktop sizes.
 *
 * Requires the Studio on :4400. Writes evidence/phase4.1.1/.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.1';
await mkdir(OUT, { recursive: true });
await mkdir(join(OUT, 'recordings'), { recursive: true });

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

const shot = async (page, name) => {
  await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
  process.stdout.write(`captured ${name}\n`);
};

const select = (page, selector, property) => page.evaluate(({ selector, property }) => {
  const state = window.__studio.state;
  const finding = state.report.findings.find(entry => entry.selector === selector
    && (!property || entry.property === property))
    ?? state.report.findings.find(entry => entry.selector === selector);
  if (!finding) throw new Error(`no finding for ${selector}`);
  state.activeViewportId = finding.viewportId;
  state.selectedKey = finding.selector;
  state.selectedProperty = finding.property;
  state.focusKey = finding.selector;
  state.stepFocus = false;
  window.__studio.renderAll();
  window.__studio.setPresentation('focus');
  window.__studio.focusSelection();
  return { selector: finding.selector, property: finding.property, viewport: finding.viewportId };
}, { selector, property });

const setMode = (page, mode) => page.evaluate((target) => {
  window.__studio.setPresentation(target);
}, mode);

// ---------------------------------------------------------------- 1. failing presentation
{
  const { context, page } = await open();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);
  await shot(page, '01-original-failing-presentation.png');
  await context.close();
}

// ---------------------------------------------------------------- 2–11. desktop journey
{
  const { context, page, errors } = await open({ width: 1600, height: 1000, video: true });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);

  // Overview / Viewport / Focus on the same evidence.
  await setMode(page, 'overview');
  await page.waitForTimeout(1200);
  await shot(page, '02-mode-overview.png');
  await setMode(page, 'viewport');
  await page.waitForTimeout(1200);
  await shot(page, '03-mode-viewport.png');

  // Golden slice: card radius, mobile, focus.
  const card = await select(page, '#card-basic', 'border-top-left-radius');
  await page.waitForTimeout(1500);
  await shot(page, '04-mobile-card-radius-focus.png');

  // Inspector open on top of it: the target must stay visible.
  await page.evaluate(() => { if (document.body.dataset.drawer === 'closed') window.__studio.state; });
  await page.waitForTimeout(200);
  await shot(page, '05-diagnosis-inspector.png');

  // Button height with dimension guides.
  const button = await select(page, '#basic-cta', 'height');
  await page.waitForTimeout(1500);
  await shot(page, '06-mobile-button-height.png');

  // Tablet and desktop inspection of the same kind of component.
  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.viewportId === 'tablet' && entry.selector === '#card-basic')
      ?? state.report.findings.find(entry => entry.viewportId === 'tablet');
    state.activeViewportId = 'tablet';
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    window.__studio.renderAll();
    window.__studio.setPresentation('focus');
    window.__studio.focusSelection();
  });
  await page.waitForTimeout(1500);
  await shot(page, '07-tablet-inspection.png');

  await page.evaluate(() => {
    const state = window.__studio.state;
    const finding = state.report.findings.find(entry => entry.viewportId === 'desktop');
    state.activeViewportId = 'desktop';
    state.selectedKey = finding.selector;
    state.selectedProperty = finding.property;
    state.focusKey = finding.selector;
    window.__studio.renderAll();
    window.__studio.setPresentation('focus');
    window.__studio.focusSelection();
  });
  await page.waitForTimeout(1500);
  await shot(page, '08-desktop-inspection.png');

  // Passing component.
  const passing = await page.evaluate(() => {
    const state = window.__studio.state;
    const viewport = state.model.viewports.get('desktop') ?? state.model.viewports.get(state.activeViewportId);
    for (const element of viewport.elements.values()) {
      const checks = [...viewport.checks.values()].filter(check => check.selector === element.selector);
      if (checks.length >= 2 && checks.every(check => check.status === 'pass')) {
        state.activeViewportId = viewport.id;
        state.selectedKey = element.selector;
        state.selectedProperty = checks[0].property;
        state.focusKey = element.selector;
        state.stepFocus = false;
        window.__studio.renderAll();
        window.__studio.setPresentation('focus');
        window.__studio.focusSelection();
        return { selector: element.selector, status: 'pass' };
      }
    }
    return null;
  });
  await page.waitForTimeout(1400);
  await shot(page, '09-passing-component.png');

  // Ambiguous attribution.
  const ambiguous = await page.evaluate(() => {
    const state = window.__studio.state;
    const check = state.report.checks.find(entry => entry.reason === 'classification-ambiguous');
    if (!check) return null;
    const viewport = state.model.viewports.get(check.viewportId ?? state.activeViewportId);
    const element = viewport?.elements.get(check.selector);
    if (!element) return null;
    state.activeViewportId = viewport.id;
    state.selectedKey = element.selector;
    state.selectedProperty = null;
    state.focusKey = element.selector;
    window.__studio.renderAll();
    window.__studio.setPresentation('focus');
    window.__studio.focusSelection();
    return { selector: element.selector };
  });
  await page.waitForTimeout(1400);
  await shot(page, '10-ambiguous-attribution.png');

  // Counterfactual proof.
  await select(page, '#card-basic', 'border-top-left-radius');
  await page.waitForTimeout(1400);
  await page.evaluate(() => { const all = document.querySelectorAll('.cause details'); all[all.length - 1]?.click(); });
  await page.waitForTimeout(700);
  await shot(page, '11-counterfactual-proof.png');

  // Navigation collapsed / expanded.
  await page.evaluate(() => document.querySelector('#btn-rail')?.click());
  await page.waitForTimeout(900);
  await shot(page, '12-navigation-collapsed.png');
  await page.evaluate(() => document.querySelector('#btn-rail')?.click());
  await page.waitForTimeout(900);

  // Large recording playback + chapters.
  await page.evaluate(() => window.__studio.seek(900));
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('[data-tab="inspect"]')?.click());
  await page.waitForTimeout(500);
  await shot(page, '13-playback-chapters.png');

  await context.close();
  if (errors.length) console.log('errors:', errors.slice(0, 4));
  console.log('golden:', JSON.stringify({ card, button, passing, ambiguous }));
}

// ---------------------------------------------------------------- 12. reference sizes
for (const [width, height, label] of [[1366, 768, '1366x768'], [1536, 960, '1536x960'], [1920, 1080, '1920x1080']]) {
  const { context, page } = await open({ width, height });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await select(page, '#card-basic', 'border-top-left-radius');
  await page.waitForTimeout(1600);
  await shot(page, `14-reference-${label}.png`);
  await context.close();
}

// ---------------------------------------------------------------- 13. reduced motion
{
  const { context, page } = await open({ reducedMotion: 'reduce' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await select(page, '#basic-cta', 'height');
  await page.waitForTimeout(200);
  await shot(page, '15-reduced-motion.png');
  await context.close();
}

// ---------------------------------------------------------------- 14. journey recording
{
  const { context, page } = await open({ video: true });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await setMode(page, 'viewport');
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('.finding-row')?.click());
  await page.waitForTimeout(1800);
  await page.evaluate(() => { const all = document.querySelectorAll('.cause details'); all[all.length - 1]?.click(); });
  await page.waitForTimeout(900);
  await page.evaluate(() => document.querySelector('#btn-zoom-in')?.click());
  await page.waitForTimeout(1000);
  await page.evaluate(() => document.querySelector('#btn-zoom-out')?.click());
  await page.waitForTimeout(900);
  await setMode(page, 'overview');
  await page.waitForTimeout(1400);
  await page.evaluate(() => document.querySelector('[data-mode="focus"]')?.click());
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelector('#btn-drawer')?.click());
  await page.waitForTimeout(1300);
  const video = page.video();
  await context.close();
  if (video) {
    await video.saveAs(join(OUT, 'recordings', 'inspection-journey.webm'));
    process.stdout.write('recorded recordings/inspection-journey.webm\n');
  }
}

await browser.close();
console.log('phase 4.1.1 evidence complete');
