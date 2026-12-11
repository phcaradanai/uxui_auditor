/**
 * Independent probe for the responsive fixture.
 *
 * This measures the fixture with its own Playwright session — it does not import the
 * audit engine, so it can disagree with it. Run with the fixture server up:
 *
 *   node fixtures/probe-responsive.mjs
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fixtureOrigin, startFixtureServer } from './server.mjs';

const VIEWPORTS = [
  { id: 'mobile', width: 375, height: 812 },
  { id: 'tablet', width: 768, height: 1024 },
  { id: 'desktop', width: 1280, height: 800 },
];

const EXPECTED = {
  mobile: { '#email': 38, '#full-name': 40, '#company': null, '[data-testid=promo-code]': 40 },
  tablet: { '#email': 40, '#full-name': 41, '#company': 40, '[data-testid=promo-code]': 40 },
  desktop: { '#email': 40, '#full-name': 40, '#company': 40, '[data-testid=promo-code]': 40 },
};

const SELECTORS = ['#email', '#full-name', '#company', '[data-testid=promo-code]'];

const server = await startFixtureServer();
const browser = await chromium.launch({ headless: true });
const observed = {};
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
      locale: 'en-US',
      timezoneId: 'UTC',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto(`${fixtureOrigin}/responsive-checkout.html`, { waitUntil: 'load' });
    await page.evaluate(async () => { await document.fonts.ready; });
    observed[viewport.id] = await page.evaluate((selectors) => {
      const rows = {};
      for (const selector of selectors) {
        const element = document.querySelector(selector);
        if (!element) { rows[selector] = null; continue; }
        let hidden = false;
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
          if (getComputedStyle(ancestor).display === 'none') { hidden = true; break; }
        }
        rows[selector] = hidden ? null : Number(element.getBoundingClientRect().height.toFixed(2));
      }
      return rows;
    }, SELECTORS);
    console.log(`${viewport.id.padEnd(8)} ${viewport.width}×${viewport.height}  ` +
      SELECTORS.map(selector => `${selector}=${observed[viewport.id][selector] ?? 'hidden'}`).join('  '));
    await context.close();
  }

  for (const viewport of VIEWPORTS) {
    assert.deepEqual(observed[viewport.id], EXPECTED[viewport.id],
      `${viewport.id} measurements differ from the intended responsive design`);
  }

  // The defect must be genuinely viewport-dependent, not a constant.
  assert.equal(observed.mobile['#email'], 38);
  assert.equal(observed.tablet['#email'], 40);
  assert.equal(observed.desktop['#email'], 40);
  assert.equal(observed.tablet['#full-name'], 41);
  assert.equal(observed.mobile['#full-name'], 40);
  assert.equal(observed.desktop['#full-name'], 40);
  assert.equal(observed.mobile['#company'], null, '#company must be hidden at mobile width');
  console.log('responsive fixture matches the intended design');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
