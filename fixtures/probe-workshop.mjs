/**
 * Independent probe for the inspection workshop.
 *
 * Measures the fixture with its own Playwright code path — it does not import the audit
 * engine, the catalog, or the property registry. If it disagrees with the engine, one of
 * them is wrong and neither is allowed to decide.
 *
 *   npm run probe:workshop
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fixtureOrigin, startFixtureServer } from './server.mjs';

const VIEWPORTS = [
  { id: 'mobile', width: 375, height: 812 },
  { id: 'tablet', width: 768, height: 1024 },
  { id: 'desktop', width: 1280, height: 800 },
];

/** Expected values, written from the design intent — not read from the engine. */
const EXPECTED = {
  mobile: {
    '#basic-cta': { height: 36 },
    '#card-team': { paddingLeft: 16 },
    '#footer-link': { color: 'rgb(124, 58, 237)' },
    '#email': { radiusTopLeft: 8 },
    '#team-cta': { height: 48 },
    '#submit': { height: 44 },
    '#hero-note': { lineHeight: 'normal' },
    '#locked': { excluded: true },
  },
  tablet: {
    '#basic-cta': { height: 36 },
    '#card-team': { paddingLeft: 16 },
    '#footer-link': { color: 'rgb(124, 58, 237)' },
    '#email': { radiusTopLeft: 8 },
    '#team-cta': { height: 48 },
    '#submit': { height: 40 },
    '#hero-note': { lineHeight: 'normal' },
    '#locked': { excluded: true },
  },
  desktop: {
    '#basic-cta': { height: 36 },
    '#card-team': { paddingLeft: 16 },
    '#footer-link': { color: 'rgb(124, 58, 237)' },
    '#email': { radiusTopLeft: 6 },
    '#team-cta': { height: 48 },
    '#submit': { height: 40 },
    '#hero-note': { lineHeight: 'normal' },
    '#locked': { excluded: true },
  },
};

const server = await startFixtureServer();
const browser = await chromium.launch({ headless: true });
const observed = {};
try {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto(`${fixtureOrigin}/workshop.html`, { waitUntil: 'load' });
    await page.evaluate(async () => { await document.fonts.ready; });

    observed[viewport.id] = await page.evaluate(() => {
      const read = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          height: Number(element.getBoundingClientRect().height.toFixed(2)),
          width: Number(element.getBoundingClientRect().width.toFixed(2)),
          paddingLeft: Number.parseFloat(style.paddingLeft),
          radiusTopLeft: Number.parseFloat(style.borderTopLeftRadius),
          color: style.color,
          lineHeight: style.lineHeight,
          excluded: element.matches("[aria-disabled='true']"),
          variant: element.getAttribute('data-variant'),
          size: element.getAttribute('data-size'),
        };
      };
      const radios = Array.from(document.querySelectorAll("input[type='radio'].choice"));
      return {
        '#basic-cta': read('#basic-cta'),
        '#card-team': read('#card-team'),
        '#footer-link': read('#footer-link'),
        '#email': read('#email'),
        '#team-cta': read('#team-cta'),
        '#submit': read('#submit'),
        '#hero-note': read('#hero-note'),
        '#locked': read('#locked'),
        radios: radios.map(input => ({
          name: input.getAttribute('name'),
          width: Number(input.getBoundingClientRect().width.toFixed(2)),
          height: Number(input.getBoundingClientRect().height.toFixed(2)),
        })),
        buttonCount: document.querySelectorAll('button.btn').length,
      };
    });
    await context.close();
  }

  for (const viewport of VIEWPORTS) {
    const rows = observed[viewport.id];
    for (const [selector, expected] of Object.entries(EXPECTED[viewport.id])) {
      const actual = rows[selector];
      assert.ok(actual, `${viewport.id}: ${selector} not found`);
      for (const [key, value] of Object.entries(expected)) {
        assert.equal(actual[key], value, `${viewport.id} ${selector} ${key}`);
      }
    }
    console.log(`${viewport.id.padEnd(8)} verified ${Object.keys(EXPECTED[viewport.id]).length} elements independently`);
  }

  // The ambiguous identity is real: two radios share a name and have no id.
  for (const viewport of VIEWPORTS) {
    const radios = observed[viewport.id].radios;
    assert.equal(radios.length, 2);
    assert.equal(radios[0].name, 'plan');
    assert.equal(radios[1].name, 'plan');
    assert.notEqual(radios[0].width, radios[1].width, 'the two radios intentionally differ in width');
  }

  // Valid variations exist and must stay valid.
  assert.equal(observed.mobile['#submit'].height, 44, 'mobile primary buttons are 44 high');
  assert.equal(observed.desktop['#submit'].height, 40, 'desktop primary buttons are 40 high');
  assert.equal(observed.desktop['#team-cta'].height, 48, 'the large button variant is 48 high');
  assert.equal(observed.desktop['#team-cta'].size, 'lg');
  console.log('workshop fixture matches the intended design');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
