import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

// Pixel determinism is a property of the browser build, not of the Node patch level.
// Node is supported across the LTS range declared in `engines`; CI keeps the reference
// toolchain (see .nvmrc) for golden regressions.
const REFERENCE_CHROMIUM = '141.0.7390.37';

function satisfies(version, range) {
  const parse = (value) => value.split('.').map(Number);
  const current = parse(version);
  const compare = (a, b) => {
    for (let index = 0; index < 3; index++) {
      if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) - (b[index] ?? 0);
    }
    return 0;
  };
  return range.split(/\s+/).filter(Boolean).every((clause) => {
    const match = /^(>=|<=|>|<|=)?\s*(\d+\.\d+\.\d+)$/.exec(clause);
    assert.ok(match, `unsupported engines range clause: ${clause}`);
    const [, operator = '=', target] = match;
    const order = compare(current, parse(target));
    if (operator === '>=') return order >= 0;
    if (operator === '<=') return order <= 0;
    if (operator === '>') return order > 0;
    if (operator === '<') return order < 0;
    return order === 0;
  });
}

test('runs on a supported Node LTS range with a pinned reference toolchain', async () => {
  assert.ok(
    satisfies(process.versions.node, pkg.engines.node),
    `Node ${process.versions.node} is outside the supported range ${pkg.engines.node}`,
  );

  assert.equal(require('playwright/package.json').version, pkg.dependencies.playwright);

  const manifest = require('../node_modules/playwright-core/browsers.json');
  const bundled = manifest.browsers.find((item) => item.name === 'chromium-headless-shell');
  assert.equal(bundled.browserVersion, REFERENCE_CHROMIUM, 'Playwright must bundle the reference Chromium build');

  const browser = await chromium.launch({ headless: true });
  try {
    assert.equal(browser.version(), REFERENCE_CHROMIUM);
  } finally {
    await browser.close();
  }

  // The reference version is recorded for humans and CI; the Node patch is informational.
  const nvmrc = (await readFile(new URL('../.nvmrc', import.meta.url), 'utf8')).trim();
  assert.match(nvmrc, /^\d+\.\d+\.\d+$/, '.nvmrc must name the reference Node version');
  assert.ok(
    satisfies(nvmrc, pkg.engines.node),
    `reference Node ${nvmrc} must itself be inside the supported range`,
  );
});
