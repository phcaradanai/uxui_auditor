import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { writeReport } from '../../dist/report.js';

const screenshotPath = new URL('./screenshots/fixture-38.png', import.meta.url);
const screenshotBytes = await readFile(screenshotPath);
const screenshotHash = createHash('sha256').update(screenshotBytes).digest('hex');
const viewport = { width: 1280, height: 800, deviceScaleFactor: 1 };
const common = {
  ruleId: 'input.regular.height',
  component: 'Input',
  size: 'regular',
  url: 'http://127.0.0.1:4173/input-height.html',
  selectorMatchCount: 1,
  viewport,
  property: 'height',
  expected: { value: 40, unit: 'px', tolerance: 0, source: 'user-confirmed' },
};
const failedCheck = {
  ...common,
  status: 'fail',
  selector: '#input-38',
  actual: { value: 38, unit: 'px' },
  delta: -2,
  elementRect: { x: 120, y: 212, width: 320, height: 38 },
  id: 'f_3a9c1e5b7d4e',
  screenshot: {
    path: 'screenshots/fixture-38.png',
    highlightRect: { x: 24, y: 24, width: 320, height: 38 },
    sha256: screenshotHash,
  },
};
const report = {
  schemaVersion: '1',
  run: {
    id: 'example-run',
    startedAt: '2026-11-14T05:00:00.000Z',
    durationMs: 42,
    toolVersion: '1.0.0',
    nodeVersion: 'v24.22.3',
    playwrightVersion: '1.56.1',
    chromiumVersion: 'example-chromium-version',
    configSha256: 'a'.repeat(64),
  },
  summary: { checked: 2, passed: 1, failed: 1, skipped: 0 },
  checks: [
    failedCheck,
    {
      ...common,
      status: 'pass',
      selector: '#input-40',
      actual: { value: 40, unit: 'px' },
      delta: 0,
      elementRect: { x: 120, y: 274, width: 320, height: 40 },
    },
  ],
  findings: [failedCheck],
};

await writeReport(fileURLToPath(new URL('.', import.meta.url)), report);
