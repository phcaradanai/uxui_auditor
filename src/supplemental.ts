import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';
import type { Rect } from './contracts.js';

/**
 * Supplemental evidence (Phase 4.1.5).
 *
 * The canonical evidence — `viewports/<id>/page.png`, the per-finding screenshots, the report and
 * its schema — is immutable. This module produces an *additive* sidecar:
 *
 *   supplemental.json                         one index for everything below
 *   supplemental/pages/<viewport>@2x.png      full-page capture at 2 raster px per CSS px
 *   supplemental/counterfactual/<cause>-before.png / -after.png
 *
 * The capture technique is the one measured by `scripts/pilot-hires-415.mjs`: CDP
 * `Page.captureScreenshot` with `clip.scale = 2` in the canonical DPR-1 page, so the inspected
 * page's state (DPR, resolution media queries, srcset, canvas backing stores, geometry, computed
 * styles) is unchanged. Every page artifact records a state signature and its equivalence to the
 * canonical capture; an artifact whose state cannot be established as equivalent is marked and must
 * not be used as interchangeable evidence.
 */

export const SUPPLEMENTAL_FILE = 'supplemental.json';
export const SUPPLEMENTAL_DIR = 'supplemental';
export const SUPPLEMENTAL_SCHEMA_VERSION = '1';
export const SUPPLEMENTAL_KIND = 'supplemental-evidence';
export const DEFAULT_DENSITY = 2;

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export interface RasterSize {
  width: number;
  height: number;
}

export interface PageStateSignature {
  devicePixelRatio: number;
  viewport: { width: number; height: number };
  document: { width: number; height: number };
  client: { width: number; height: number };
  scrollbar: number;
  scroll: { x: number; y: number };
  media: Record<string, boolean>;
  fonts: string;
  elementCount: number;
  textHash: string;
  geometryHash: string;
  images: string[];
  canvases: { width: number; height: number; cssWidth: number; cssHeight: number }[];
}

const STATE_KEYS: (keyof PageStateSignature)[] = [
  'devicePixelRatio', 'viewport', 'document', 'client', 'scrollbar', 'scroll', 'media', 'fonts',
  'elementCount', 'textHash', 'geometryHash', 'images', 'canvases',
];

/**
 * A deterministic signature of the inspected page, computed inside the page.
 *
 * Self-contained on purpose: it is serialised into the page. It covers the things a density
 * change can alter — devicePixelRatio, resolution media queries, the geometry of every element,
 * 23 computed properties per element, fonts, responsive image selection, canvas backing stores,
 * scrollbars, document size and a text hash — so equivalence is a measurement, not an assumption.
 */
export function probePageState(): PageStateSignature {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const win = globalThis as any;
  const doc = win.document as Document;
  const hash = (text: string): string => {
    let value = 2166136261;
    for (let index = 0; index < text.length; index++) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619) >>> 0;
    }
    return value.toString(16).padStart(8, '0');
  };
  const round = (value: number): number => Math.round(value * 100) / 100;
  const props = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
    'fontSize', 'lineHeight', 'fontWeight', 'color', 'backgroundColor', 'width', 'height'];
  const elements = Array.from(doc.querySelectorAll('body *')) as any[];
  const geometry = elements.map((element) => {
    const rect = element.getBoundingClientRect();
    const style = win.getComputedStyle(element);
    return [
      element.tagName, element.id,
      element.getAttribute('data-variant') ?? '', element.getAttribute('data-size') ?? '',
      round(rect.x), round(rect.y), round(rect.width), round(rect.height),
      ...props.map((property) => String(style[property])),
    ].join('|');
  });
  const root = doc.documentElement;
  const body = doc.body;
  return {
    devicePixelRatio: win.devicePixelRatio,
    viewport: { width: win.innerWidth, height: win.innerHeight },
    document: {
      width: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth, body?.scrollWidth ?? 0, body?.offsetWidth ?? 0),
      height: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
    },
    client: { width: root.clientWidth, height: root.clientHeight },
    scrollbar: win.innerWidth - root.clientWidth,
    scroll: { x: win.scrollX, y: win.scrollY },
    media: {
      'resolution: 2dppx': win.matchMedia('(min-resolution: 2dppx)').matches,
      'resolution: 1.5dppx': win.matchMedia('(min-resolution: 1.5dppx)').matches,
      'max-width: 900px': win.matchMedia('(max-width: 900px)').matches,
      'prefers-reduced-motion': win.matchMedia('(prefers-reduced-motion: reduce)').matches,
    },
    fonts: doc.fonts.status,
    elementCount: elements.length,
    textHash: hash(body?.textContent ?? ''),
    geometryHash: hash(geometry.join('\n')),
    images: Array.from(doc.images).map((image) => `${image.currentSrc}|${image.naturalWidth}x${image.naturalHeight}`),
    canvases: Array.from(doc.querySelectorAll('canvas')).map((canvas: any) => ({
      width: canvas.width, height: canvas.height,
      cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight,
    })),
  };
}

