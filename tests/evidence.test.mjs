import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { parseConfig } from '../dist/config.js';
import { measureInputs } from '../dist/browser.js';
import { capture, sha256 } from '../dist/evidence.js';

const config = parseConfig(await readFile(new URL('../config/m1.json', import.meta.url), 'utf8'));

test('captures the fixture border at clip coordinates without changing layout', async () => {
  const browser = await chromium.launch();
  const dir = process.env.M1_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'audit-evidence-'));
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await page.goto(new URL('../fixtures/input-height.html', import.meta.url).href);
    const [fail, pass] = await measureInputs(page, config);
    assert.equal(fail.actual, 38);
    assert.equal(pass.actual, 40);
    const before = fail.elementRect;
    const screenshot = await capture(page, fail.element, fail, resolve(dir), 'fixture-38');
    const after = await fail.element.evaluate(node => node.getBoundingClientRect().toJSON());
    assert.deepEqual(before, { x: after.x, y: after.y, width: after.width, height: after.height });
    assert.equal(await page.locator('html > div[aria-hidden=true]').count(), 0);
    const bytes = await readFile(join(dir, screenshot.path));
    const png = PNG.sync.read(bytes);
    assert.equal(sha256(bytes), screenshot.sha256);
    assert.deepEqual([png.width, png.height], [368, 86]);
    const pixels = [];
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const offset = (y * png.width + x) * 4;
        if (png.data[offset] === 189 && png.data[offset + 1] === 23 && png.data[offset + 2] === 66) {
          pixels.push([x, y]);
        }
      }
    }
    const highlight = screenshot.highlightRect;
    assert.deepEqual(highlight, { x: 24, y: 24, width: 320, height: 38 });
    assert.ok(pixels.length > 1000);
    assert.deepEqual([
      Math.min(...pixels.map(([x]) => x)), Math.min(...pixels.map(([, y]) => y)),
      Math.max(...pixels.map(([x]) => x)), Math.max(...pixels.map(([, y]) => y)),
    ], [highlight.x, highlight.y, highlight.x + highlight.width - 1, highlight.y + highlight.height - 1]);
    console.log(JSON.stringify({ before, after: before, highlightRect: highlight, screenshot }));
  } finally {
    await browser.close();
    if (!process.env.M1_EVIDENCE_DIR) await rm(dir, { recursive: true, force: true });
  }
});
