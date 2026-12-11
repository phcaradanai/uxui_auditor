import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFixtureServer } from '../fixtures/server.mjs';
import { verifyRun } from '../dist/manifest.js';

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

async function withRun(callback) {
  const server = await startFixtureServer();
  const root = await mkdtemp(join(tmpdir(), 'manifest-'));
  try {
    const result = await runAudit(root, 'manifest-run');
    assert.equal(result.status, 1, result.stderr);
    await callback(root);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
}

test('manifest accepts an untouched run', async () => {
  await withRun(async (root) => {
    const { manifest, problems } = await verifyRun(root);
    assert.deepEqual(problems, []);
    assert.equal(manifest.runId, 'manifest-run');
    const roles = manifest.artifacts.map(artifact => artifact.role).sort();
    for (const role of ['events', 'page-snapshot', 'report-html', 'report-json', 'screenshot']) {
      assert.ok(roles.includes(role), `missing ${role}`);
    }
    for (const artifact of manifest.artifacts) {
      assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
      assert.ok(artifact.bytes > 0);
    }
  });
});

test('manifest detects an edited artifact', async () => {
  await withRun(async (root) => {
    const path = join(root, 'screenshots', 'f_167ef3ea78d9.png');
    const bytes = await readFile(path);
    bytes[bytes.length - 1] = bytes[bytes.length - 1] ^ 0xff;
    await writeFile(path, bytes);
    const { problems } = await verifyRun(root);
    assert.ok(problems.some(problem => problem.includes('artifact hash mismatch')), problems.join('\n'));
  });
});

test('manifest detects a missing artifact', async () => {
  await withRun(async (root) => {
    await unlink(join(root, 'target', 'page.png'));
    const { problems } = await verifyRun(root);
    assert.ok(problems.some(problem => problem.includes('missing artifact: target/page.png')), problems.join('\n'));
  });
});

test('manifest detects an undeclared artifact', async () => {
  await withRun(async (root) => {
    await writeFile(join(root, 'stray.txt'), 'not part of the run');
    const { problems } = await verifyRun(root);
    assert.ok(problems.some(problem => problem.includes('undeclared artifact')), problems.join('\n'));
  });
});

test('manifest detects an incomplete or corrupted event log', async () => {
  await withRun(async (root) => {
    const file = join(root, 'events.jsonl');
    const lines = (await readFile(file, 'utf8')).split('\n').filter(line => line.trim());
    // Drop an event: the gap and the count must both be reported.
    lines.splice(5, 1);
    await writeFile(file, `${lines.join('\n')}\n`);
    const { problems } = await verifyRun(root);
    assert.ok(problems.some(problem => problem.includes('sequence gap')), problems.join('\n'));
    assert.ok(problems.some(problem => problem.includes('event count mismatch')), problems.join('\n'));
  });
});

test('manifest reports an interrupted run as incomplete', async () => {
  const root = await mkdtemp(join(tmpdir(), 'manifest-interrupted-'));
  try {
    await writeFile(join(root, 'events.jsonl'), '{"seq":1}\n');
    const { manifest, problems } = await verifyRun(root);
    assert.equal(manifest, null);
    assert.ok(problems[0].includes('incomplete'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
