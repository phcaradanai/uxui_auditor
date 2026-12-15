/**
 * Presentation-quality probe: measures what the user actually sees, not the container.
 * Prints a JSON report and writes screenshots for human review.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.1';
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();

async function quality(page) {
  return page.evaluate(() => {
    const state = window.__studio.state;
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const drawer = document.querySelector('#diagnosis');
    const drawerOpen = document.body.dataset.drawer !== 'closed';
    const drawerRect = drawerOpen ? drawer.getBoundingClientRect() : null;
    const railOpen = document.body.dataset.rail !== 'closed';
    const railRect = railOpen ? document.querySelector('#left-rail').getBoundingClientRect() : null;

    const devices = [...document.querySelectorAll('.device')].map((device) => {
      const win = device.querySelector('.device__window').getBoundingClientRect();
      const camera = window.__studio.cameras.get(device.dataset.viewport);
      const image = device.querySelector('img.shot');
      const imageRect = image.getBoundingClientRect();
      return {
        viewport: device.dataset.viewport,
        windowCss: `${Math.round(win.width)}×${Math.round(win.height)}`,
        effectivePageScale: Number((imageRect.width / camera.pageWidth).toFixed(3)),
        pageDrawnCss: `${Math.round(imageRect.width)}×${Math.round(imageRect.height)}`,
      };
    });

    const selected = state.selectedKey;
    const viewport = state.model.viewports.get(state.activeViewportId);
    const element = selected ? viewport?.elements.get(selected) : null;
    const camera = window.__studio.cameras.get(state.activeViewportId);
    const device = document.querySelector('.device');
    let elementInfo = null;
    let labelInfo = null;
    if (element?.rect && camera && device) {
      const win = device.querySelector('.device__window').getBoundingClientRect();
      const projected = camera.projectRect(element.rect);
      const screen = {
        left: win.left + projected.left,
        top: win.top + projected.top,
        width: projected.width,
        height: projected.height,
      };
      const insideWindow = projected.left >= -0.5 && projected.top >= -0.5
        && projected.left + projected.width <= camera.windowWidth + 0.5
        && projected.top + projected.height <= camera.windowHeight + 0.5;
      const overlapsDrawer = Boolean(drawerRect
        && screen.left < drawerRect.right && screen.left + screen.width > drawerRect.left
        && screen.top < drawerRect.bottom && screen.top + screen.height > drawerRect.top);
      const overlapsRail = Boolean(railRect
        && screen.left < railRect.right && screen.left + screen.width > railRect.left
        && screen.top < railRect.bottom && screen.top + screen.height > railRect.top);
      elementInfo = {
        selector: selected,
        property: state.selectedProperty,
        screenSize: `${Math.round(screen.width)}×${Math.round(screen.height)}`,
        fractionOfWindowWidth: Number((projected.width / camera.windowWidth).toFixed(2)),
        fullyInsideWindow: insideWindow,
        hiddenUnderInspector: overlapsDrawer,
        hiddenUnderRail: overlapsRail,
        visibleAreaFraction: Number(((Math.max(0, Math.min(screen.left + screen.width, drawerRect?.left ?? Infinity) - screen.left)
          * Math.max(0, Math.min(screen.top + screen.height, win.bottom) - screen.top))
          / Math.max(1, screen.width * screen.height)).toFixed(2)),
      };
      const labels = [...document.querySelectorAll('.anno-label, .anno-swatch')].map((label) => {
        const rect = label.getBoundingClientRect();
        return {
          text: label.textContent.trim().slice(0, 32),
          clipped: rect.left < win.left - 1 || rect.top < win.top - 1
            || rect.right > win.right + 1 || rect.bottom > win.bottom + 1,
        };
      });
      labelInfo = { count: labels.length, clipped: labels.filter(label => label.clipped).length };
    }

    const deviceArea = [...document.querySelectorAll('.device__window')]
      .reduce((total, node) => {
        const rect = node.getBoundingClientRect();
        return total + rect.width * rect.height;
      }, 0);
    const unobstructed = (() => {
      const left = Math.max(stage.left, railRect?.right ?? stage.left);
      const right = Math.min(stage.right, drawerRect?.left ?? stage.right);
      return Math.max(0, right - left) * Math.max(0, stage.height);
    })();

    return {
      mode: state.presentation,
      stage: `${Math.round(stage.width)}×${Math.round(stage.height)}`,
      devices,
      element: elementInfo,
      labels: labelInfo,
      stageCoverage: Number((deviceArea / Math.max(1, stage.width * stage.height)).toFixed(2)),
      unobstructedStageWidth: Math.round((unobstructed / Math.max(1, stage.height))),
      drawerOpen,
    };
  });
}

async function shot(page, name) {
  await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
  process.stdout.write(`captured ${name}\n`);
}

// ---------------------------------------------------------------- desktop flow
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
await shot(page, '00-before-fix-current.png');

const before = await quality(page);

// select the golden finding: card radius
const selected = await page.evaluate(async () => {
  const state = window.__studio.state;
  const report = state.report;
  const finding = report.findings.find(entry => entry.selector === '#card-basic')
    ?? report.findings[0];
  const viewport = state.model.viewports.get(finding.viewportId);
  state.activeViewportId = finding.viewportId;
  state.selectedKey = finding.selector;
  state.selectedProperty = finding.property;
  state.focusKey = finding.selector;
  state.presentation = 'focus';
  window.__studio.syncPresentation();
  window.__studio.renderAll();
  window.__studio.focusSelection();
  return { selector: finding.selector, property: finding.property, viewport: finding.viewportId, elementExists: Boolean(viewport?.elements.get(finding.selector)) };
});
await page.waitForTimeout(1400);
await shot(page, '01-focus-card-radius.png');
const focus = await quality(page);

// overview mode
await page.locator('[data-mode="overview"]').click();
await page.waitForTimeout(1200);
await shot(page, '02-overview.png');
const overview = await quality(page);

// viewport mode
await page.locator('[data-mode="viewport"]').click();
await page.waitForTimeout(1200);
await shot(page, '03-viewport-mode.png');
const viewportMode = await quality(page);

// button height finding
const button = await page.evaluate(() => {
  const state = window.__studio.state;
  const report = state.report;
  const finding = report.findings.find(entry => entry.selector === '#basic-cta' && entry.property === 'height');
  if (!finding) return null;
  state.activeViewportId = finding.viewportId;
  state.selectedKey = finding.selector;
  state.selectedProperty = finding.property;
  state.focusKey = finding.selector;
  state.presentation = 'focus';
  window.__studio.syncPresentation();
  window.__studio.renderAll();
  window.__studio.focusSelection();
  return { selector: finding.selector, property: finding.property };
});
await page.waitForTimeout(1300);
await shot(page, '04-focus-button-height.png');
const buttonFocus = await quality(page);

console.log(JSON.stringify({ before, selected, focus, overview, viewportMode, button, buttonFocus, errors: errors.slice(0, 4) }, null, 1));

await writeFile(join(OUT, 'presentation-quality.json'), `${JSON.stringify({ before, selected, focus, overview, viewportMode, buttonFocus }, null, 2)}\n`);
await browser.close();
