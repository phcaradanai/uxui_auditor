import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFixtureServer } from '../fixtures/server.mjs';

const base = JSON.parse(await readFile(new URL('../config/m1.json', import.meta.url), 'utf8'));

function run(args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['dist/cli.js', ...args], (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

test('CLI reports audited coverage and returns documented exit codes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm1-cli-'));
  const server = await startFixtureServer();
  try {
    const variants = [
      ['', 1, { checked: 2, passed: 1, failed: 1, skipped: 0 }, [38, 40]],
      ['-40', 0, { checked: 2, passed: 2, failed: 0, skipped: 0 }, [40, 40]],
      ['-39', 1, { checked: 2, passed: 1, failed: 1, skipped: 0 }, [39, 40]],
      ['-41', 1, { checked: 2, passed: 1, failed: 1, skipped: 0 }, [41, 40]],
      ['-hidden', 1, { checked: 3, passed: 1, failed: 1, skipped: 1 }, [38, 40, null]],
      ['-compact', 1, { checked: 2, passed: 1, failed: 1, skipped: 0 }, [38, 40]],
    ];

    for (const [suffix, exit, summary, actuals] of variants) {
      const url = base.target.url.replace('.html', suffix + '.html');
      const config = join(root, 'config.json');
      const out = join(root, suffix.slice(1) || 'main');
      await writeFile(config, JSON.stringify({ ...base, target: { url } }));
      const result = await run(['--config', config, '--out', out]);
      assert.equal(result.status, exit, result.stderr);
      const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
      assert.deepEqual(report.summary, summary);
      assert.deepEqual(report.checks.map(check => check.actual?.value ?? null), actuals);
      assert.deepEqual(report.findings, report.checks.filter(check => check.status === 'fail'));
      assert.deepEqual(report.checks.map(check => check.selectorMatchCount), actuals.map(() => 1));
      if (suffix === '-hidden') assert.equal(report.checks[2].reason, 'display-none');
      if (exit) {
        assert.deepEqual(await readdir(join(out, 'screenshots')), [report.findings[0].id + '.png']);
      }
      console.log(JSON.stringify({ url, exit, summary, actuals }));
    }

    const config = join(root, 'config.json');
    await writeFile(config, JSON.stringify({ ...base, target: { url: 'http://127.0.0.1:4173/missing.html' } }));
    const result = await run(['--config', config, '--out', join(root, 'missing')]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /HTTP 404/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('CLI fails if a selector becomes ambiguous after choosing it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm1-selector-'));
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`
      <input id="unstable" class="text-input" style="height:38px;box-sizing:border-box">
      <script>
        const select = document.querySelectorAll.bind(document);
        document.querySelectorAll = (selector) => {
          const matches = select(selector);
          if (selector === '#unstable' && matches.length === 1) {
            matches[0].after(matches[0].cloneNode());
          }
          return matches;
        };
      </script>
    `);
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const config = join(root, 'config.json');
    const out = join(root, 'out');
    await writeFile(config, JSON.stringify({ ...base, target: { url } }));
    const result = await run(['--config', config, '--out', out]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /#unstable matched 2 elements/);
    await assert.rejects(readFile(join(out, 'report.json')), { code: 'ENOENT' });
    console.log(result.stderr.trim() + ' (exit 2)');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
