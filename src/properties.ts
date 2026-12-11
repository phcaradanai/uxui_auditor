/**
 * Property registry.
 *
 * Every measurable property is defined once here: what it means, where the value comes
 * from (rendered geometry vs computed CSS), its unit, how it is compared, and what it
 * cannot tell you. Adding a *rule* for a supported property is configuration; adding a
 * *property* is the only thing that requires code.
 */

export type PropertyUnit = 'px' | 'number' | 'color';
export type PropertyCategory = 'geometry' | 'box' | 'border' | 'radius' | 'typography' | 'color';
export type PropertySource = 'rendered' | 'computed';

export type PropertyId =
  | 'width' | 'height'
  | 'padding-top' | 'padding-right' | 'padding-bottom' | 'padding-left'
  | 'margin-top' | 'margin-right' | 'margin-bottom' | 'margin-left'
  | 'border-top-width' | 'border-right-width' | 'border-bottom-width' | 'border-left-width'
  | 'border-top-left-radius' | 'border-top-right-radius'
  | 'border-bottom-right-radius' | 'border-bottom-left-radius'
  | 'font-size' | 'line-height' | 'font-weight'
  | 'color' | 'background-color';

export interface StyleSnapshot {
  rect: { x: number; y: number; width: number; height: number };
  documentRect: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  /** Non-null when the element is not rendered; then no property can be measured. */
  hidden: 'display-none' | 'visibility-hidden' | 'zero-size' | null;
  computed: Record<string, string>;
}

export type PropertyRead =
  | { ok: true; value: number | string; unit: PropertyUnit; display: string }
  | { ok: false; code: string; reason: string };

export interface PropertyDefinition {
  id: PropertyId;
  label: string;
  category: PropertyCategory;
  source: PropertySource;
  unit: PropertyUnit;
  /** What the value actually is. */
  description: string;
  /** What it cannot tell you — surfaced in the Studio, never hidden. */
  limitations: string;
  read(snapshot: StyleSnapshot): PropertyRead;
}

export const COLOR_PROPERTIES: PropertyId[] = ['color', 'background-color'];

const px = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? Number(value.toFixed(2)) : null;
};

const pxRead = (css: string, label: string): PropertyRead => {
  const value = px(css);
  if (value === null) return { ok: false, code: 'not-measurable', reason: `${label} is not a pixel value (${css})` };
  return { ok: true, value, unit: 'px', display: `${value.toFixed(2)} px` };
};

/** Normalise any computed colour to `#rrggbb`, or report why it cannot be compared. */
export function parseColor(raw: string | undefined): { hex: string } | { transparent: true } | null {
  if (!raw) return null;
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(raw.trim());
  if (!match) return raw.startsWith('#') ? { hex: raw.toLowerCase() } : null;
  const [r, g, b] = [match[1], match[2], match[3]].map(value => Math.round(Number(value)));
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  if (alpha === 0) return { transparent: true };
  const hex = `#${[r, g, b].map(value => value.toString(16).padStart(2, '0')).join('')}`;
  return { hex };
}

const colorRead = (css: string, label: string): PropertyRead => {
  const parsed = parseColor(css);
  if (!parsed) return { ok: false, code: 'not-measurable', reason: `${label} is not a resolvable colour (${css})` };
  if ('transparent' in parsed) {
    return { ok: false, code: 'transparent', reason: `${label} is fully transparent; there is nothing to compare` };
  }
  return { ok: true, value: parsed.hex, unit: 'color', display: parsed.hex };
};

const define = (
  id: PropertyId,
  label: string,
  category: PropertyCategory,
  source: PropertySource,
  description: string,
  limitations: string,
  read: PropertyDefinition['read'],
  unit: PropertyUnit = 'px',
): PropertyDefinition => ({ id, label, category, source, unit, description, limitations, read });

