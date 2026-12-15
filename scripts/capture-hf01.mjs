import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const OUT = 'evidence/phase4.1.3-hf01';
await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const runtime = { console: [], pageErrors: [], failedRequests: [] };
page.on('console', (message) => { if (message.type() === 'error') runtime.console.push(message.text()); });
page.on('pageerror', (error) => runtime.pageErrors.push(error.message));
page.on('requestfailed', (request) => runtime.failedRequests.push(`${request.url()} :: ${request.failure()?.errorText}`));

await page.goto('http://127.0.0.1:4400', { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const state = window.__studio.state;
  const finding = state.report.findings.find(entry => entry.selector === '#card-basic');
  state.activeViewportId = finding.viewportId;
  state.selectedKey = finding.selector;
  state.selectedProperty = finding.property;
  state.focusKey = finding.selector;
  window.__studio.renderAll();
});
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/01-restored-stage.png`, animations: 'disabled' });

await page.evaluate(() => { window.__studio.startJourney(); window.__studio.pause(); });
const names = ['02-observe', '03-acquire', '04-measure', '05-compare', '06-diagnose', '07-verify', '08-continue'];
const regions = {};
for (let index = 0; index < 7; index++) {
  await page.evaluate((target) => window.__studio.goToBeat(target), index);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${names[index]}.png`, animations: 'disabled' });
  regions[names[index]] = await page.evaluate(() => {
    const windowBox = document.querySelector('.device .device__window').getBoundingClientRect();
    const drawerOpen = document.body.dataset.drawer !== 'closed';
    const drawer = drawerOpen ? document.querySelector('#diagnosis').getBoundingClientRect() : null;
    const right = drawer ? Math.min(windowBox.right, drawer.left) : windowBox.right;
    return {
      x: Math.round(windowBox.left) + 8,
      y: Math.round(windowBox.top) + 8,
      width: Math.max(1, Math.round(right - windowBox.left) - 16),
      height: Math.max(1, Math.round(windowBox.height) - 16),
    };
  });
  process.stdout.write(`captured ${names[index]} (${regions[names[index]].width}×${regions[names[index]].height} evidence region)\n`);
}
await writeFile(`${OUT}/beat-regions.json`, `${JSON.stringify(regions, null, 2)}\n`);
await browser.close();
await writeFile(`${OUT}/capture-runtime.json`, `${JSON.stringify(runtime, null, 2)}\n`);
console.log('capture complete', JSON.stringify(runtime).slice(0, 200));
