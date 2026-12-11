import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { ElementHandle } from 'playwright';
import type { Config, Rect, Rule, SkipReason, ViewportEntry } from './contracts.js';

interface Position {
  elementRect: Rect;
  documentRect: Rect;
  documentSize: { width: number; height: number };
}

export type Measurement = Position & (
  { actual: number; status: 'pass' | 'fail' } |
  { actual: null; status: 'skipped'; reason: SkipReason }
);

export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

/**
 * Deterministic browser context for one viewport. Every measured pixel depends on these
 * settings, so they are pinned here rather than at each call site.
 */
export async function openViewport(
  browser: Browser,
  url: string,
  viewport: ViewportEntry,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: 'load', timeout: 20_000 });
    if (!response?.ok()) throw new Error(`Page load failed: HTTP ${response?.status() ?? 'unknown'}`);
    await page.evaluate(async () => { await document.fonts.ready; });
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** Compatibility wrapper: one browser, the configuration's first viewport. */
export async function openPage(config: Config): Promise<{ browser: Browser; page: Page }> {
  const browser = await launchBrowser();
  try {
    const { page } = await openViewport(browser, config.target.url, config.viewports[0]);
    return { browser, page };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

/** All elements matching one CSS selector, in DOM order. */
export async function matchSelector(page: Page, selector: string): Promise<ElementHandle<Element>[]> {
  const elements = await page.evaluateHandle(match => {
    try {
      return Array.from(document.querySelectorAll(match));
    } catch {
      throw new Error(`invalid CSS selector: ${match}`);
    }
  }, selector);
  const properties = await elements.getProperties();
  await elements.dispose();
  const handles: ElementHandle<Element>[] = [];
  for (const handle of properties.values()) {
    const element = handle.asElement();
    if (element) handles.push(element as ElementHandle<Element>);
  }
  return handles;
}

/** All elements matching the configured selector, in DOM order. */
export async function matchElements(page: Page, config: Config): Promise<ElementHandle<Element>[]> {
  const [component] = config.components;
  return matchSelector(page, component.match);
}

/** Document scroll size, used to map element geometry onto a full-page snapshot. */
export async function pageDocumentSize(page: Page): Promise<{ width: number; height: number }> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return {
      width: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth,
        body?.scrollWidth ?? 0, body?.offsetWidth ?? 0),
      height: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight,
        body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
    };
  });
}

/** Measure one matched element against the confirmed rule. Pure observation. */
export async function measureElement(
  element: ElementHandle<Element>,
  rule: Rule,
): Promise<Measurement> {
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
    return { ...position, status: 'skipped', actual: null, reason };
  }
  const actual = Number(position.elementRect.height.toFixed(2));
  const delta = difference(actual, rule.expected);
  const status = Math.abs(delta) > rule.tolerance ? 'fail' : 'pass';
  return { ...position, status, actual };
}

/** Compatibility wrapper used by the M1 tests and the independent probe. */
export async function measureInputs(page: Page, config: Config):
Promise<(Measurement & { element: ElementHandle<Element> })[]> {
  const [component] = config.components;
  const [rule] = component.rules;
  const elements = await matchElements(page, config);
  const measurements: (Measurement & { element: ElementHandle<Element> })[] = [];
  for (const element of elements) {
    measurements.push({ ...(await measureElement(element, rule)), element });
  }
  return measurements;
}

export function difference(actual: number, expected: number): number {
  // Normalize binary rounding noise without truncating the configured expectation.
  return Number((actual - expected).toPrecision(15));
}