export const PROPERTIES: Record<PropertyId, PropertyDefinition> = {
  width: define('width', 'Width', 'geometry', 'rendered',
    'Rendered border-box width from getBoundingClientRect().',
    'Depends on content and available space. A width rule is only meaningful for fixed-size controls.',
    snapshot => ({ ok: true, value: Number(snapshot.rect.width.toFixed(2)), unit: 'px', display: `${snapshot.rect.width.toFixed(2)} px` })),

  height: define('height', 'Height', 'geometry', 'rendered',
    'Rendered border-box height from getBoundingClientRect().',
    'Includes padding and border. Content that wraps can change it.',
    snapshot => ({ ok: true, value: Number(snapshot.rect.height.toFixed(2)), unit: 'px', display: `${snapshot.rect.height.toFixed(2)} px` })),

  'padding-top': define('padding-top', 'Padding top', 'box', 'computed',
    'Computed padding-top, in CSS pixels.', 'Percentage padding resolves against width, so the computed value is already resolved.',
    snapshot => pxRead(snapshot.computed.paddingTop, 'padding-top')),
  'padding-right': define('padding-right', 'Padding right', 'box', 'computed',
    'Computed padding-right, in CSS pixels.', 'Percentage padding resolves against width.',
    snapshot => pxRead(snapshot.computed.paddingRight, 'padding-right')),
  'padding-bottom': define('padding-bottom', 'Padding bottom', 'box', 'computed',
    'Computed padding-bottom, in CSS pixels.', 'Percentage padding resolves against width.',
    snapshot => pxRead(snapshot.computed.paddingBottom, 'padding-bottom')),
  'padding-left': define('padding-left', 'Padding left', 'box', 'computed',
    'Computed padding-left, in CSS pixels.', 'Percentage padding resolves against width.',
    snapshot => pxRead(snapshot.computed.paddingLeft, 'padding-left')),

  'margin-top': define('margin-top', 'Margin top', 'box', 'computed',
    'Computed margin-top, in CSS pixels.', 'Margins can collapse between siblings; the computed value is what was declared for the element.',
    snapshot => pxRead(snapshot.computed.marginTop, 'margin-top')),
  'margin-right': define('margin-right', 'Margin right', 'box', 'computed',
    'Computed margin-right, in CSS pixels.', 'Auto margins compute to the used value, which depends on layout.',
    snapshot => pxRead(snapshot.computed.marginRight, 'margin-right')),
  'margin-bottom': define('margin-bottom', 'Margin bottom', 'box', 'computed',
    'Computed margin-bottom, in CSS pixels.', 'Margins can collapse between siblings.',
    snapshot => pxRead(snapshot.computed.marginBottom, 'margin-bottom')),
  'margin-left': define('margin-left', 'Margin left', 'box', 'computed',
    'Computed margin-left, in CSS pixels.', 'Auto margins compute to the used value, which depends on layout.',
    snapshot => pxRead(snapshot.computed.marginLeft, 'margin-left')),

  'border-top-width': define('border-top-width', 'Border top', 'border', 'computed',
    'Computed border-top-width, in CSS pixels.', 'A zero-width border is still a comparable value.',
    snapshot => pxRead(snapshot.computed.borderTopWidth, 'border-top-width')),
  'border-right-width': define('border-right-width', 'Border right', 'border', 'computed',
    'Computed border-right-width, in CSS pixels.', 'A zero-width border is still a comparable value.',
    snapshot => pxRead(snapshot.computed.borderRightWidth, 'border-right-width')),
  'border-bottom-width': define('border-bottom-width', 'Border bottom', 'border', 'computed',
    'Computed border-bottom-width, in CSS pixels.', 'A zero-width border is still a comparable value.',
    snapshot => pxRead(snapshot.computed.borderBottomWidth, 'border-bottom-width')),
  'border-left-width': define('border-left-width', 'Border left', 'border', 'computed',
    'Computed border-left-width, in CSS pixels.', 'A zero-width border is still a comparable value.',
    snapshot => pxRead(snapshot.computed.borderLeftWidth, 'border-left-width')),

  'border-top-left-radius': define('border-top-left-radius', 'Radius top-left', 'radius', 'computed',
    'Computed border-top-left-radius, in CSS pixels.', 'Elliptical radii are reported by their horizontal component only.',
    snapshot => pxRead(snapshot.computed.borderTopLeftRadius, 'border-top-left-radius')),
  'border-top-right-radius': define('border-top-right-radius', 'Radius top-right', 'radius', 'computed',
    'Computed border-top-right-radius, in CSS pixels.', 'Elliptical radii are reported by their horizontal component only.',
    snapshot => pxRead(snapshot.computed.borderTopRightRadius, 'border-top-right-radius')),
  'border-bottom-right-radius': define('border-bottom-right-radius', 'Radius bottom-right', 'radius', 'computed',
    'Computed border-bottom-right-radius, in CSS pixels.', 'Elliptical radii are reported by their horizontal component only.',
    snapshot => pxRead(snapshot.computed.borderBottomRightRadius, 'border-bottom-right-radius')),
  'border-bottom-left-radius': define('border-bottom-left-radius', 'Radius bottom-left', 'radius', 'computed',
    'Computed border-bottom-left-radius, in CSS pixels.', 'Elliptical radii are reported by their horizontal component only.',
    snapshot => pxRead(snapshot.computed.borderBottomLeftRadius, 'border-bottom-left-radius')),

  'font-size': define('font-size', 'Font size', 'typography', 'computed',
    'Computed font-size, in CSS pixels.', 'Relative units are already resolved to pixels.',
    snapshot => pxRead(snapshot.computed.fontSize, 'font-size')),

  'line-height': define('line-height', 'Line height', 'typography', 'computed',
    'Computed line-height, in CSS pixels.', 'Reports `normal` as unsupported rather than guessing a value.',
    snapshot => {
      if (snapshot.computed.lineHeight === 'normal') {
        return { ok: false, code: 'line-height-normal', reason: 'line-height is `normal`; the used value depends on font metrics' };
      }
      return pxRead(snapshot.computed.lineHeight, 'line-height');
    }),

  'font-weight': define('font-weight', 'Font weight', 'typography', 'computed',
    'Computed font-weight as a number.', 'Keyword weights are resolved by the browser before this is read.',
    snapshot => {
      const raw = Number.parseInt(snapshot.computed.fontWeight ?? '', 10);
      if (!Number.isFinite(raw)) return { ok: false, code: 'not-measurable', reason: `font-weight is not numeric (${snapshot.computed.fontWeight})` };
      return { ok: true, value: raw, unit: 'number', display: String(raw) };
    }, 'number'),

  color: define('color', 'Foreground', 'color', 'computed',
    'Computed text colour, normalised to #rrggbb.', 'Semi-transparent colours are compared by their opaque RGB channels; fully transparent values are unsupported.',
    snapshot => colorRead(snapshot.computed.color, 'color'), 'color'),

  'background-color': define('background-color', 'Background', 'color', 'computed',
    'Computed background colour, normalised to #rrggbb.', 'Transparent backgrounds are reported as unsupported rather than resolved through ancestors.',
    snapshot => colorRead(snapshot.computed.backgroundColor, 'background-color'), 'color'),
};

