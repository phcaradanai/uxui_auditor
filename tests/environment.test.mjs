import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);

test('uses the pinned Node, Playwright and Chromium versions', async () => {
  const pkg = require('../package.json');
  const nodePin = (await readFile(new URL('../.nvmrc', import.meta.url), 'utf8')).trim();
  assert.equal(process.versions.node, nodePin);
  assert.equal(pkg.engines.node, nodePin);
  assert.equal(require('playwright/package.json').version, pkg.dependencies.playwright);
  const browser = await chromium.launch({ headless: true });
  try {
    const manifest = require('../node_modules/playwright-core/browsers.json');
    const bundled = manifest.browsers.find(item => item.name === 'chromium-headless-shell');
    assert.equal(browser.version(), bundled.browserVersion);
  } finally {
    await browser.close();
  }
});
