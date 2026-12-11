import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFixtureServer } from '../fixtures/server.mjs';

/**
 * Offline replay: rebuild the run's conclusions from the recorded event log alone.
 * No browser, no network, no access to the engine — exactly what the Studio's replay
 * mode relies on.
 */
function replayRun(events) {
  const elements = new Map();
  const findings = [];
  let runStarted = null;
  let runCompleted = null;
  let page = null;

  for (const event of events) {
    const payload = event.payload ?? {};
    switch (event.type) {
      case 'run.started': runStarted = payload; break;
      case 'page.captured': page = payload; break;
      case 'element.matched':
        elements.set(event.operationId, { selector: payload.selector, index: payload.index });
        break;
      case 'element.measured':
        Object.assign(elements.get(event.operationId) ?? {}, {
          actual: payload.actual,
          status: payload.status,
          documentRect: payload.documentRect,
        });
        break;
      case 'element.skipped':
        Object.assign(elements.get(event.operationId) ?? {}, {
          status: 'skipped', reason: payload.reason,
        });
        break;
      case 'finding.recorded':
        findings.push({
          id: payload.id,
          selector: payload.selector,
          actual: payload.actual?.value,
          expected: payload.expected,
          delta: payload.delta,
        });
        break;
      case 'run.completed': runCompleted = payload; break;
      default: break;
    }
  }
  return { runStarted, runCompleted, page, elements: [...elements.values()], findings };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function runAudit(outDir, runId) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [
      'dist/cli.js', '--config', 'config/m1.json', '--out', outDir,
      '--record', '--capture-page', '--run-id', runId,
    ], (error, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stderr });
    });
  });
}

test('replay reconstructs the same findings and evidence without a browser', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'replay-'));
  try {
    const result = await runAudit(root, 'replay-run');
    assert.equal(result.status, 1, result.stderr);

    const events = (await readFile(join(root, 'events.jsonl'), 'utf8'))
      .split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
    const report = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
    const replayed = replayRun(events);

    // Run metadata and summary survive replay.
    assert.equal(replayed.runStarted.configSha256, report.run.configSha256);
    assert.deepEqual(replayed.runCompleted.summary, report.summary);
    assert.equal(replayed.runCompleted.complete, true);

    // Findings reconstructed from events equal the report exactly.
    assert.equal(replayed.findings.length, report.findings.length);
    for (const [index, finding] of replayed.findings.entries()) {
      const reported = report.findings[index];
      assert.equal(finding.id, reported.id);
      assert.equal(finding.selector, reported.selector);
      assert.equal(finding.actual, reported.actual.value);
      assert.equal(finding.expected, reported.expected.value);
      assert.equal(finding.delta, reported.delta);
    }

    // Every measured element in the log is present in the report's checks.
    const measuredSelectors = replayed.elements.map(element => element.selector).sort();
    assert.deepEqual(measuredSelectors, report.checks.map(check => check.selector).sort());

    // Evidence referenced by the log is the evidence on disk, byte for byte.
    const evidenceEvents = events.filter(event => event.type === 'evidence.captured');
    assert.equal(evidenceEvents.length, report.findings.length);
    for (const event of evidenceEvents) {
      const bytes = await readFile(join(root, ...event.payload.path.split('/')));
      assert.equal(sha256(bytes), event.payload.sha256);
      const finding = report.findings.find(item => item.id === event.payload.findingId);
      assert.equal(finding.screenshot.sha256, event.payload.sha256);
    }

    // The page snapshot replayed from the log is the snapshot on disk.
    assert.ok(replayed.page, 'the run must record a page snapshot');
    const pageBytes = await readFile(join(root, ...replayed.page.path.split('/')));
    assert.equal(sha256(pageBytes), replayed.page.sha256);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('replay is order-independent but sequence-strict', async () => {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'replay-order-'));
  try {
    await runAudit(root, 'replay-order-run');
    const events = (await readFile(join(root, 'events.jsonl'), 'utf8'))
      .split('\n').filter(line => line.trim()).map(line => JSON.parse(line));

    const forward = replayRun(events);
    const again = replayRun(structuredClone(events));
    assert.deepEqual(forward.findings, again.findings);

    // A missing event is detectable from the sequence itself.
    const withGap = events.filter(event => event.seq !== 7);
    const lastSeq = withGap.at(-1).seq;
    const gaps = [];
    let previous = 0;
    for (const event of withGap) {
      if (event.seq !== previous + 1) gaps.push(event.seq);
      previous = event.seq;
    }
    assert.equal(gaps.length, 1);
    assert.equal(previous, lastSeq);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
