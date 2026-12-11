import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { fixtureOrigin, startFixtureServer } from './server.mjs';

const first = '#regular-first';
const second = '[data-testid="regular-second"]';
const regular = (height) => [
  { selector: first, height, matchesRegular: true, display: 'block' },
  { selector: second, height: 40, matchesRegular: true, display: 'block' },
];
const expectations = new Map([
  ['input-height.html', regular(38)],
  ['input-height-40.html', regular(40)],
  ['input-height-39.html', regular(39)],
  ['input-height-41.html', regular(41)],
  ['input-height-hidden.html', [
    ...regular(38),
    { selector: '#regular-hidden', height: 0, matchesRegular: true, display: 'none' },
  ]],
  ['input-height-compact.html', [
    ...regular(38),
    { selector: '#compact-input', height: 32, matchesRegular: false, display: 'block' },
  ]],
]);
const requested = process.argv.slice(2);
const files = requested.length ? requested : [...expectations.keys()];
for (const file of files) {
  assert.ok(expectations.has(file), 'Unknown fixture: ' + file);
}

const server = await startFixtureServer();
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });

  console.log('Chromium %s, viewport 1280×800 @1x', browser.version());
  for (const file of files) {
    const response = await page.goto(fixtureOrigin + '/' + file, { waitUntil: 'load' });
    assert.ok(response?.ok(), 'Fixture request failed: ' + file);
    const rows = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.querySelectorAll('input'), (element) => {
        const selector = element.id
          ? '#' + CSS.escape(element.id)
          : '[data-testid="' + CSS.escape(element.dataset.testid ?? '') + '"]';
        const matches = document.querySelectorAll(selector);
        const rect = element.getBoundingClientRect();
        return {
          selector,
          height: rect.height,
          matchesRegular: element.matches('input.text-input'),
          display: getComputedStyle(element).display,
          count: matches.length,
          sameElement: matches[0] === element,
          x: rect.x,
          y: rect.y,
          width: rect.width,
        };
      });
    });

    console.log(file);
    for (const row of rows) {
      console.log(
        '  %s | %s CSS px | (%s,%s) width=%s | regular=%s | display=%s | matches=%s | same=%s',
        row.selector, row.height.toFixed(2), row.x, row.y, row.width,
        row.matchesRegular, row.display, row.count, row.sameElement,
      );
      assert.equal(row.count, 1, file + ' ' + row.selector);
      assert.equal(row.sameElement, true, file + ' ' + row.selector);
    }
    assert.deepEqual(
      rows.map(({ selector, height, matchesRegular, display }) => ({
        selector, height, matchesRegular, display,
      })),
      expectations.get(file),
      file,
    );
  }
} finally {
  try {
    await browser?.close();
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}
