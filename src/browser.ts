import { chromium, type Browser, type Page, type ElementHandle } from 'playwright';
import type { Config, Rect, SkipReason } from './contracts.js';

interface Position {
  elementRect: Rect;
  documentRect: Rect;
  documentSize: { width: number; height: number };
}

export type Measurement = Position & (
  { actual: number; status: 'pass' | 'fail' } |
  { actual: null; status: 'skipped'; reason: SkipReason }
);

export async function openPage(config: Config): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({ headless: true });
  try {
    const { width, height, deviceScaleFactor } = config.viewport;
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor,
      locale: 'en-US',
      timezoneId: 'UTC',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const response = await page.goto(config.target.url, { waitUntil: 'load', timeout: 20_000 });
    if (!response?.ok()) throw new Error(`Page load failed: HTTP ${response?.status() ?? 'unknown'}`);
    await page.evaluate(async () => { await document.fonts.ready; });
    return { browser, page };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function measureInputs(page: Page, config: Config):
Promise<(Measurement & { element: ElementHandle<Element> })[]> {
  const [component] = config.components;
  const [rule] = component.rules;
  const elements = await page.evaluateHandle(match => {
    try {
      return Array.from(document.querySelectorAll(match));
    } catch {
      throw new Error('components[0].match: invalid CSS selector');
    }
  }, component.match);
  const properties = await elements.getProperties();
  await elements.dispose();
  const measurements = [];
  for (const handle of properties.values()) {
    const element = handle.asElement()! as ElementHandle<Element>;
    const geometry = await element.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      let reason: SkipReason | undefined;
      for (let ancestor: Element | null = node; ancestor; ancestor = ancestor.parentElement) {
        if (getComputedStyle(ancestor).display === 'none') {
          reason = 'display-none';
          break;
        }
      }
      if (!reason && (style.visibility === 'hidden' || style.visibility === 'collapse')) {
        reason = 'visibility-hidden';
      }
      if (!reason && (width === 0 || height === 0)) reason = 'zero-size';
      const root = document.documentElement;
      const body = document.body;
      const documentSize = {
        width: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth, body?.scrollWidth ?? 0, body?.offsetWidth ?? 0),
        height: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
      };
      return {
        elementRect: { x, y, width, height },
        documentRect: { x: x + scrollX, y: y + scrollY, width, height },
        documentSize,
        reason,
      };
    });
    const { reason, ...position } = geometry;
    if (reason) {
      measurements.push({ ...position, element, status: 'skipped' as const, actual: null, reason });
    } else {
      const actual = Number(position.elementRect.height.toFixed(2));
      const delta = difference(actual, rule.expected);
      const status = Math.abs(delta) > rule.tolerance ? 'fail' : 'pass';
      measurements.push({ ...position, element, status, actual } as const);
    }
  }
  return measurements;
}

export function difference(actual: number, expected: number): number {
  // Normalize binary rounding noise without truncating the configured expectation.
  return Number((actual - expected).toPrecision(15));
}
