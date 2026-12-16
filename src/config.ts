import type { Config, Component, Rule, ViewportEntry } from './contracts.js';

function invalid(path: string, expectation: string): never {
  throw new Error(`${path}: expected ${expectation}`);
}

function object(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(path, 'an object');
  }
  const fields = value as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    if (!keys.includes(key)) invalid(path === '$' ? key : `${path}.${key}`, 'a supported field');
  }
  return fields;
}

function literal<T extends string | number>(value: unknown, path: string, expected: T): T {
  if (value !== expected) invalid(path, String(expected));
  return expected;
}

function nonempty(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, 'a nonempty string');
  return value;
}

function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    invalid(path, `an integer between ${min} and ${max}`);
  }
  return value;
}

function numeric(value: unknown, path: string, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (!allowZero && value === 0)) {
    invalid(path, allowZero ? 'a nonnegative finite number' : 'a positive finite number');
  }
  return value;
}

function httpUrl(value: unknown): string {
  if (typeof value === 'string' && /^https?:\/\//i.test(value) && URL.canParse(value)) {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
  }
  return invalid('target.url', 'an HTTP(S) URL');
}

function components(value: unknown): Component[] {
  if (!Array.isArray(value) || value.length === 0) invalid('components', 'a nonempty array');
  return value.map((entry, index) => {
    const path = `components[${index}]`;
    const component = object(entry, path, ['id', 'component', 'size', 'match', 'rules']);
    const rules = rulesFor(component.rules, `${path}.rules`);
    return {
      id: nonempty(component.id, `${path}.id`),
      component: literal(component.component, `${path}.component`, 'Input'),
      size: literal(component.size, `${path}.size`, 'regular'),
      match: nonempty(component.match, `${path}.match`),
      rules,
    };
  });
}

function rulesFor(value: unknown, path: string): Rule[] {
  if (!Array.isArray(value) || value.length === 0) invalid(path, 'a nonempty array');
  return value.map((entry, index) => {
    const rulePath = `${path}[${index}]`;
    const rule = object(entry, rulePath, ['id', 'property', 'expected', 'unit', 'tolerance', 'source', 'viewports']);
    const parsed: Rule = {
      id: nonempty(rule.id, `${rulePath}.id`),
      property: literal(rule.property, `${rulePath}.property`, 'height'),
      expected: numeric(rule.expected, `${rulePath}.expected`),
      unit: literal(rule.unit, `${rulePath}.unit`, 'px'),
      tolerance: numeric(rule.tolerance, `${rulePath}.tolerance`, true),
      source: literal(rule.source, `${rulePath}.source`, 'user-confirmed'),
    };
    if (rule.viewports !== undefined) {
      if (!Array.isArray(rule.viewports) || rule.viewports.length === 0) {
        invalid(`${rulePath}.viewports`, 'a nonempty array of viewport ids');
      }
      parsed.viewports = rule.viewports.map((id, idIndex) =>
        nonempty(id, `${rulePath}.viewports[${idIndex}]`));
    }
    return parsed;
  });
}

/**
 * Schema v1 — the frozen M1 contract.
 *
 * Migrated to the v2 execution model (a list of one viewport) so the engine has a single
 * code path, while the emitted report stays a byte-identical v1 document.
 */
function parseV1(parsed: Record<string, unknown>): Config {
  const target = object(parsed.target, 'target', ['url']);
  const viewport = object(parsed.viewport, 'viewport', ['width', 'height', 'deviceScaleFactor']);
  const width = literal(viewport.width, 'viewport.width', 1280);
  const height = literal(viewport.height, 'viewport.height', 800);
  const deviceScaleFactor = literal(viewport.deviceScaleFactor, 'viewport.deviceScaleFactor', 1);
  const path = 'components[0]';
  const component = object(
    (parsed.components as unknown[])[0], path, ['id', 'component', 'size', 'match', 'rules'],
  );
  const rule = object((component.rules as unknown[])[0], `${path}.rules[0]`,
    ['id', 'property', 'expected', 'unit', 'tolerance', 'source']);

  if (!Array.isArray(parsed.components) || parsed.components.length !== 1) {
    invalid('components', 'an array with one item');
  }
  if (!Array.isArray(component.rules) || component.rules.length !== 1) {
    invalid(`${path}.rules`, 'an array with one item');
  }

  return {
    schemaVersion: '1',
    target: { url: httpUrl(target.url) },
    viewports: [{ id: 'default', label: 'Desktop', width, height, deviceScaleFactor }],
    components: [{
      id: nonempty(component.id, `${path}.id`),
      component: literal(component.component, `${path}.component`, 'Input'),
      size: literal(component.size, `${path}.size`, 'regular'),
      match: nonempty(component.match, `${path}.match`),
      rules: [{
        id: nonempty(rule.id, `${path}.rules[0].id`),
        property: literal(rule.property, `${path}.rules[0].property`, 'height'),
        expected: numeric(rule.expected, `${path}.rules[0].expected`),
        unit: literal(rule.unit, `${path}.rules[0].unit`, 'px'),
        tolerance: numeric(rule.tolerance, `${path}.rules[0].tolerance`, true),
        source: literal(rule.source, `${path}.rules[0].source`, 'user-confirmed'),
      }],
    }],
  };
}

