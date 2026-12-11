import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { verifyRun } from '../dist/manifest.js';
import { startFixtureServer } from '../fixtures/server.mjs';

const schema = JSON.parse(await readFile(new URL('../schemas/report-v2.schema.json', import.meta.url), 'utf8'));
const v1Schema = JSON.parse(await readFile(new URL('../schemas/report.schema.json', import.meta.url), 'utf8'));

function compile(document) {
  const ajv = new Ajv2020({ strict: false });
  ajv.addFormat('date-time', value => !Number.isNaN(Date.parse(value)) && value.includes('T'));
  ajv.addFormat('uri', value => { try { new URL(value); return true; } catch { return false; } });
  return ajv.compile(document);
}

function runAudit(outDir, configPath) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', configPath, '--out', outDir, '--record', '--capture-page',
    ], (error, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stderr });
    });
  });
}

test('report v2 validates, and tampering is rejected', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'report-v2-'));
  try {
    const configPath = join(root, 'config.json');
    await writeFile(configPath, await readFile('config/responsive.json', 'utf8'));
    const out = join(root, 'run');
    await runAudit(out, configPath);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));

    const validate = compile(schema);
    assert.equal(validate(report), true, JSON.stringify(validate.errors));

    // Every check belongs to a declared viewport, and every viewport owns exactly its own checks.
    for (const viewport of report.viewports) {
      for (const check of viewport.checks) {
        assert.equal(check.viewportId, viewport.id);
        assert.equal(check.url, viewport.url);
      }
    }
    assert.equal(
      report.checks.length,
      report.viewports.reduce((total, viewport) => total + viewport.checks.length, 0),
    );
    assert.deepEqual(
      report.findings.map(finding => finding.id).sort(),
      report.checks.filter(check => check.status === 'fail').map(check => check.id).sort(),
    );

    // Evidence files exist and hash to the value recorded in the report.
    for (const finding of report.findings) {
      const bytes = await readFile(join(out, finding.screenshot.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), finding.screenshot.sha256);
    }
    for (const viewport of report.viewports) {
      const bytes = await readFile(join(out, viewport.snapshot.path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), viewport.snapshot.sha256);
    }

    // Tampering with a viewport identity is caught by the run verifier, which checks
    // referential integrity that a JSON Schema alone cannot express.
    const tampered = structuredClone(report);
    tampered.viewports[0].checks[0].viewportId = 'ghost';
    await writeFile(join(out, 'report.json'), JSON.stringify(tampered, null, 2));
    const { problems } = await verifyRun(out);
    assert.ok(problems.some(problem => problem.includes('is filed under mobile but claims ghost')), problems.join('\n'));
    assert.ok(problems.some(problem => problem.includes('artifact hash mismatch: report.json')), problems.join('\n'));

    // A report that files a check under the wrong viewport is also caught.
    const misfiled = structuredClone(report);
    misfiled.viewports[1].checks[0].viewportId = report.viewports[0].id;
    await writeFile(join(out, 'report.json'), JSON.stringify(misfiled, null, 2));
    const second = await verifyRun(out);
    assert.ok(second.problems.some(problem => problem.includes('is filed under')), second.problems.join('\n'));

    // A v2 report is not a v1 report.
    const validateV1 = compile(v1Schema);
    assert.equal(validateV1(report), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('a v1 configuration still produces a v1 report', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'report-v1-'));
  try {
    const out = join(root, 'run');
    await runAudit(out, 'config/m1.json');
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    assert.equal(report.schemaVersion, '1');
    const validateV1 = compile(v1Schema);
    assert.equal(validateV1(report), true, JSON.stringify(validateV1.errors));
    assert.equal('viewports' in report, false);
    assert.equal(report.summary.viewports, undefined);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
