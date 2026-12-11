import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { verifyRun } from '../dist/manifest.js';
import { fixtureOrigin, startFixtureServer } from '../fixtures/server.mjs';

/**
 * Workshop engine test.
 *
 * The expected findings were written from the design intent and confirmed by the
 * independent probe in fixtures/probe-workshop.mjs — not read out of the engine.
 */

const EXPECTED_FINDINGS = [
  // Two secondary buttons are 36 px because one declaration says so.
  'mobile:id:basic-cta:height', 'tablet:id:basic-cta:height', 'desktop:id:basic-cta:height',
  'mobile:id:save:height', 'tablet:id:save:height', 'desktop:id:save:height',
  // Every card inherits a radius token that is 2 px under the confirmed value.
  'mobile:id:card-basic:border-top-left-radius', 'tablet:id:card-basic:border-top-left-radius', 'desktop:id:card-basic:border-top-left-radius',
  'mobile:id:card-pro:border-top-left-radius', 'tablet:id:card-pro:border-top-left-radius', 'desktop:id:card-pro:border-top-left-radius',
  'mobile:id:card-team:border-top-left-radius', 'tablet:id:card-team:border-top-left-radius', 'desktop:id:card-team:border-top-left-radius',
  // An id-scoped padding override.
  'mobile:id:card-team:padding-left', 'tablet:id:card-team:padding-left', 'desktop:id:card-team:padding-left',
  // An inline style on the select.
  'mobile:id:country:height', 'tablet:id:country:height', 'desktop:id:country:height',
  // An embedded stylesheet rule on the checkbox.
  'mobile:id:terms:width', 'tablet:id:terms:width', 'desktop:id:terms:width',
  // A colour outside the system.
  'mobile:id:footer-link:color', 'tablet:id:footer-link:color', 'desktop:id:footer-link:color',
  // A viewport-scoped declaration: only the desktop media query applies.
  'desktop:id:email:border-top-left-radius',
].sort();

const schema = JSON.parse(await readFile(new URL('../schemas/report-v3.schema.json', import.meta.url), 'utf8'));

function runAudit(outDir, configPath) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', configPath, '--out', outDir, '--record', '--capture-page',
    ], (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

test('the catalog engine inspects components and properties across viewports', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'workshop-'));
  try {
    const out = join(root, 'run');
    const result = await runAudit(out, 'config/workshop.json');
    assert.equal(result.status, 1, result.stderr);

    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    assert.equal(report.schemaVersion, '3');
    assert.equal(report.run.complete, true);
    assert.equal(report.summary.viewports, 3);
    assert.equal(report.summary.components, 9);

    const findings = report.findings
      .map(finding => `${finding.viewportId}:${finding.elementKey}:${finding.property}`)
      .sort();
    assert.deepEqual(findings, EXPECTED_FINDINGS);

    for (const finding of report.findings) {
      assert.equal(finding.expected.source, 'user-confirmed');
      assert.ok(finding.ruleId);
      assert.equal(finding.status, 'fail');
      assert.ok(finding.id.startsWith('f_'));
      assert.equal(finding.screenshot.path.startsWith(`viewports/${finding.viewportId}/screenshots/`), true);
    }

    // Valid variations are not defects.
    const team = report.checks.filter(check => check.elementKey === 'id:team-cta' && check.property === 'height');
    assert.equal(team.length, 3);
    for (const check of team) {
      assert.equal(check.status, 'pass');
      assert.equal(check.actual.value, 48);
    }
    const submit = report.checks.filter(check => check.elementKey === 'id:submit' && check.property === 'height');
    assert.deepEqual(submit.map(check => [check.viewportId, check.actual.value, check.status]), [
      ['mobile', 44, 'pass'], ['tablet', 40, 'pass'], ['desktop', 40, 'pass'],
    ]);

    // Ambiguity is reported, never turned into a defect: two radios share a name, and one
    // button has an attribute and a class that disagree about its variant.
    const ambiguous = report.checks.filter(check => check.status === 'ambiguous');
    assert.equal(ambiguous.length, 15, '6 radio checks + 9 classified checks');
    assert.ok(ambiguous.every(check => check.identity.ambiguous || check.reason === 'classification-ambiguous'));
    assert.ok(ambiguous.every(check => check.actual !== null), 'the value is still recorded');
    assert.equal(report.findings.some(finding => finding.elementKey === 'name:plan'), false);
    assert.equal(report.findings.some(finding => finding.elementKey === 'id:legacy-cta'), false);

    const legacy = report.checks.filter(check => check.elementKey === 'id:legacy-cta');
    assert.ok(legacy.length > 0);
    assert.ok(legacy.filter(check => check.status !== 'pass')
      .every(check => check.reason === 'classification-ambiguous'), 'conflicting classification is surfaced');

    // Unsupported properties are distinguished from failures.
    const unsupported = report.checks.filter(check => check.status === 'unsupported');
    assert.equal(unsupported.length, 3);
    assert.ok(unsupported.every(check => check.property === 'line-height'));
    assert.ok(unsupported.every(check => String(check.reason).startsWith('line-height-normal')));

    // Exclusions belong to the catalog and are counted per viewport.
    assert.equal(report.coverage.excluded.length, 3);
    assert.ok(report.coverage.excluded.every(exclusion => exclusion.selector === '#locked'));

    // Coverage states what was not inspected instead of implying completeness.
    assert.match(report.coverage.statement, /NOT inspected/);
    assert.ok(report.coverage.totals.unruledProperties > 0);

    const validate = new Ajv2020({ strict: false }).compile(schema);
    validate.errors = null;
    assert.equal(validate(report), true, JSON.stringify(validate.errors));

    const { manifest, problems } = await verifyRun(out);
    assert.deepEqual(problems, []);
    assert.equal(manifest.status, 'completed');
    assert.equal(manifest.exitCode, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('adding a rule is configuration, not code', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'workshop-rule-'));
  try {
    const catalog = JSON.parse(await readFile('catalog/workshop.json', 'utf8'));
    const link = catalog.components.find(component => component.id === 'link');
    link.rules.push({
      id: 'link.font-weight', property: 'font-weight', expected: 700, unit: 'number', tolerance: 0,
    });
    const catalogPath = join(root, 'catalog.json');
    await writeFile(catalogPath, JSON.stringify(catalog, null, 2));

    const config = JSON.parse(await readFile('config/workshop.json', 'utf8'));
    config.catalog = { path: catalogPath };
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config, null, 2));

    const out = join(root, 'run');
    const result = await runAudit(out, configPath);
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    const weightChecks = report.checks.filter(check => check.ruleId === 'link.font-weight');
    assert.ok(weightChecks.length >= 12, 'the new rule runs on every link in every viewport');
    assert.ok(weightChecks.some(check => check.status === 'fail'));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('a catalog pinned by hash refuses to run against a different file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-hash-'));
  try {
    const config = JSON.parse(await readFile('config/workshop.json', 'utf8'));
    config.catalog = { path: 'catalog/workshop.json', sha256: 'a'.repeat(64) };
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config, null, 2));

    const result = await runAudit(join(root, 'run'), configPath);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /catalog\.sha256 does not match/);
    const files = await readdir(join(root, 'run')).catch(() => []);
    assert.deepEqual(files.filter(name => name === 'report.json'), [], 'no report for an unconfirmed catalog');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void fixtureOrigin;
