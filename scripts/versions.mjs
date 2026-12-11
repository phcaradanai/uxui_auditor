import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const browser = await chromium.launch({ headless: true });
try {
  console.log(JSON.stringify({
    node: process.version,
    playwright: require('playwright/package.json').version,
    chromium: browser.version(),
  }, null, 2));
} finally {
  await browser.close();
}
