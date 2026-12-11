import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';

const { values } = parseArgs({ options: {
  runs: { type: 'string', default: '3' },
  config: { type: 'string', default: 'config/m1.json' },
  out: { type: 'string', default: 'out/repeat' },
} });
const runs = Number(values.runs);
assert.ok(Number.isSafeInteger(runs) && runs >= 2, '--runs must be an integer >= 2');
await mkdir(values.out, { recursive: true });
const root = await mkdtemp(join(resolve(values.out), 'runs-'));
const volatile = ['id', 'startedAt', 'durationMs'];
console.log('Output ' + root);
console.log('Excluded ' + volatile.map(key => 'run.' + key).join(', '));
let baseline;

function pixelDiff(first, second) {
  assert.deepEqual([first.width, first.height], [second.width, second.height]);
  let changed = 0;
  for (let i = 0; i < first.data.length; i += 4) {
    if (first.data[i] !== second.data[i] || first.data[i + 1] !== second.data[i + 1] ||
        first.data[i + 2] !== second.data[i + 2] || first.data[i + 3] !== second.data[i + 3]) changed++;
  }
  return changed;
}

for (let index = 1; index <= runs; index++) {
  const dir = join(root, String(index));
  const execution = spawnSync(process.execPath, ['dist/cli.js', '--config', values.config, '--out', dir], { encoding: 'utf8' });
  if (execution.error) throw execution.error;
  assert.ok([0, 1].includes(execution.status), execution.stderr || 'Unexpected audit exit');
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
  assert.equal(execution.status, report.findings.length ? 1 : 0);
  for (const key of volatile) delete report.run[key];
  const normalized = JSON.stringify(report, null, 2) + '\n';
  await writeFile(join(dir, 'report.normalized.json'), normalized);
  const images = await Promise.all(report.findings.map(async ({ id, screenshot }) => ({
    id, sha256: screenshot.sha256, png: PNG.sync.read(await readFile(join(dir, screenshot.path))),
  })));
  assert.ok(images.length > 0, 'Repeat proof requires at least one finding');
  if (baseline) {
    assert.equal(normalized, baseline.normalized, 'Normalized JSON changed');
    for (const [imageIndex, image] of images.entries()) {
      const reference = baseline.images[imageIndex];
      assert.equal(image.id, reference.id);
      const diff = pixelDiff(reference.png, image.png);
      console.log(`Run ${index}: ${image.id} sha256=${image.sha256} pixel diff=${diff}`);
      assert.equal(diff, 0);
    }
    console.log(`Run ${index}: normalized JSON byte diff=0`);
  } else {
    baseline = { normalized, images };
    for (const image of images) console.log(`Run 1: ${image.id} sha256=${image.sha256}`);
  }
}
