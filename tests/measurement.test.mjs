import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { startFixtureServer } from '../fixtures/server.mjs';
import { parseConfig } from '../dist/config.js';
import { openPage, measureInputs } from '../dist/browser.js';

const base = JSON.parse(await readFile(new URL('../config/m1.json', import.meta.url), 'utf8'));
let server;
before(async () => { server = await startFixtureServer(); });
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

const rows = [
  ['', [38, 40], ['fail', 'pass']],
  ['-40', [40, 40], ['pass', 'pass']],
  ['-39', [39, 40], ['fail', 'pass']],
  ['-41', [41, 40], ['fail', 'pass']],
  ['-hidden', [38, 40, null], ['fail', 'pass', 'skipped']],
  ['-compact', [38, 40], ['fail', 'pass']],
];

test('measures main fixture and all mutations in DOM order', async () => {
  for (const [suffix, heights, statuses] of rows) {
    const url = 'http://127.0.0.1:4173/input-height' + suffix + '.html';
    const config = parseConfig(JSON.stringify({ ...base, target: { url } }));
    const { browser, page } = await openPage(config);
    try {
      const measurements = await measureInputs(page, config);
      assert.deepEqual(measurements.map(item => item.actual), heights, url);
      assert.deepEqual(measurements.map(item => item.status), statuses, url);
      if (suffix === '-hidden') assert.equal(measurements[2].reason, 'display-none');
      console.log(JSON.stringify({ url, heights, statuses }));
    } finally {
      await browser.close();
    }
  }
});
