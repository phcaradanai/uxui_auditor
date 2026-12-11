/**
 * Capture the Phase 3 experience: a multi-component, multi-property inspection session.
 *
 *   npm run demo
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'evidence', 'phase4');
const PORT = Number(process.env.STUDIO_PORT ?? 4400);
const BASE = `http://127.0.0.1:${PORT}`;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function healthy() {
  try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; }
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
  page.setDefaultTimeout(30_000);
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));

  const shot = async (name) => {
    await page.screenshot({ path: join(OUT, name), animations: 'disabled' });
    process.stdout.write(`captured ${name}\n`);
  };
  const pickProperty = async (property) => {
    const row = page.locator(`.prop-table tbody tr[data-property="${property}"]`).first();
    if (!(await row.count())) return false;
    await row.click();
    await page.waitForTimeout(500);
    return true;
  };
  const pickFinding = async (text) => {
    const row = page.locator('.finding-row', { hasText: text }).first();
    if (!(await row.count())) return false;
    await row.click();
    await page.waitForTimeout(700);
    return true;
  };

  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    await shot('01-idle.png');

    // A genuine multi-component, multi-property, multi-viewport audit.
    await page.locator('.fixture', { hasText: 'Inspection workshop' }).click();
    await page.locator('#btn-run').click();
    await page.waitForFunction(
      () => ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent),
      null, { timeout: 180_000 },
    );
    await page.waitForTimeout(1600);
    if ((await page.locator('.component-row').count()) !== 9) throw new Error('expected nine components');
    await shot('02-finding-height.png');

    // Property-specific visualisations: each family draws something different.
    if (await pickFinding('Card')) { await pickProperty('padding-left'); await shot('03-padding-region.png'); }
    if (await pickFinding('Link')) { await pickProperty('color'); await shot('04-colour-swatch.png'); }
    if (await pickFinding('Input')) { await pickProperty('border-top-left-radius'); await shot('05-radius-corner.png'); }

    // An unsupported property is shown as unsupported, not as a defect.
    const note = page.locator('.anno-box[data-key="id:hero-note"]').first();
    if (await note.count()) {
      await note.click();
      await page.waitForTimeout(600);
      await pickProperty('line-height');
      await shot('06-typography-unsupported.png');
    }

    // The root cause: what the value is, which declaration produced it, and why.
    await pickFinding('Button');
    await page.waitForTimeout(900);
    await shot('07-root-cause.png');
    const cause = page.locator('.cause details').first();
    if (await cause.count()) { await cause.click(); await page.waitForTimeout(400); }
    await shot('08-cause-evidence.png');
    await page.locator('#chapter-list').screenshot({ path: join(OUT, '09-chapters.png') });
    process.stdout.write('captured 09-chapters.png\n');

    // The component list and the coverage statement written by the engine.
    await page.locator('.panel--left').screenshot({ path: join(OUT, '10-components-coverage.png') });
    process.stdout.write('captured 10-components-coverage.png\n');
    await page.locator('#inspector').screenshot({ path: join(OUT, '11-inspector-rules.png') });
    process.stdout.write('captured 11-inspector-rules.png\n');

    // Responsive comparison of one element across widths.
    await page.locator('#view-compare').click();
    await page.waitForTimeout(1500);
    if ((await page.locator('.device').count()) !== 3) throw new Error('compare view did not render three frames');
    await shot('12-compare.png');
    await page.locator('#view-focus').click();
    await page.waitForTimeout(600);

    // Guided playback of the whole session.
    await page.locator('#btn-replay').click();
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent === 'REPLAY',
      null, { timeout: 5_000 },
    );
    await page.waitForTimeout(2200);
    await shot('13-replay.png');
    await page.waitForFunction(
      () => document.querySelector('#mode-badge').textContent !== 'REPLAY',
      null, { timeout: 180_000 },
    );

    await page.locator('#btn-details').click();
    await page.waitForTimeout(500);
    await shot('14-details.png');
    await page.locator('#btn-details-close').click();

    await page.setViewportSize({ width: 1180, height: 900 });
    await page.waitForTimeout(800);
    await shot('15-compact.png');
    await page.setViewportSize({ width: 1600, height: 1000 });

    const reducedContext = await browser.newContext({
      viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce',
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto(BASE, { waitUntil: 'networkidle' });
    await reducedPage.waitForTimeout(500);
    await reducedPage.screenshot({ path: join(OUT, '16-reduced-motion.png'), animations: 'disabled' });
    process.stdout.write('captured 13-reduced-motion.png\n');
    await reducedContext.close();

    if (consoleErrors.length) throw new Error(`console errors: ${consoleErrors.join(' | ')}`);
  } finally {
    await Promise.race([context.close().catch(() => {}), delay(25_000)]);
    await Promise.race([browser.close().catch(() => {}), delay(25_000)]);
  }

  const videos = await readdir(videoDir).catch(() => []);
  if (videos.length) {
    const target = join(OUT, 'studio-root-cause-demo.webm');
    await rm(target, { force: true });
    await rename(join(videoDir, videos[0]), target);
    const info = await stat(target);
    process.stdout.write(`recorded studio-root-cause-demo.webm (${(info.size / 1024 / 1024).toFixed(1)} MB)\n`);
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
