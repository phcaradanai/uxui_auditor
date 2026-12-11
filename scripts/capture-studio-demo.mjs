/**
 * Capture the Phase 2 experience: real screenshots of a multi-viewport session plus an
 * end-to-end screen recording. Everything is produced by driving the actual application.
 *
 *   npm run demo
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'evidence', 'phase2');
const PORT = Number(process.env.STUDIO_PORT ?? 4400);
const BASE = `http://127.0.0.1:${PORT}`;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function healthy() {
  try {
    return (await fetch(`${BASE}/api/health`)).ok;
  } catch {
    return false;
  }
}

async function waitForHealth(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthy()) return;
    await delay(200);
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
  page.setDefaultTimeout(25_000);
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));

  const shot = async (name) => {
    await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
    process.stdout.write(`captured ${name}\n`);
  };

  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    await shot('01-idle.png');

    // A genuine three-viewport audit against the responsive fixture.
    await page.locator('.fixture', { hasText: 'Responsive checkout' }).click();
    await page.locator('#btn-run').click();
    await page.waitForFunction(
      () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
      null, { timeout: 120_000 },
    );
    await page.waitForTimeout(1200);
    if ((await page.locator('.vp-chip').count()) !== 3) throw new Error('expected three viewport chips');
    await shot('02-finding-mobile.png');

    // Viewport transition: the frame resizes and the same element stays selected.
    const selected = await page.locator('.insp-sub').textContent();
    await page.locator('.vp-chip').nth(1).click();
    await page.waitForTimeout(420);
    await shot('03-viewport-transition.png');
    await page.waitForTimeout(900);
    if ((await page.locator('.insp-sub').textContent()) !== selected) {
      throw new Error('element selection was lost across the viewport switch');
    }
    await shot('04-finding-tablet.png');

    // Comparative inspection: every captured width side by side.
    await page.locator('#view-compare').click();
    await page.waitForTimeout(1400);
    if ((await page.locator('.device').count()) !== 3) throw new Error('compare view did not render three frames');
    await shot('05-compare.png');
    await page.locator('#inspector').screenshot({ path: join(OUT, '06-inspector.png') });

    // From a finding to its evidence, at the viewport where it occurs.
    await page.locator('#view-focus').click();
    await page.waitForTimeout(700);
    await page.locator('.finding-row').first().click();
    await page.waitForTimeout(900);
    if (!(await page.locator('.evidence img').count())) throw new Error('finding did not surface its evidence');
    await shot('07-finding-evidence.png');

    // Guided playback of the whole multi-viewport session.
    await page.locator('#btn-replay').click();
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent === 'REPLAY',
      null, { timeout: 5_000 },
    );
    await page.waitForTimeout(2200);
    await shot('08-replay.png');
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent !== 'REPLAY',
      null, { timeout: 120_000 },
    );

    // Technical detail on demand.
    await page.locator('#btn-details').click();
    await page.waitForTimeout(500);
    await shot('09-details.png');
    await page.locator('#btn-details-close').click();

    // The instrument at a narrower desktop width.
    await page.setViewportSize({ width: 1180, height: 900 });
    await page.waitForTimeout(800);
    await shot('10-compact.png');
    await page.setViewportSize({ width: 1600, height: 1000 });

    // Reduced motion: the same session must remain usable without animation.
    const reducedContext = await browser.newContext({
      viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce',
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(BASE, { waitUntil: 'networkidle' });
    await reducedPage.waitForTimeout(500);
    await reducedPage.screenshot({ path: join(OUT, '11-reduced-motion.png'), animations: 'disabled' });
    process.stdout.write('captured 11-reduced-motion.png\n');
    await reducedContext.close();

    if (consoleErrors.length) throw new Error(`console errors: ${consoleErrors.join(' | ')}`);
  } finally {
    await Promise.race([context.close().catch(() => {}), delay(20_000)]);
    await Promise.race([browser.close().catch(() => {}), delay(20_000)]);
  }

  const videos = await readdir(videoDir).catch(() => []);
  if (videos.length) {
    const target = join(OUT, 'studio-responsive-demo.webm');
    await rm(target, { force: true });
    await rename(join(videoDir, videos[0]), target);
    const info = await stat(target);
    process.stdout.write(`recorded studio-responsive-demo.webm (${(info.size / 1024 / 1024).toFixed(1)} MB)\n`);
    await rm(videoDir, { recursive: true, force: true });
  } else {
    process.stdout.write('warning: no video was produced\n');
  }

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