export const PROPERTY_IDS = Object.keys(PROPERTIES) as PropertyId[];

export function isPropertyId(value: unknown): value is PropertyId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROPERTIES, value);
}

/** Read one property from a snapshot, never throwing. */
export function readProperty(snapshot: StyleSnapshot, id: PropertyId): PropertyRead {
  try {
    return PROPERTIES[id].read(snapshot);
  } catch (error) {
    return { ok: false, code: 'read-failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

export interface Comparison {
  delta: number;
  withinTolerance: boolean;
}

/** Compare two values of the same property. Colours compare by their largest channel delta. */
export function compareValues(
  identifier: PropertyId,
  actual: number | string,
  expected: number | string,
  tolerance: number,
): Comparison {
  if (PROPERTIES[identifier].unit === 'color') {
    const a = String(actual).replace('#', '');
    const b = String(expected).replace('#', '');
    const channels = (hex: string) => [0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
    const [ar, ag, ab] = channels(a);
    const [br, bg, bb] = channels(b);
    const delta = Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
    return { delta, withinTolerance: delta <= tolerance };
  }
  const delta = Number((Number(actual) - Number(expected)).toPrecision(15));
  return { delta, withinTolerance: Math.abs(delta) <= tolerance };
}

/**
 * Snapshot everything the registry needs, in one browser round-trip.
 *
 * This function is serialised into the page, so it must stay self-contained: no imports,
 * no closures, no TypeScript helpers.
 */
export function snapshotInPage(node: unknown): StyleSnapshot {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const win = globalThis as any;
  const element = node as any;
  const rect = element.getBoundingClientRect();
  const style = win.getComputedStyle(element);
  const names = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
    'fontSize', 'lineHeight', 'fontWeight', 'color', 'backgroundColor'];
  const computed: Record<string, string> = {};
  for (const name of names) computed[name] = style[name];

  let hidden: StyleSnapshot['hidden'] = null;
  for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
    if (win.getComputedStyle(ancestor).display === 'none') { hidden = 'display-none'; break; }
  }
  if (!hidden && (style.visibility === 'hidden' || style.visibility === 'collapse')) hidden = 'visibility-hidden';
  if (!hidden && (rect.width === 0 || rect.height === 0)) hidden = 'zero-size';

  return {
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    documentRect: { x: rect.x + win.scrollX, y: rect.y + win.scrollY, width: rect.width, height: rect.height },
    viewport: { width: win.innerWidth, height: win.innerHeight },
    hidden,
    computed,
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */
}