/** Schema v2 — configurable viewports and viewport-scoped rules. */
function parseV2(parsed: Record<string, unknown>): Config {
  const target = object(parsed.target, 'target', ['url']);
  const viewports = parseViewports(parsed.viewports);

  const parsedComponents = components(parsed.components);
  const seen = new Set(viewports.map(viewport => viewport.id));
  for (const [index, component] of parsedComponents.entries()) {
    for (const [ruleIndex, rule] of component.rules.entries()) {
      for (const id of rule.viewports ?? []) {
        if (!seen.has(id)) {
          invalid(`components[${index}].rules[${ruleIndex}].viewports`, `a declared viewport id (got "${id}")`);
        }
      }
    }
  }

  return {
    schemaVersion: '2',
    target: { url: httpUrl(target.url) },
    viewports,
    components: parsedComponents,
  };
}

function parseViewports(value: unknown): ViewportEntry[] {
  if (!Array.isArray(value) || value.length === 0) invalid('viewports', 'a nonempty array');
  if (value.length > 6) invalid('viewports', 'at most 6 viewports');

  const seen = new Set<string>();
  return value.map((entry, index) => {
    const path = `viewports[${index}]`;
    const viewport = object(entry, path, ['id', 'label', 'width', 'height', 'deviceScaleFactor']);
    const id = nonempty(viewport.id, `${path}.id`);
    if (!/^[a-z][a-z0-9-]*$/.test(id)) invalid(`${path}.id`, 'a lowercase id (a-z, 0-9, dashes)');
    if (seen.has(id)) invalid(`${path}.id`, 'a unique viewport id');
    seen.add(id);
    return {
      id,
      label: nonempty(viewport.label, `${path}.label`),
      width: integer(viewport.width, `${path}.width`, 320, 1920),
      height: integer(viewport.height, `${path}.height`, 480, 1440),
      deviceScaleFactor: literal(viewport.deviceScaleFactor, `${path}.deviceScaleFactor`, 1),
    };
  });
}

/** Schema v4 — a catalog run plus root-cause analysis. */
function parseV4(parsed: Record<string, unknown>): Config {
  const base = parseV3(parsed);
  const analysis = object(parsed.analysis, 'analysis', ['rootCause', 'counterfactual']);
  const flag = (value: unknown, path: string): boolean => {
    if (typeof value !== 'boolean') invalid(path, 'a boolean');
    return value;
  };
  // Optional supplemental-evidence block. Absent means both off, so a v4 config without it
  // behaves exactly as before and produces byte-identical artifacts.
  let evidence: { highResolution?: boolean; counterfactualVisuals?: boolean } | undefined;
  if (parsed.evidence !== undefined) {
    const block = object(parsed.evidence, 'evidence', ['highResolution', 'counterfactualVisuals']);
    evidence = {
      ...(block.highResolution === undefined ? {} : { highResolution: flag(block.highResolution, 'evidence.highResolution') }),
      ...(block.counterfactualVisuals === undefined
        ? {}
        : { counterfactualVisuals: flag(block.counterfactualVisuals, 'evidence.counterfactualVisuals') }),
    };
  }
  return {
    ...base,
    schemaVersion: '4',
    analysis: {
      rootCause: flag(analysis.rootCause, 'analysis.rootCause'),
      counterfactual: analysis.counterfactual === undefined
        ? true
        : flag(analysis.counterfactual, 'analysis.counterfactual'),
    },
    ...(evidence ? { evidence } : {}),
  };
}

/** Schema v3 — a catalog-driven configuration. The rules live in a confirmed catalog file. */
function parseV3(parsed: Record<string, unknown>): Config {
  const target = object(parsed.target, 'target', ['url']);
  const catalog = object(parsed.catalog, 'catalog', ['path', 'sha256']);
  const path = nonempty(catalog.path, 'catalog.path');
  let sha256: string | undefined;
  if (catalog.sha256 !== undefined) {
    const value = nonempty(catalog.sha256, 'catalog.sha256');
    if (!/^[a-f0-9]{64}$/.test(value)) invalid('catalog.sha256', 'a 64-character lowercase sha256');
    sha256 = value;
  }
  return {
    schemaVersion: '3',
    target: { url: httpUrl(target.url) },
    viewports: parseViewports(parsed.viewports),
    components: [],
    catalog: { path, ...(sha256 ? { sha256 } : {}) },
  };
}

export function parseConfig(source: string): Config {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    invalid('$', 'valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    invalid('$', 'an object');
  }
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion === '1') {
    object(record, '$', ['schemaVersion', 'target', 'viewport', 'components']);
    return parseV1(record);
  }
  if (record.schemaVersion === '2') {
    object(record, '$', ['schemaVersion', 'target', 'viewports', 'components']);
    return parseV2(record);
  }
  if (record.schemaVersion === '3') {
    object(record, '$', ['schemaVersion', 'target', 'viewports', 'catalog']);
    return parseV3(record);
  }
  if (record.schemaVersion === '4') {
    object(record, '$', ['schemaVersion', 'target', 'viewports', 'catalog', 'analysis', 'evidence']);
    return parseV4(record);
  }
  invalid('schemaVersion', 'either "1", "2", "3" or "4"');
}

/** Rules that apply at a given viewport, in declaration order. */
export function rulesForViewport(component: Component, viewportId: string): Rule[] {
  return component.rules.filter(rule => !rule.viewports || rule.viewports.includes(viewportId));
}
