import type { Config } from './contracts.js';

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

function single(value: unknown, path: string): unknown {
  if (!Array.isArray(value) || value.length !== 1) invalid(path, 'an array with one item');
  return value[0];
}

function literal<T extends string | number>(value: unknown, path: string, expected: T): T {
  if (value !== expected) invalid(path, String(expected));
  return expected;
}

function nonempty(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, 'a nonempty string');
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

export function parseConfig(source: string): Config {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    invalid('$', 'valid JSON');
  }
  const config = object(parsed, '$', ['schemaVersion', 'target', 'viewport', 'components']);
  const schemaVersion = literal(config.schemaVersion, 'schemaVersion', '1');
  const target = object(config.target, 'target', ['url']);
  const url = httpUrl(target.url);
  const viewport = object(config.viewport, 'viewport', ['width', 'height', 'deviceScaleFactor']);
  const width = literal(viewport.width, 'viewport.width', 1280);
  const height = literal(viewport.height, 'viewport.height', 800);
  const deviceScaleFactor = literal(viewport.deviceScaleFactor, 'viewport.deviceScaleFactor', 1);
  const path = 'components[0]';
  const component = object(single(config.components, 'components'), path,
    ['id', 'component', 'size', 'match', 'rules']);
  const rulePath = `${path}.rules[0]`;
  const rule = object(single(component.rules, `${path}.rules`), rulePath,
    ['id', 'property', 'expected', 'unit', 'tolerance', 'source']);

  return {
    schemaVersion,
    target: { url },
    viewport: { width, height, deviceScaleFactor },
    components: [{
      id: nonempty(component.id, `${path}.id`),
      component: literal(component.component, `${path}.component`, 'Input'),
      size: literal(component.size, `${path}.size`, 'regular'),
      match: nonempty(component.match, `${path}.match`),
      rules: [{
        id: nonempty(rule.id, `${rulePath}.id`),
        property: literal(rule.property, `${rulePath}.property`, 'height'),
        expected: numeric(rule.expected, `${rulePath}.expected`),
        unit: literal(rule.unit, `${rulePath}.unit`, 'px'),
        tolerance: numeric(rule.tolerance, `${rulePath}.tolerance`, true),
        source: literal(rule.source, `${rulePath}.source`, 'user-confirmed'),
      }],
    }],
  };
}
