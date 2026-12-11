import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { chromium } from 'playwright';
import { writeReport } from '../dist/report.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exampleDirectory = join(root, 'examples', 'report');
const exampleReport = JSON.parse(await readFile(join(exampleDirectory, 'report.json'), 'utf8'));
const schema = JSON.parse(await readFile(join(root, 'schemas', 'report.schema.json'), 'utf8'));

function flatten(value, path) {
  if (value === null || typeof value !== 'object') return [[path, value]];
  return Object.entries(value).flatMap(([key, child]) => flatten(child, `${path}.${key}`));
}

test('report schema accepts the example and rejects an altered required field', () => {
  const ajv = new Ajv2020({ strict: false });
  ajv.addFormat('date-time', { type: 'string', validate: (value) => !Number.isNaN(Date.parse(value)) && value.includes('T') });
  ajv.addFormat('uri', { type: 'string', validate: (value) => { try { new URL(value); return true; } catch { return false; } } });
  const validate = ajv.compile(schema);
  assert.equal(validate(exampleReport), true, JSON.stringify(validate.errors));

  const altered = structuredClone(exampleReport);
  delete altered.findings[0].selector;
  assert.equal(validate(altered), false);
});

test('HTML round-trips all report fields and points to the bundled screenshot', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'uxui-report-'));
  const browser = await chromium.launch({ headless: true });
  try {
    await writeReport(outDir, exampleReport);
    const json = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8'));
    assert.deepEqual(json, exampleReport);

    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(outDir, 'report.html')).href);
    const fields = await page.locator('[data-field]').evaluateAll((elements) =>
      elements.map((element) => [element.dataset.field, JSON.parse(element.dataset.value)]),
    );
    const actual = new Map(fields);

    assert.deepEqual(actual.get('schemaVersion'), exampleReport.schemaVersion);
    for (const [path, value] of flatten(exampleReport.run, 'run')) assert.deepEqual(actual.get(path), value);
    for (const [path, value] of flatten(exampleReport.summary, 'summary')) assert.deepEqual(actual.get(path), value);
    exampleReport.checks.forEach((check, index) => {
      for (const [path, value] of flatten(check, `checks.${index}`)) assert.deepEqual(actual.get(path), value);
    });
    exampleReport.findings.forEach((finding, index) => {
      for (const [path, value] of flatten(finding, `findings.${index}`)) assert.deepEqual(actual.get(path), value);
    });
    assert.equal(exampleReport.summary.checked, exampleReport.checks.length);
    assert.equal(exampleReport.summary.passed, exampleReport.checks.filter((check) => check.status === 'pass').length);
    assert.equal(exampleReport.summary.failed, exampleReport.checks.filter((check) => check.status === 'fail').length);
    assert.equal(exampleReport.summary.skipped, exampleReport.checks.filter((check) => check.status === 'skipped').length);
    assert.deepEqual(exampleReport.findings, exampleReport.checks.filter((check) => check.status === 'fail'));

    assert.deepEqual(await page.locator('[data-finding-id]').evaluateAll((nodes) => nodes.map((node) => node.dataset.findingId)), exampleReport.findings.map((finding) => finding.id));
    const imageSource = await page.locator('[data-finding-id] img').getAttribute('src');
    assert.equal(imageSource, exampleReport.findings[0].screenshot.path);
    await access(join(exampleDirectory, imageSource));
  } finally {
    await browser.close();
    await rm(outDir, { recursive: true, force: true });
  }
});
