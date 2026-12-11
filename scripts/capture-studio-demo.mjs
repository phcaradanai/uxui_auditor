/**
 * Capture the Phase 1 experience: real screenshots of the Studio plus an end-to-end
 * screen recording. Everything here is produced by driving the actual application —
 * no mockups, no composited images.
 *
 *   npm run demo
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'evidence', 'phase1');
const PORT = Number(process.env.STUDIO_PORT ?? 4400);
const BASE = `http://127.0.0.1:${PORT}`;

async function healthy() {
  try {
    const response = await fetch(`${BASE}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function waitForHealth(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthy()) return;
    await new Promise(resil => setTimeout(resil, 200));
  }
  throw new Error('Studio server did not start');
}

async function main() {
  await mkdir(OUT, { recursive: true });

  let server = null;
  if (!(await healthy())) {
    server = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', chunk => process.stdout.write(`[studio] ${chunk}`));
    server.stderr.on('data', chunk => process.stderr.write(`[studio] ${chunk}`));
    await waitForHealth();
  }

  const videoDir = join(OUT, '.video');
  await rm(videoDir, { recursive: true, force: true });
  await mkdir(videoDir, { recursive: true });

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    recordVideo: { dir: videoDir, size: { width: 1600, height: 1000 } },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));

  const shot = async (name) => {
    await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
    process.stdout.write(`captured ${name}\n`);
  };

  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await shot('01-idle.png');

    // Baseline audit, driven entirely from the interface.
    await page.locator('.fixture', { hasText: 'Baseline' }).click();
    await page.locator('#btn-run').click();
    await page.waitForFunction(
      () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
      null, { timeout: 60_000 },
    );
    await page.waitForTimeout(900);
    await shot('02-finding-focus.png');

    await page.locator('#inspector').screenshot({ path: join(OUT, '03-inspector.png') });

    // Guided playback of the same recorded session — explicitly labelled REPLAY.
    await page.locator('#btn-replay').click();
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent === 'REPLAY',
      null, { timeout: 5_000 },
    );
    await page.waitForTimeout(1600);
    await shot('04-replay.png');
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent !== 'REPLAY',
      null, { timeout: 30_000 },
    );

    // Technical detail, one deliberate action away.
    await page.locator('#btn-details').click();
    await page.waitForTimeout(400);
    await shot('05-details.png');
    await page.locator('#btn-details-close').click();

    // A skipped element is a real state, and it is shown as one: the engine recorded it
    // with display:none, so there is no drawable box — the inspector carries the state.
    await page.locator('.fixture', { hasText: 'Hidden input' }).click();
    await page.locator('#btn-run').click();
    await page.waitForFunction(
      () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
      null, { timeout: 60_000 },
    );
    await page.waitForTimeout(900);
    await page.locator('.tick[title*="element.skipped"]').first().click();
    await page.waitForTimeout(700);
    const skipped = await page.locator('.pill[data-status="skipped"]').first().textContent();
    if (!skipped.includes('SKIPPED')) throw new Error('the skipped state did not reach the inspector');
    const reason = await page.locator('.why').first().textContent();
    if (!reason.includes('display-none')) throw new Error('the skip reason is not shown');
    await shot('06-skipped-state.png');

    // Responsive behaviour of the instrument itself.
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.waitForTimeout(700);
    await shot('07-compact-viewport.png');
    await page.setViewportSize({ width: 1600, height: 1000 });

    if (consoleErrors.length) throw new Error(`console errors: ${consoleErrors.join(' | ')}`);
  } finally {
    // Video finalisation can outlive a busy page; never let capture hang the build.
    await Promise.race([context.close().catch(() => {}), delay(15_000)]);
    await Promise.race([browser.close().catch(() => {}), delay(15_000)]);
  }

  const videos = await readdir(videoDir).catch(() => []);
  if (videos.length) {
    const source = join(videoDir, videos[0]);
    const target = join(OUT, 'studio-demo.webm');
    await rm(target, { force: true });
    await rename(source, target);
    const info = await stat(target);
    process.stdout.write(`recorded studio-demo.webm (${(info.size / 1024 / 1024).toFixed(1)} MB)\n`);
    await rm(videoDir, { recursive: true, force: true });
  } else {
    process.stdout.write('warning: no video was produced\n');
  }

  // A contact sheet so the recording can be reviewed without opening it.
  const files = (await readdir(OUT)).filter(name => name.endsWith('.png')).sort();
  process.stdout.write(`screenshots: ${files.join(', ')}\n`);

  if (server) {
    server.kill();
    await Promise.race([new Promise(resolveClose => server.once('close', resolveClose)), delay(5_000)]);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