export async function pageStateSignature(page: Page): Promise<PageStateSignature> {
  return await page.evaluate(probePageState) as PageStateSignature;
}

export interface StateComparison {
  equivalent: boolean;
  checks: string[];
  diffs: { key: string; a: unknown; b: unknown }[];
}

/** Compare two state signatures key by key. Any difference makes the artifact non-equivalent. */
export function comparePageStates(a: PageStateSignature, b: PageStateSignature): StateComparison {
  const diffs: StateComparison['diffs'] = [];
  for (const key of STATE_KEYS) {
    if (JSON.stringify(a?.[key]) !== JSON.stringify(b?.[key])) {
      diffs.push({ key: String(key), a: a?.[key], b: b?.[key] });
    }
  }
  return { equivalent: diffs.length === 0, checks: STATE_KEYS.map(String), diffs };
}

/**
 * Read the raster size from PNG bytes (IHDR). No image library is needed to validate a capture's
 * dimensions, and this is what proves `raster = css × density`.
 */
export function rasterSizeOfPng(bytes: Buffer): RasterSize {
  const signature = bytes.subarray(0, 8).toString('latin1');
  if (signature !== '\u0089PNG\r\n\u001a\n') throw new Error('not a PNG image');
  if (bytes.subarray(12, 16).toString('latin1') !== 'IHDR') throw new Error('PNG has no IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export interface PngCapture {
  buffer: Buffer;
  raster: RasterSize;
  sha256: string;
  bytes: number;
}

/**
 * Capture a clip with CDP at `density` raster px per CSS px in the SAME page state.
 *
 * `clip` is in CSS document coordinates; `captureBeyondViewport` lets the capture reach content
 * outside the current viewport without scrolling the page. The page's devicePixelRatio and layout
 * are not touched.
 */
export async function captureCdpClip(
  page: Page, clipCss: Rect, density: number,
): Promise<PngCapture> {
  const client = await page.context().newCDPSession(page);
  try {
    const result = await client.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      fromSurface: true,
      clip: { x: clipCss.x, y: clipCss.y, width: clipCss.width, height: clipCss.height, scale: density },
    }) as { data: string };
    const buffer = Buffer.from(result.data, 'base64');
    const raster = rasterSizeOfPng(buffer);
    return { buffer, raster, sha256: sha256(buffer), bytes: buffer.length };
  } finally {
    await client.detach().catch(() => {});
  }
}

/**
 * Capture one clip at `density` and write it under the run directory.
 * Used for the counterfactual before/after pair, which shares one clip by construction.
 */
export async function captureClipArtifact(
  page: Page,
  input: {
    outDir: string;
    id: string;
    role: 'counterfactual-before' | 'counterfactual-after';
    path: string;
    clipCss: Rect;
    density: number;
  },
): Promise<SupplementalImageArtifact> {
  const capture = await captureCdpClip(page, input.clipCss, input.density);
  const filename = join(input.outDir, input.path);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, capture.buffer);
  return {
    id: input.id,
    role: input.role,
    path: input.path,
    sha256: capture.sha256,
    bytes: capture.bytes,
    raster: capture.raster,
  };
}

// ------------------------------------------------------------------ artifact model

export interface SupplementalClipInfo {
  mode: 'full-page' | 'element-clip';
  boundsCss: Rect;
  scroll: { x: number; y: number };
  originCss: { x: number; y: number };
  mapping: { scaleX: number; scaleY: number; rasterToCss: string };
}

