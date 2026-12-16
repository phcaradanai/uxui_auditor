/**
 * Inspection presentation contract (Phase 4.1.4).
 *
 * This module is the single place that decides *how a recorded check is explained*. It is pure:
 * it takes recorded evidence and returns a description plus one illustration, so every renderer
 * can be exercised without a browser and nothing can be invented on the way to the screen.
 *
 * Layer boundaries it enforces:
 *
 *   recorded evidence   the engine's check/finding/cause records (never computed here)
 *   finding identity    the recorded id; a check has one, a passing check has none
 *   inspection subject  (viewport, selector, property) — what is being explained
 *   property family     radius | geometry | box | color | border | typography, from the engine's
 *                       own property-group registry (src/properties.ts)
 *   presentation beat   observe → acquire → measure → compare → diagnose → verify → continue
 *   disclosure          which values a beat may reveal; enforced by what each beat carries
 *
 * A beat never carries a value that a later beat is supposed to reveal: beats hold titles and
 * prose only, and the numbers live in the illustration, which knows the beat it is drawn for.
 */

export const BEAT_KINDS = ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'verify', 'continue'];

export const BEAT_DURATIONS = {
  observe: 1500,
  acquire: 900,
  measure: 2000,
  compare: 2400,
  diagnose: 2800,
  verify: 2800,
  continue: 1400,
};

/**
 * Property groups, mirrored from `src/properties.ts`.
 *
 * A test cross-checks this map against the engine registry, so the presentation layer cannot
 * drift into its own private taxonomy.
 */
export const PROPERTY_GROUPS = {
  'padding-top': 'box',
  'padding-right': 'box',
  'padding-bottom': 'box',
  'padding-left': 'box',
  'margin-top': 'box',
  'margin-right': 'box',
  'margin-bottom': 'box',
  'margin-left': 'box',
  'border-top-width': 'border',
  'border-right-width': 'border',
  'border-bottom-width': 'border',
  'border-left-width': 'border',
  'border-top-left-radius': 'radius',
  'border-top-right-radius': 'radius',
  'border-bottom-right-radius': 'radius',
  'border-bottom-left-radius': 'radius',
  'font-size': 'typography',
  'font-weight': 'typography',
  'line-height': 'typography',
  'color': 'color',
  'background-color': 'color',
  width: 'geometry',
  height: 'geometry',
};

export function groupOf(property) {
  return PROPERTY_GROUPS[String(property)] ?? null;
}

/** Which corner a radius property describes, so the schematic draws the right one. */
export function cornerOf(property) {
  const match = /^border-(top|bottom)-(left|right)-radius$/.exec(String(property));
  return match ? { vertical: match[1], horizontal: match[2] } : null;
}

export function sideOf(property) {
  const match = /^(padding|margin|border)-(top|right|bottom|left)/.exec(String(property));
  return match ? { family: match[1], side: match[2] } : null;
}

// ------------------------------------------------------------------ numbers

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

