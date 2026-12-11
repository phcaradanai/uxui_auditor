import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ElementHandle, Page } from 'playwright';
import type { Rect, Screenshot } from './contracts.js';
import type { Measurement } from './browser.js';

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export const highlightColor = '#bd1742';

export interface PageSnapshot {
  /** Path relative to the run directory. */
  path: string;
  sha256: string;
  bytes: number;
  documentSize: { width: number; height: number };
}

/**
 * Full-page snapshot of the audited page at the audit viewport.
 *
 * This is real browser rendering, not a mock: the Studio displays exactly the pixels the
 * engine inspected. It is captured once, before measurement, so overlays can be mapped
 * with the same document geometry the engine reports.
 */
export async function capturePage(
  page: Page,
  outDir: string,
  documentSize: { width: number; height: number },
  relativePath = 'target/page.png',
): Promise<PageSnapshot> {
  const png = await page.screenshot({
    type: 'png',
    fullPage: true,
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
    timeout: 20_000,
  });
  const path = relativePath;
  const filename = join(outDir, path);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, png);
  return { path, sha256: sha256(png), bytes: png.length, documentSize };
}

export async function capture(
  page: Page, element: ElementHandle<Element>, position: Measurement,
  outDir: string, id: string, directory = 'screenshots',
): Promise<Screenshot> {
  const rect = position.documentRect;
  const { width, height } = position.documentSize;
  const x = Math.max(0, Math.floor(rect.x - 24));
  const y = Math.max(0, Math.floor(rect.y - 24));
  const right = Math.min(width, Math.ceil(rect.x + rect.width + 24));
  const bottom = Math.min(height, Math.ceil(rect.y + rect.height + 24));
  const clip = { x, y, width: right - x, height: bottom - y };
  if (rect.x + rect.width <= 0 || rect.y + rect.height <= 0 || rect.x >= width || rect.y >= height) {
    throw new Error('Unable to capture finding outside the document bounds');
  }
  const highlightRect: Rect = { ...rect, x: rect.x - x, y: rect.y - y };

  const overlay = await page.evaluateHandle(({ rect, color }) => {
    const frame = document.createElement('div');
    frame.setAttribute('aria-hidden', 'true');
    const style = frame.style;
    style.setProperty('all', 'initial', 'important');
    for (const [property, value] of Object.entries({
      position: 'absolute', 'pointer-events': 'none', 'z-index': '2147483647',
      'box-sizing': 'border-box', left: '0px', top: '0px',
      width: rect.width + 'px', height: rect.height + 'px',
      border: '2px solid ' + color, margin: '0', padding: '0',
    })) style.setProperty(property, value, 'important');
    document.documentElement.append(frame);
    const base = frame.getBoundingClientRect();
    style.setProperty('left', (rect.x - scrollX - base.x) + 'px', 'important');
    style.setProperty('top', (rect.y - scrollY - base.y) + 'px', 'important');
    return frame;
  }, { rect, color: highlightColor });

  let png: Buffer;
  try {
    const after = await element.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (after[key] !== position.elementRect[key]) throw new Error(`Evidence changed element geometry: ${key}`);
    }
    png = await page.screenshot({ type: 'png', fullPage: true, clip, scale: 'css',
      animations: 'disabled', caret: 'hide', timeout: 20_000 });
  } finally {
    await overlay.evaluate(node => node.remove());
    await overlay.dispose();
  }

  const path = `${directory}/${id}.png`;
  const filename = join(outDir, path);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, png);
  return { path, highlightRect, sha256: sha256(png) };
}