export interface SupplementalCompatibility {
  equivalent: boolean;
  basis: 'same-page-state-probe';
  evidenceUse: 'interchangeable-geometry' | 'detail-only' | 'rejected';
  checks: string[];
  diffs: string[];
}

export interface SupplementalPageArtifact {
  id: string;
  role: 'page-snapshot-2x';
  path: string;
  sha256: string;
  bytes: number;
  runId: string;
  viewportId: string;
  css: { viewport: { width: number; height: number }; document: { width: number; height: number } };
  raster: RasterSize;
  density: number;
  capture: SupplementalClipInfo;
  environment: Record<string, unknown>;
  state: PageStateSignature;
  canonical: { path: string; sha256: string; raster: RasterSize };
  compatibility: SupplementalCompatibility;
}

export interface SupplementalImageArtifact {
  id: string;
  role: 'counterfactual-before' | 'counterfactual-after';
  path: string;
  sha256: string;
  bytes: number;
  raster: RasterSize;
}

export type CounterfactualOutcome =
  | 'confirmed' | 'numeric-only' | 'not-achieved' | 'inconclusive' | 'unavailable';

export const OUTCOME_SENTENCES: Record<CounterfactualOutcome, string> = {
  confirmed: 'The experiment moved the measured value to the confirmed expectation and both captures were recorded.',
  'numeric-only': 'The experiment moved the measured value to the confirmed expectation; no visual artifact was available for this cause.',
  'not-achieved': 'The experiment was applied, but the measured value did not reach the confirmed expectation.',
  inconclusive: 'The experiment could not be read consistently, so no outcome is claimed.',
  unavailable: 'No visual counterfactual could be run for this cause.',
};

/** Classify the outcome truthfully — never force a failed or unreadable experiment into success. */
export function classifyCounterfactualOutcome(input: {
  attempted: boolean;
  applied: boolean;
  confirmed: boolean;
  beforeStable: boolean;
  afterStable: boolean;
  hasImages: boolean;
  reason?: string | null;
}): { outcome: CounterfactualOutcome; reason: string | null } {
  if (!input.attempted) return { outcome: 'unavailable', reason: input.reason ?? 'not-attempted' };
  if (!input.applied) return { outcome: 'unavailable', reason: input.reason ?? 'not-applied' };
  if (!input.beforeStable || !input.afterStable) {
    return { outcome: 'inconclusive', reason: 'unstable-readings' };
  }
  if (!input.confirmed) {
    return { outcome: 'not-achieved', reason: input.reason ?? 'value-did-not-move-to-expectation' };
  }
  if (!input.hasImages) {
    return { outcome: 'numeric-only', reason: input.reason ?? 'no-visual-artifact' };
  }
  return { outcome: 'confirmed', reason: input.reason ?? null };
}

export interface SupplementalCounterfactualEntry {
  causeId: string;
  findingId: string;
  viewportId: string;
  selector: string;
  property: string;
  representative: true;
  affectedCount: number;
  verificationScope: 'representative-element-only';
  declaration: {
    file: string; line: number | null; column: number | null; selector: string;
    text: string; value: string; resolvedValue: string; layer: string | null; inline: boolean;
  } | null;
  experimental: { property: string; value: string; text: string } | null;
  before: { value: string | null; rectCss: Rect | null; stable: boolean };
  expected: { value: string; unit: string };
  after: { value: string | null; rectCss: Rect | null; stable: boolean };
  confirmed: boolean;
  outcome: CounterfactualOutcome;
  reason: string | null;
  aligned: boolean;
  alignment: {
    basis: 'identical-clip' | 'separate-clips';
    clipCss: Rect | null;
    density: number;
    viewport: { width: number; height: number };
    scroll: { x: number; y: number };
    document: { width: number; height: number };
  } | null;
  images: { before: SupplementalImageArtifact | null; after: SupplementalImageArtifact | null };
  environment: {
    method: 'cdp-page-capture-screenshot-clip';
    isolated: true;
    devicePixelRatio: number;
    density: number;
    settleMs: number;
    waitedMs: number;
  };
  knownDifferences: string[];
}