export function numberOf(value) {
  if (finite(value)) return value;
  if (value && typeof value === 'object' && finite(value.value)) return value.value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const trim = (value) => {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
};

export function formatValue(value, unit) {
  if (value === null || value === undefined) return '—';
  if (unit === 'color') return String(value);
  if (unit === 'px') return `${trim(Number(value))} px`;
  return unit ? `${value} ${unit}` : String(value);
}

export function formatDelta(delta, unit) {
  if (!finite(delta)) return null;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  return `${sign}${trim(Math.abs(delta))}${unit === 'px' ? ' px' : unit === 'color' ? ' (channels)' : ''}`;
}

// ------------------------------------------------------------------ illustration helpers

const INK = { measured: 'var(--fail)', expected: 'var(--pass)', neutral: 'var(--signal)' };

function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

/** A square frame with a fixed inset, so a stroke is never clipped. */
export function frame(box = 120, inset = 10) {
  return { box, inset, corner: box - inset, room: box - inset * 2 };
}

function svgDocument(viewBox, body, aria) {
  return {
    viewBox: `0 0 ${viewBox.width} ${viewBox.height}`,
    body,
    aria,
  };
}

// ------------------------------------------------------------------ families

/**
 * Every family declares the same contract:
 *
 *   group            the engine property group it owns
 *   properties       the properties it can explain
 *   required         recorded fields without which it must not draw anything
 *   canIllustrate    whether the recorded evidence supports an illustration
 *   illustrate       (context) → illustration | null   (null means: use the textual readout)
 *   fallbackNote     why there is no illustration, when there is none
 *   aria             the accessible description of the illustration
 *   disclosedAt      the first beat at which the expected value may be shown
 */

const radiusFamily = {
  id: 'radius',
  group: 'radius',
  label: 'Corner radius',
  properties: (property) => /^border-(top|bottom)-(left|right)-radius$/.test(property),
  required: ['actual.value', 'expected.value', 'elementRect'],
  disclosedAt: 'compare',
  canIllustrate: (ctx) => finite(ctx.measured) && finite(ctx.expected) && Boolean(ctx.element?.rect),
  fallbackNote: 'The recorded radius has no numeric pair, so only the readout is shown.',
  illustrate(ctx) {
    const corner = cornerOf(ctx.property);
    // The scale is fitted to the values that are actually drawn: at measure the expectation is not
    // on screen, and letting it choose the scale would leak how large it is.
    const scale = fitScale(ctx.compare ? [ctx.measured, ctx.expected] : [ctx.measured], 120 - 20);
    const measured = arcGeometry(ctx.measured, scale);
    const expected = ctx.compare ? arcGeometry(ctx.expected, scale) : null;
    const { box, inset, corner: edge } = frame();
    const axes = `<line class="lens__axis" x1="${inset}" y1="${edge}" x2="${box}" y2="${edge}"/>
      <line class="lens__axis" x1="${edge}" y1="${inset}" x2="${edge}" y2="${box}"/>`;
    const body = `${axes}
      ${expected ? `<path class="lens__arc lens__arc--expected" d="${expected.path}"/>` : ''}
      <path class="lens__arc lens__arc--measured" d="${measured.path}"/>`;
    return {
      svg: svgDocument({ width: box, height: box }, body, ctx.compare
        ? `Schematic of the ${corner?.vertical ?? 'top'}-${corner?.horizontal ?? 'left'} corner: measured and expected radii drawn at one shared scale. Not a screenshot.`
        : `Schematic of the ${corner?.vertical ?? 'top'}-${corner?.horizontal ?? 'left'} corner at the measured radius. Not a screenshot.`),
      caption: ctx.compare
        ? 'Illustration of the corner geometry derived from the recorded CSS radius — not a screenshot of a corrected page.'
        : 'Illustration: the recorded corner drawn to scale — not a screenshot.',
      derived: true,
    };
  },
};

const geometryFamily = {
  id: 'geometry',
  group: 'geometry',
  label: 'Dimension',
  properties: (property) => property === 'width' || property === 'height',
  required: ['actual.value', 'expected.value', 'elementRect'],
  disclosedAt: 'compare',
  canIllustrate: (ctx) => finite(ctx.measured) && finite(ctx.expected),
  fallbackNote: 'The recorded dimension has no numeric pair, so only the readout is shown.',
  illustrate(ctx) {
    const horizontal = ctx.property === 'width';
    const { box, inset, room } = frame();
    // Fit the values that are actually drawn: at measure the rule is withheld, and letting it set
    // the scale would put its size on screen as the length of the measured bar.
    const scale = fitScale(ctx.compare ? [ctx.measured, ctx.expected] : [ctx.measured], room);
    const bar = (value, cls, offset) => {
      const length = Math.max(2, Math.min(room, Math.abs(value) * scale));
      const start = inset;
      const lines = horizontal
        ? `<line class="${cls}-line" x1="${start}" y1="${offset}" x2="${start + length}" y2="${offset}"/>
           <line class="${cls}-line" x1="${start}" y1="${offset - 5}" x2="${start}" y2="${offset + 5}"/>
           <line class="${cls}-line" x1="${start + length}" y1="${offset - 5}" x2="${start + length}" y2="${offset + 5}"/>`
        : `<line class="${cls}-line" x1="${offset}" y1="${start}" x2="${offset}" y2="${start + length}"/>
           <line class="${cls}-line" x1="${offset - 5}" y1="${start}" x2="${offset + 5}" y2="${start}"/>
           <line class="${cls}-line" x1="${offset - 5}" y1="${start + length}" x2="${offset + 5}" y2="${start + length}"/>`;
      return `<g class="${cls}">${lines}</g>`;
    };
    const measuredAt = horizontal ? 84 : 26;
    const expectedAt = horizontal ? 52 : 76;
    const body = `${ctx.compare
      ? bar(ctx.expected, 'lens__bar--expected', expectedAt)
      : ''}
      ${bar(ctx.measured, 'lens__bar--measured', measuredAt)}`;
    return {
      svg: svgDocument({ width: box, height: box }, body, ctx.compare
        ? `Schematic of the ${ctx.property} dimension: measured and expected lengths at one shared scale. Not a screenshot.`
        : `Schematic of the measured ${ctx.property}. Not a screenshot.`),
      caption: `${ctx.compare ? 'Measured and expected' : 'Measured'} ${ctx.property} drawn at one shared scale from the recorded ${ctx.source === 'rendered' ? 'rendered geometry' : 'computed value'} — not a screenshot.`,
      derived: true,
    };
  },
};

const boxFamily = {
  id: 'box',
  group: 'box',
  label: 'Spacing',
  properties: (property) => /^(padding|margin)-(top|right|bottom|left)$/.test(property),
  required: ['actual.value', 'elementRect'],
  disclosedAt: 'compare',
  canIllustrate: (ctx) => finite(ctx.measured) && Boolean(ctx.element?.rect),
  fallbackNote: 'No recorded element box, so the spacing cannot be drawn.',
  illustrate(ctx) {
    const side = sideOf(ctx.property);
    const { box, inset, room } = frame();
    // Everything is derived from the recorded element box and the recorded spacing value; the
    // padding box itself is not recorded, so the inset is labelled as derived.
    const rect = ctx.element.rect;
    const along = side?.side === 'left' || side?.side === 'right' ? rect.width : rect.height;
    const ratio = along > 0 ? Math.min(0.45, Math.max(0.08, ctx.measured / along)) : 0.16;
    const thickness = Math.max(4, Math.round(room * ratio));
    const outer = { x: inset, y: inset, w: room, h: room };
    const band = (() => {
      switch (side?.side) {
        case 'left': return `<rect class="lens__band--measured" x="${outer.x}" y="${outer.y}" width="${thickness}" height="${outer.h}"/>`;
        case 'right': return `<rect class="lens__band--measured" x="${outer.x + outer.w - thickness}" y="${outer.y}" width="${thickness}" height="${outer.h}"/>`;
        case 'top': return `<rect class="lens__band--measured" x="${outer.x}" y="${outer.y}" width="${outer.w}" height="${thickness}"/>`;
        default: return `<rect class="lens__band--measured" x="${outer.x}" y="${outer.y + outer.h - thickness}" width="${outer.w}" height="${thickness}"/>`;
      }
    })();
    const expectedBand = ctx.compare ? (() => {
      const expectedThickness = Math.max(2, Math.min(room, Math.round(thickness * (ctx.expected / (ctx.measured || 1)))));
      switch (side?.side) {
        case 'left': return `<rect class="lens__band--expected" x="${outer.x + thickness + 2}" y="${outer.y}" width="${expectedThickness}" height="${outer.h}"/>`;
        case 'right': return `<rect class="lens__band--expected" x="${outer.x + outer.w - thickness - 2 - expectedThickness}" y="${outer.y}" width="${expectedThickness}" height="${outer.h}"/>`;
        case 'top': return `<rect class="lens__band--expected" x="${outer.x}" y="${outer.y + thickness + 2}" width="${outer.w}" height="${expectedThickness}"/>`;
        default: return `<rect class="lens__band--expected" x="${outer.x}" y="${outer.y + outer.h - thickness - 2 - expectedThickness}" width="${outer.w}" height="${expectedThickness}"/>`;
      }
    })() : '';
    const body = `<rect class="lens__box" x="${outer.x}" y="${outer.y}" width="${outer.w}" height="${outer.h}"/>
      ${band}${expectedBand}`;
    return {
      svg: svgDocument({ width: box, height: box }, body, ctx.compare
        ? `Schematic of the ${ctx.property} band on the recorded element box, measured and expected. Not a screenshot.`
        : `Schematic of the recorded ${ctx.property} band on the element box. Not a screenshot.`),
      caption: `Schematic: the ${side?.side ?? ''} ${side?.family ?? 'spacing'} band is derived from the recorded value and the recorded border-box; the padding box itself is not captured.`,
      derived: true,
    };
  },
};

const colorFamily = {
  id: 'color',
  group: 'color',
  label: 'Colour',
  properties: (property) => property === 'color' || property === 'background-color',
  required: ['actual.value', 'expected.value'],
  disclosedAt: 'compare',
  canIllustrate: (ctx) => typeof ctx.measured === 'string' && ctx.measured.length > 0,
  fallbackNote: 'The recorded colour is missing, so only the readout is shown.',
  illustrate(ctx) {
    const measured = safeColor(ctx.measured);
    const expected = safeColor(ctx.expected);
    const swatch = (fill, cls, x) => `<rect class="${cls}" x="${x}" y="30" width="44" height="44" rx="6" fill="${esc(fill)}"/>`;
    const body = `${swatch(measured, 'lens__swatch--measured', 16)}
      ${ctx.compare && expected ? `${swatch(expected, 'lens__swatch--expected', 60)}` : ''}`;
    return {
      svg: svgDocument({ width: 120, height: 104 }, body, ctx.compare
        ? 'Swatches of the measured and expected colours. Colour samples, not a rendered page.'
        : 'Swatch of the measured colour.'),
      caption: ctx.compare
        ? 'Colour swatches from the recorded values — compared by channel distance, with no contrast or perception claim.'
        : 'Colour swatch from the recorded value — no contrast or perception claim.',
      derived: false,
    };
  },
};

const textFamily = {
  id: 'text',
  group: null,
  label: 'Measurement',
  properties: () => true,
  required: ['actual.value'],
  disclosedAt: 'compare',
  canIllustrate: () => false,
  fallbackNote: 'This property has no recorded geometry to illustrate; the measurement is stated as text.',
  illustrate: () => null,
};

export const FAMILIES = [radiusFamily, geometryFamily, boxFamily, colorFamily, textFamily];

export function familyFor(property) {
  const group = groupOf(property);
  return FAMILIES.find((family) => (family.group === null ? !group : family.group === group))
    ?? FAMILIES[FAMILIES.length - 1];
}

// ------------------------------------------------------------------ geometry helpers

function fitScale(values, room) {
  const largest = Math.max(...values.map(Math.abs).filter(finite), 0);
  if (!(largest > 0)) return 1;
  return Math.min(10, room / largest);
}

function arcGeometry(radius, scale) {
  const { box, inset, corner, room } = frame();
  const r = Math.max(1, Math.min(room, Math.abs(radius) * scale));
  return { radius: r, path: `M ${corner} ${corner - r} A ${r} ${r} 0 0 0 ${corner - r} ${corner}` };
}

function safeColor(value) {
  const text = String(value ?? '');
  if (/^#[0-9a-f]{3,8}$/i.test(text)) return text;
  if (/^(rgb|hsl)a?\([^)]*\)$/i.test(text)) return text;
  if (text === 'transparent') return 'rgba(0,0,0,0)';
  return '#000000';
}

// ------------------------------------------------------------------ the check descriptor

/**
 * Describe one recorded check.
 *
 * The descriptor is the only thing the renderer reads, so a beat cannot accidentally show
 * something the check did not record. `reason` is set whenever the expected or the illustration
 * is unavailable, so the UI can say why instead of going blank.
 */
export function describeCheck({ check, finding = null, cause = null, element = null } = {}) {
  const property = check?.property ?? finding?.property ?? null;
  const status = check?.status ?? finding?.status ?? 'unknown';
  const unit = check?.unit ?? finding?.unit ?? '';
  const rawMeasured = check?.actual?.value ?? finding?.actual?.value ?? check?.actual ?? finding?.actual;
  const expectedValue = check?.expected?.value ?? finding?.expected?.value ?? check?.expected ?? finding?.expected;
  // Colours are recorded as colour strings; everything else is a number. Parsing a colour with
  // Number() would silently turn it into null and hide the whole illustration.
  const isColor = unit === 'color';
  const measured = isColor ? (rawMeasured ?? null) : numberOf(rawMeasured);
  const expected = isColor ? (expectedValue ?? null) : numberOf(expectedValue);
  // The recorded element box may live on the check, on the finding, or on the element the client
  // resolved from `element.matched`. It is the same recorded box in all three places.
  const elementRect = check?.elementRect ?? finding?.elementRect ?? element?.rect ?? null;
    const delta = isColor
    ? (finding?.delta ?? null)
    : (finite(measured) && finite(expected) ? Number((measured - expected).toFixed(2)) : null);
  const family = familyFor(property);
  const isFailure = status === 'fail';
  const hasCause = Boolean(cause && isFailure);
  const counterfactual = hasCause ? (cause.counterfactual ?? null) : null;
  const hasCounterfactual = Boolean(counterfactual?.attempted);

  const reasons = [];
  if (!check && !finding) reasons.push('no recorded check');
  if (unit === 'color' && measured === null) reasons.push('no recorded colour');
  if (family.required.includes('expected.value') && expected === null) reasons.push('no recorded expected value');
  if (family.required.includes('elementRect') && !elementRect) reasons.push('no recorded element box');
  if (status === 'unsupported') reasons.push('the engine could not measure this property');
  if (status === 'ambiguous') reasons.push('the element identity is ambiguous');
  if (status === 'skipped') reasons.push('the property was skipped for this element');

  return {
    property,
    group: groupOf(property),
    familyId: family.id,
    status,
    isFailure,
    isPass: status === 'pass',
    isUnsupported: status === 'unsupported' || status === 'skipped',
    isAmbiguous: status === 'ambiguous',
    unit,
    source: check?.source ?? finding?.source ?? null,
    elementRect,
    measured,
    expected,
    delta,
    hasCause,
    hasCounterfactual,
    counterfactual,
    cause,
    reason: reasons[0] ?? null,
    reasons,
    // A status the UI may colour by: only a real comparison failure is a failure.
    tone: isFailure ? 'fail' : status === 'pass' ? 'pass' : 'neutral',
  };
}

// ------------------------------------------------------------------ beats

/**
 * Build the beats for one recorded subject.
 *
 * A beat carries presentation intent only — never a value. The numbers live in the illustration,
 * which is given the beat it is drawn for. `diagnose` and `verify` are omitted rather than
 * invented when the recording has nothing to show there.
 */
export function buildBeats({ subject, viewportLabel, component, causeGroupSize = 0 } = {}) {
  if (!subject?.property) return null;
  const { descriptor, property } = subject;
  const label = viewportLabel ?? subject.viewportId ?? 'the recorded viewport';
  const name = component ?? subject.component ?? 'the element';
  const beats = [
    {
      kind: 'observe',
      index: subject.eventIndex ?? null,
      title: `Open ${label}`,
      detail: 'The recorded page in its own viewport.',
      duration: BEAT_DURATIONS.observe,
    },
    {
      kind: 'acquire',
      title: `Move to the ${String(name).toLowerCase()}`,
      detail: 'The camera travels to the element without losing the page.',
      duration: BEAT_DURATIONS.acquire,
    },
    {
      kind: 'measure',
      title: `Measure ${property}`,
      detail: 'The measured value, anchored to its geometry.',
      duration: BEAT_DURATIONS.measure,
    },
    {
      kind: 'compare',
      title: 'Compare with the confirmed rule',
      detail: descriptor.isPass
        ? 'The measured value matches the confirmed rule.'
        : 'The difference between the measured value and the rule.',
      duration: BEAT_DURATIONS.compare,
    },
  ];

  if (descriptor.isFailure) {
    if (descriptor.hasCause) {
      const declaration = descriptor.cause?.declaration ?? null;
      beats.push({
        kind: 'diagnose',
        title: 'Find the declaration',
        detail: declaration
          ? `Matched in ${declaration.file}${declaration.line ? `:${declaration.line}` : ''}.`
          : 'The engine recorded a cause for this value.',
        duration: BEAT_DURATIONS.diagnose,
      });
    }
    if (descriptor.hasCounterfactual) {
      beats.push({
        kind: 'verify',
        title: descriptor.counterfactual.confirmed ? 'Verify the cause' : 'Verification inconclusive',
        detail: descriptor.counterfactual.confirmed
          ? 'One declaration replaced in an isolated context; the value moved to the expectation.'
          : 'The counterfactual did not confirm the declaration.',
        duration: BEAT_DURATIONS.verify,
      });
    }
  } else if (descriptor.isUnsupported || descriptor.isAmbiguous) {
    beats.push({
      kind: 'diagnose',
      title: 'Nothing is claimed',
      detail: descriptor.reason ?? 'The engine did not confirm an outcome for this property.',
      duration: BEAT_DURATIONS.diagnose,
    });
  }

  beats.push({
    kind: 'continue',
    title: 'Recorded',
    detail: descriptor.isFailure
      ? 'Added to the inspection history as a recorded defect.'
      : 'Added to the inspection history as a recorded result.',
    duration: BEAT_DURATIONS.continue,
  });

  return beats;
}

/** The illustration for one beat, or null when the check has no geometry to draw. */
export function illustrate({ subject, kind } = {}) {
  if (!subject?.descriptor) return null;
  const descriptor = subject.descriptor;
  const family = FAMILIES.find((entry) => entry.id === descriptor.familyId) ?? textFamily;
  const compare = kind === 'compare';
  const ctx = {
    property: descriptor.property,
    measured: descriptor.measured,
    expected: descriptor.expected,
    delta: descriptor.delta,
    unit: descriptor.unit,
    source: descriptor.source,
    element: subject.element ?? null,
    compare,
    kind,
    status: descriptor.status,
  };
  if (!family.canIllustrate(ctx)) {
    return { family: family.id, svg: null, caption: null, derived: false, reason: descriptor.reason ?? family.fallbackNote };
  }
  const art = family.illustrate(ctx);
  if (!art) {
    return { family: family.id, svg: null, caption: null, derived: false, reason: descriptor.reason ?? family.fallbackNote };
  }
  return { family: family.id, ...art };
}

/** The values a beat may show. Before compare the rule is withheld. */
export function valuesFor({ descriptor, kind } = {}) {
  if (!descriptor) return [];
  const compare = ['compare', 'continue'].includes(kind);
  const rows = [{
    label: 'measured',
    value: formatValue(descriptor.measured, descriptor.unit),
    tone: compare && descriptor.isFailure ? 'measured' : 'fact',
  }];
  if (compare && descriptor.expected !== null) {
    rows.push({ label: 'expected', value: formatValue(descriptor.expected, descriptor.unit), tone: 'expected' });
  }
  return rows;
}

/** The comparison verdict, only ever at or after the compare beat. */
export function verdictFor({ descriptor, kind } = {}) {
  if (!descriptor) return null;
  if (!['compare', 'continue'].includes(kind)) return null;
  if (descriptor.isPass) return { text: 'matches the rule', tone: 'ok' };
  if (descriptor.isUnsupported) return { text: 'not measured', tone: 'neutral' };
  if (descriptor.isAmbiguous) return { text: 'ambiguous identity', tone: 'neutral' };
  if (descriptor.delta === null) return { text: 'no deviation recorded', tone: 'neutral' };
  const text = descriptor.delta === 0
    ? 'matches the rule'
    : `mismatch ${formatDelta(descriptor.delta, descriptor.unit)}`;
  return { text, tone: descriptor.delta === 0 ? 'ok' : 'mismatch' };
}

/** Fields that must never appear in a beat before the beat that discloses them. */
export const DISCLOSURE_GUARD = Object.freeze({
  earlyBeats: ['observe', 'acquire', 'measure'],
  forbidden: ['expected', 'cause', 'counterfactual', 'attribution'],
});
