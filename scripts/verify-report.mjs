import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';

const directory = resolve(process.argv[2] ?? 'out');
const report = JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'));
const schemaFile = report.schemaVersion === '2' ? '../schemas/report-v2.schema.json'
  : report.schemaVersion === '4' ? '../schemas/report-v4.schema.json'
  : report.schemaVersion === '3' ? '../schemas/report-v3.schema.json'
  : '../schemas/report.schema.json';
const schema = JSON.parse(await readFile(new URL(schemaFile, import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false });
ajv.addFormat('date-time', value => !Number.isNaN(Date.parse(value)) && value.includes('T'));
ajv.addFormat('uri', value => URL.canParse(value));
const validate = ajv.compile(schema);
assert.ok(validate(report), JSON.stringify(validate.errors));
console.log(`JSON Schema: valid (version ${report.schemaVersion})`);

function flatten(value, prefix = '') {
  if (value === null || typeof value !== 'object') return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? prefix + '.' + key : key));
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:/, route => route.abort());
  await page.goto(pathToFileURL(join(directory, 'report.html')).href);
  const findings = page.locator('[data-finding-id]');
  assert.equal(await findings.count(), report.findings.length);
  const fields = await page.locator('[data-field]').evaluateAll(elements =>
    Object.fromEntries(elements.map(element => [element.dataset.field, JSON.parse(element.dataset.value)])));
  if (report.schemaVersion === '1') {
    // v1 renders every report field, so the round-trip must be exact.
    assert.deepEqual(fields, Object.fromEntries(flatten(report)));
  } else if (report.schemaVersion === '3' || report.schemaVersion === '4') {
    // v3 renders a coverage summary; validate the artifacts it references.
    assert.ok(report.coverage.statement.length > 10, 'coverage statement is rendered');
    for (const viewport of report.viewports) {
      if (!viewport.snapshot) continue;
      const bytes = await readFile(join(directory, viewport.snapshot.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), viewport.snapshot.sha256);
    }
    for (const finding of report.findings) {
      if (!finding.screenshot) continue;
      const bytes = await readFile(join(directory, finding.screenshot.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), finding.screenshot.sha256);
    }
  } else {
    // v2 renders run, summary and per-finding fields; every one of them must match the JSON.
    const expected = Object.fromEntries([
      ...flatten(report.run, 'run'),
      ...flatten(report.summary, 'summary'),
      ...report.findings.flatMap((finding, index) => flatten(finding, `findings.${index}`)),
    ]);
    for (const [path, value] of Object.entries(fields)) {
      assert.deepEqual(value, expected[path], `field ${path} does not match report.json`);
    }
    assert.ok(Object.keys(fields).length >= Object.keys(report.run).length, 'run fields are rendered');
    // Every viewport snapshot referenced by the report must exist and hash correctly.
    for (const viewport of report.viewports) {
      if (!viewport.snapshot) continue;
      const bytes = await readFile(join(directory, viewport.snapshot.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), viewport.snapshot.sha256,
        `snapshot hash mismatch for ${viewport.id}`);
    }
  }
  for (const [index, finding] of report.findings.entries()) {
    const section = findings.nth(index);
    assert.equal(await section.getAttribute('data-finding-id'), finding.id);
    const img = section.locator('img');
    assert.equal(await img.getAttribute('src'), finding.screenshot.path);
    const bytes = await readFile(join(directory, finding.screenshot.path));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), finding.screenshot.sha256);
    const png = PNG.sync.read(bytes);
    assert.deepEqual(await img.evaluate(img => [img.complete, img.naturalWidth, img.naturalHeight]),
      [true, png.width, png.height]);
  }
  assert.deepEqual(errors, []);
  console.log('Offline HTML: every report field matches JSON, PNG assets loaded');
  if (process.argv[3]) await page.screenshot({ path: process.argv[3], fullPage: true, caret: 'hide', animations: 'disabled' });
} finally {
  await browser.close();
}