export interface SupplementalManifest {
  schemaVersion: '1';
  kind: 'supplemental-evidence';
  runId: string;
  createdAt: string;
  generator: {
    toolVersion: string;
    node: string;
    playwright: string;
    chromium: string;
  };
  capture: {
    method: 'cdp-page-capture-screenshot-clip';
    density: number;
    densityUnit: 'rasterPxPerCssPx';
    cssToRaster: string;
    canonicalDensity: number;
    canonicalReplaced: false;
    sidecarOnly: true;
    highResolution: boolean;
    counterfactualVisuals: boolean;
    analysisCounterfactual: boolean;
  };
  pages: SupplementalPageArtifact[];
  counterfactuals: SupplementalCounterfactualEntry[];
}

export async function writeSupplementalManifest(outDir: string, manifest: SupplementalManifest): Promise<string> {
  const target = join(outDir, SUPPLEMENTAL_FILE);
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return target;
}

export async function readSupplementalManifest(outDir: string): Promise<SupplementalManifest | null> {
  try {
    return JSON.parse(await readFile(join(outDir, SUPPLEMENTAL_FILE), 'utf8')) as SupplementalManifest;
  } catch {
    return null;
  }
}

/**
 * Capture the full page at `density` in the current page state and write it under `supplemental/`.
 * Returns the artifact plus the equivalence verdict measured from the state signatures.
 */
export async function captureSupplementalPage(
  page: Page,
  input: {
    outDir: string;
    runId: string;
    viewport: { id: string; width: number; height: number };
    documentSize: { width: number; height: number };
    canonical: { path: string; sha256: string; raster: RasterSize };
    environment: Record<string, unknown>;
    density: number;
    canonicalState: PageStateSignature;
  },
): Promise<{ artifact: SupplementalPageArtifact; problem: string | null }> {
  const bounds: Rect = { x: 0, y: 0, width: input.documentSize.width, height: input.documentSize.height };
  // The page state is measured immediately before and immediately after the capture: two probes
  // that differ mean the page changed while the artifact was being taken.
  const stateBefore = await pageStateSignature(page);
  const capture = await captureCdpClip(page, bounds, input.density);
  const stateAfter = await pageStateSignature(page);
  const relative = `${SUPPLEMENTAL_DIR}/pages/${input.viewport.id}@${input.density}x.png`;
  const filename = join(input.outDir, relative);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, capture.buffer);

  const problems: string[] = [];
  if (capture.raster.width !== Math.round(input.documentSize.width * input.density)) {
    problems.push(`raster width ${capture.raster.width} != css ${input.documentSize.width} × ${input.density}`);
  }
  if (capture.raster.height !== Math.round(input.documentSize.height * input.density)) {
    problems.push(`raster height ${capture.raster.height} != css ${input.documentSize.height} × ${input.density}`);
  }
  const beforeVsCanonical = comparePageStates(input.canonicalState, stateBefore);
  const afterVsCanonical = comparePageStates(input.canonicalState, stateAfter);
  const beforeVsAfter = comparePageStates(stateBefore, stateAfter);
  const diffs = [...new Set([
    ...beforeVsCanonical.diffs.map((diff) => diff.key),
    ...afterVsCanonical.diffs.map((diff) => diff.key),
    ...beforeVsAfter.diffs.map((diff) => diff.key),
  ])];
  const equivalent = diffs.length === 0 && problems.length === 0;
  const artifact: SupplementalPageArtifact = {
    id: `sup_page_${input.viewport.id}`,
    role: 'page-snapshot-2x',
    path: relative,
    sha256: capture.sha256,
    bytes: capture.bytes,
    runId: input.runId,
    viewportId: input.viewport.id,
    css: {
      viewport: { width: input.viewport.width, height: input.viewport.height },
      document: { width: input.documentSize.width, height: input.documentSize.height },
    },
    raster: capture.raster,
    density: input.density,
    capture: {
      mode: 'full-page',
      boundsCss: bounds,
      scroll: stateAfter.scroll,
      originCss: { x: 0, y: 0 },
      mapping: {
        scaleX: input.density,
        scaleY: input.density,
        rasterToCss: `css = raster / ${input.density}`,
      },
    },
    environment: input.environment,
    state: stateAfter,
    canonical: input.canonical,
    compatibility: {
      equivalent,
      basis: 'same-page-state-probe',
      evidenceUse: equivalent ? 'interchangeable-geometry' : 'detail-only',
      checks: beforeVsCanonical.checks,
      diffs,
    },
  };
  return { artifact, problem: problems.length ? problems.join('; ') : null };
}
