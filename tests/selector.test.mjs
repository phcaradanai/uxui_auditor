import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { uniqueSelector, assertUniqueSelector } from '../dist/selector.js';

test('selector priority, element identity, remeasurement and duplicate recovery', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<form id="form"><input id="first" style="height:38px"><input data-testid="second" style="height:40px"><input name="third"><input></form>`);
    const elements = await page.locator('input').elementHandles();
    const expected = ['#first', '[data-testid=second]', 'input[name=third]', '#form > input:nth-of-type(4)'];
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      const selector = await uniqueSelector(element);
      assert.equal(selector, expected[index]);
      const count = await assertUniqueSelector(element, selector);
      const height = await element.evaluate(node => node.getBoundingClientRect().height);
      assert.equal(await page.locator(selector).evaluate(node => node.getBoundingClientRect().height), height);
      console.log(JSON.stringify({ selector, count, height }));
    }
    await page.locator('[data-testid=second]').evaluate(node => node.parentElement.append(node.cloneNode()));
    await assert.rejects(() => assertUniqueSelector(elements[1], '[data-testid=second]'), /matched 2/);
    assert.equal(await uniqueSelector(elements[1]), '#form > input:nth-of-type(2)');
    await assert.rejects(() => assertUniqueSelector(elements[1], '#first'), /same element: false/);
  } finally {
    await browser.close();
  }
});

test('selector validation errors map to exit 2', () => {
  // Force a DOM mutation between selector construction and its independent validation.
  const script = `
    import { chromium } from 'playwright';
    import { assertUniqueSelector } from './dist/selector.js';
    let browser;
    try {
      browser = await chromium.launch();
      const page = await browser.newPage();
      await page.setContent('<input id="dupe"><input id="dupe">');
      const element = await page.locator('input').first().elementHandle();
      await assertUniqueSelector(element, '#dupe');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    } finally {
      await browser?.close();
    }`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /#dupe matched 2 elements/);
  console.log(result.stderr.trim() + ' (exit 2)');
});
