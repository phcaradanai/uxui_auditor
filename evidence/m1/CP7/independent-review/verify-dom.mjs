import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { chromium } = createRequire(resolve('package.json'))('playwright');
const directory = resolve(process.argv[2]);
const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
const config = JSON.parse(await readFile('config/m1.json', 'utf8'));
const browser = await chromium.launch();
try {
  assert.deepEqual(report.summary, { checked: 2, passed: 1, failed: 1, skipped: 0 });
  assert.deepEqual(report.findings, [report.checks[0]]);
  assert.deepEqual(report.checks.map(({ actual, expected, status }) => [actual.value, expected.value, status]), [[38, 40, 'fail'], [40, 40, 'pass']]);
  const { width, height, deviceScaleFactor } = config.viewport;
  const fixture = await browser.newPage({ viewport: { width, height }, deviceScaleFactor });
  await fixture.goto(config.target.url, { waitUntil: 'load' });
  const elements = await fixture.evaluate(async ({ checks, matcher }) => {
    await document.fonts.ready;
    const matched = [...document.querySelectorAll(matcher)];
    return checks.map(({ selector }, index) => {
      const selected = document.querySelectorAll(selector);
      const { x, y, width, height } = selected[0].getBoundingClientRect();
      return {
        selector, count: selected.length, same: selected[0] === matched[index],
        rect: { x, y, width, height }, url: location.href,
        viewport: { width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio },
      };
    });
  }, { checks: report.checks, matcher: config.components[0].match });
  for (const [index, { selector, count, same, rect, url, viewport }] of elements.entries()) {
    const check = report.checks[index];
    assert.equal(selector, check.selector);
    assert.equal(count, 1);
    assert.equal(count, check.selectorMatchCount);
    assert.ok(same);
    assert.deepEqual(rect, check.elementRect);
    assert.equal(rect.height, check.actual.value);
    assert.equal(url, check.url);
    assert.deepEqual(viewport, check.viewport);
  }
  console.log('Fixture selector and measurement:', JSON.stringify(elements));
  await fixture.close();

  const page = await browser.newPage({ viewport: { width, height } });
  await page.route(/^https?:/, route => route.abort());
  const htmlUrl = pathToFileURL(await realpath(resolve(directory, 'report.html'))).href;
  await page.goto(htmlUrl);
  const actual = await page.locator('[data-field]').evaluateAll(elements => elements.map(element => ({
    path: element.dataset.field, displayed: element.textContent, value: JSON.parse(element.dataset.value),
  })));
  assert.equal(new Set(actual.map(({ path }) => path)).size, actual.length);
  function entries(value, prefix = '') {
    if (value === null || typeof value !== 'object') return [{ path: prefix, displayed: String(value), value }];
    return Object.entries(value).flatMap(([key, child]) => entries(child, prefix ? prefix + '.' + key : key));
  }
  assert.deepEqual(new Map(actual.map(row => [row.path, row])), new Map(entries(report).map(row => [row.path, row])));
  console.log('Offline HTML visible values and JSON match:', actual.length, 'fields');
  console.log('Key HTML values:', JSON.stringify(actual.filter(({ path }) =>
    /^(checks\.1\.(actual\.value|status)|findings\.0\.(url|selector|viewport\..*|actual\.value|expected\.value))$/.test(path))));
} finally {
  await browser.close();
}
