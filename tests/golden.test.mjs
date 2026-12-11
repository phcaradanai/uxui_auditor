import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFixtureServer } from '../fixtures/server.mjs';
import { verifyRun } from '../dist/manifest.js';

/**
 * Golden regression — the contract the Studio must never break.
 *
 * The measurement itself is pinned by the reference browser, not by the Node patch, so
 * `nodeVersion` is normalised out along with the three documented volatile run fields.
 */
const GOLDEN_FINDING = 'f_167ef3ea78d9';
const GOLDEN_SCREENSHOT = '395473b24cf2ebb1a410dbe08b68f5bf87b6f2ff4133546c125660c3b9e8d96d';
// Rendered pixels depend on the platform. The frozen hash is asserted on the reference
// platform; elsewhere the same structure is asserted without pinning pixel values.
const REFERENCE_PLATFORM = process.platform === 'win32';
const VOLATILE = ['id', 'startedAt', 'durationMs', 'nodeVersion', 'toolVersion'];

function normalize(report) {
  const copy = structuredClone(report);
  for (const key of VOLATILE) delete copy.run[key];
  return `${JSON.stringify(copy, null, 2)}\n`;
}

function runAudit(outDir, runId) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js',
      '--config', 'config/m1.json',
      '--out', outDir,
      '--record',
      '--capture-page',
      '--run-id', runId,
    ], (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

const readEvents = async (dir) => (await readFile(join(dir, 'events.jsonl'), 'utf8'))
  .split('\n').filter(line => line.trim()).map(line => JSON.parse(line));

test('golden: finding identity, evidence hash and normalised report are stable', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'golden-'));
  try {
    const first = await runAudit(join(root, 'a'), 'golden-run-a');
    assert.equal(first.status, 1, first.stderr);
    const second = await runAudit(join(root, 'b'), 'golden-run-b');
    assert.equal(second.status, 1, second.stderr);

    const reportA = JSON.parse(await readFile(join(root, 'a', 'report.json'), 'utf8'));
    const reportB = JSON.parse(await readFile(join(root, 'b', 'report.json'), 'utf8'));

    assert.equal(reportA.findings.length, 1);
    assert.equal(reportA.findings[0].id, GOLDEN_FINDING);
    if (REFERENCE_PLATFORM) assert.equal(reportA.findings[0].screenshot.sha256, GOLDEN_SCREENSHOT);
    else assert.match(reportA.findings[0].screenshot.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(reportA.checks.map(check => check.actual?.value ?? null), [38, 40]);
    assert.deepEqual(reportA.summary, { checked: 2, passed: 1, failed: 1, skipped: 0 });

    // Two independent runs must normalise to byte-identical output.
    assert.equal(normalize(reportA), normalize(reportB));

    // ...and to the checked-in golden file.
    const golden = await readFile(new URL('./golden/m1-normalized.json', import.meta.url), 'utf8');
    if (REFERENCE_PLATFORM) {
      assert.equal(normalize(reportA), golden.replace(/\r\n/g, '\n'));
    } else {
      const scrub = (text) => text.replace(/"sha256": "[a-f0-9]{64}"/g, '"sha256": "<pixels>"');
      assert.equal(scrub(normalize(reportA)), scrub(golden.replace(/\r\n/g, '\n')));
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('golden: the recorded run verifies against its own manifest', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'golden-manifest-'));
  try {
    const result = await runAudit(root, 'golden-run-c');
    assert.equal(result.status, 1, result.stderr);

    const { manifest, problems } = await verifyRun(root);
    assert.deepEqual(problems, []);
    assert.equal(manifest.status, 'completed');
    assert.equal(manifest.exitCode, 1);
    assert.equal(manifest.eventCount, manifest.lastSeq);

    const roles = manifest.artifacts.map(artifact => artifact.role);
    for (const role of ['events', 'page-snapshot', 'report-html', 'report-json', 'screenshot']) {
      assert.ok(roles.includes(role), `manifest is missing the ${role} artifact`);
    }

    const events = await readEvents(root);
    assert.equal(events.length, manifest.eventCount);
    for (const [index, event] of events.entries()) {
      assert.equal(event.seq, index + 1, 'sequence must be gap-free and 1-based');
      assert.equal(event.id, `${event.runId}:${event.seq}`, 'event identity must be stable');
      assert.equal(event.runId, manifest.runId);
      assert.ok(['started', 'completed', 'instant'].includes(event.phase));
    }

    // Every measurement the UI can show exists as an event with the reported value.
    const measured = events.filter(event => event.type === 'element.measured');
    const report = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
    assert.deepEqual(
      measured.filter(event => event.payload.status !== 'skipped').map(event => event.payload.actual.value),
      report.checks.filter(check => check.actual).map(check => check.actual.value),
    );

    // Start/completion separation: each started operation is resolved exactly once.
    const started = events.filter(event => event.phase === 'started');
    const completed = events.filter(event => event.phase === 'completed');
    for (const open of started) {
      const sameOperation = completed.filter(event => event.operationId === open.operationId);
      assert.ok(sameOperation.length <= 1, `operation ${open.operationId} resolved more than once`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('golden: the event sequence for the reference fixture is stable', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'golden-events-'));
  try {
    await runAudit(root, 'golden-run-d');
    const events = await readEvents(root);
    const sequence = events.map(event => ({ type: event.type, phase: event.phase }));
    const golden = JSON.parse(await readFile(new URL('./golden/events.json', import.meta.url), 'utf8'));
    assert.deepEqual(sequence, golden);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('golden: a failed run records the failure instead of pretending to complete', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'golden-fail-'));
  try {
    const config = JSON.parse(await readFile('config/m1.json', 'utf8'));
    config.target.url = 'http://127.0.0.1:4173/missing.html';
    const configPath = join(root, 'config.json');
    await writeFile(configPath, JSON.stringify(config));

    const status = await new Promise((resolve, reject) => {
      execFile(process.execPath, [
        'dist/cli.js', '--config', configPath, '--out', join(root, 'run'),
        '--record', '--run-id', 'golden-run-fail',
      ], (error) => (error && typeof error.code !== 'number' ? reject(error) : resolve(error?.code ?? 0)));
    });
    assert.equal(status, 2);

    const events = await readEvents(join(root, 'run'));
    assert.ok(events.some(event => event.type === 'error.raised' && event.payload.code === 'load_failed'));
    assert.equal(events.at(-1).type, 'run.failed');

    const { manifest, problems } = await verifyRun(join(root, 'run'));
    assert.deepEqual(problems, []);
    assert.equal(manifest.status, 'failed');
    assert.equal(manifest.exitCode, 2);
    assert.ok(manifest.artifacts.every(artifact => artifact.role !== 'report-json'), 'a failed run has no report');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
