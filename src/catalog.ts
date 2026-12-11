import { PROPERTIES, isPropertyId, type PropertyId, type PropertyUnit } from './properties.js';

/**
 * Rule catalog.
 *
 * A catalog is the only place that may declare what is *correct*. It is versioned, marked
 * confirmed by a person, and never inferred at run time. A draft catalog is a configuration
 * error: an unconfirmed standard must not produce findings.
 */

export interface CatalogRule {
  id: string;
  property: PropertyId;
  expected: number | string;
  unit: PropertyUnit;
  tolerance: number;
  variants?: string[];
  sizes?: string[];
  viewports?: string[];
  description?: string;
}

export interface IdentifyRule {
  /** Read the value from this attribute. */
  attribute?: string;
  /** Infer this value when the element has this class. */
  className?: string;
  /** Infer this value when the element matches this selector. */
  selector?: string;
  value?: string;
}

export interface CatalogComponent {
  id: string;
  name: string;
  match: string;
  description?: string;
  /** How to read variants and sizes from the markup, in priority order. */
  identify?: { variant?: IdentifyRule[]; size?: IdentifyRule[] };
  rules: CatalogRule[];
}

export interface CatalogExclusion {
  match: string;
  reason: string;
}

export interface Catalog {
  schemaVersion: '1';
  system: string;
  status: 'confirmed';
  confirmedBy: string;
  confirmedAt: string;
  exclusions: CatalogExclusion[];
  components: CatalogComponent[];
}

function invalid(path: string, expectation: string): never {
  throw new Error(`${path}: expected ${expectation}`);
}

function object(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, 'an object');
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) invalid(path === '$' ? key : `${path}.${key}`, 'a supported field');
  }
  return record;
}

function nonempty(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, 'a nonempty string');
  return value;
}

function stringList(value: unknown, path: string): string[] {
  if (!Array.isArray(value) || value.length === 0) invalid(path, 'a nonempty array of strings');
  return value.map((entry, index) => nonempty(entry, `${path}[${index}]`));
}

function parseExpected(value: unknown, unit: PropertyUnit, path: string): number | string {
  if (unit === 'color') {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
      invalid(path, 'a colour in #rrggbb form');
    }
    return value.toLowerCase();
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(path, 'a finite number');
  return value;
}

function parseIdentifyRules(value: unknown, path: string): IdentifyRule[] {
  if (!Array.isArray(value) || value.length === 0) invalid(path, 'a nonempty array of rules');
  return value.map((entry, index) => {
    const rulePath = `${path}[${index}]`;
    const rule = object(entry, rulePath, ['attribute', 'className', 'selector', 'value']);
    const parsed: IdentifyRule = {};
    if (rule.attribute !== undefined) parsed.attribute = nonempty(rule.attribute, `${rulePath}.attribute`);
    if (rule.className !== undefined) parsed.className = nonempty(rule.className, `${rulePath}.className`);
    if (rule.selector !== undefined) parsed.selector = nonempty(rule.selector, `${rulePath}.selector`);
    if (rule.value !== undefined) parsed.value = nonempty(rule.value, `${rulePath}.value`);
    const sources = [parsed.attribute, parsed.className, parsed.selector].filter(Boolean).length;
    if (sources !== 1) invalid(rulePath, 'exactly one of attribute, className or selector');
    if (!parsed.attribute && !parsed.value) invalid(`${rulePath}.value`, 'a value for a class or selector rule');
    return parsed;
  });
}

function parseIdentify(value: unknown, path: string): { variant?: IdentifyRule[]; size?: IdentifyRule[] } {
  const record = object(value, path, ['variant', 'size']);
  const result: { variant?: IdentifyRule[]; size?: IdentifyRule[] } = {};
  if (record.variant !== undefined) result.variant = parseIdentifyRules(record.variant, `${path}.variant`);
  if (record.size !== undefined) result.size = parseIdentifyRules(record.size, `${path}.size`);
  return result;
}
export function parseCatalog(source: string): Catalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    invalid('$', 'valid JSON');
  }
  const root = object(parsed, '$', ['schemaVersion', 'system', 'status', 'confirmedBy', 'confirmedAt', 'exclusions', 'components']);
  if (root.schemaVersion !== '1') invalid('schemaVersion', '"1"');
  if (root.status !== 'confirmed') {
    invalid('status', '"confirmed" — a draft catalog must not be used to decide what is wrong');
  }

  const componentsRaw = root.components;
  if (!Array.isArray(componentsRaw) || componentsRaw.length === 0) invalid('components', 'a nonempty array');

  const ids = new Set<string>();
  const components: CatalogComponent[] = componentsRaw.map((entry, index) => {
    const path = `components[${index}]`;
    const component = object(entry, path, ['id', 'name', 'match', 'description', 'identify', 'rules']);
    const id = nonempty(component.id, `${path}.id`);
    if (!/^[a-z][a-z0-9-]*$/.test(id)) invalid(`${path}.id`, 'a lowercase id');
    if (ids.has(id)) invalid(`${path}.id`, 'a unique component id');
    ids.add(id);

    const rulesRaw = component.rules;
    if (!Array.isArray(rulesRaw) || rulesRaw.length === 0) invalid(`${path}.rules`, 'a nonempty array');
    const ruleIds = new Set<string>();
    const rules: CatalogRule[] = rulesRaw.map((ruleEntry, ruleIndex) => {
      const rulePath = `${path}.rules[${ruleIndex}]`;
      const rule = object(ruleEntry, rulePath,
        ['id', 'property', 'expected', 'unit', 'tolerance', 'variants', 'sizes', 'viewports', 'description']);
      const ruleId = nonempty(rule.id, `${rulePath}.id`);
      if (ruleIds.has(ruleId)) invalid(`${rulePath}.id`, 'a unique rule id');
      ruleIds.add(ruleId);

      if (!isPropertyId(rule.property)) {
        invalid(`${rulePath}.property`, `a supported property (${Object.keys(PROPERTIES).join(', ')})`);
      }
      const property = rule.property as PropertyId;
      const expectedUnit = PROPERTIES[property].unit;
      if (rule.unit !== expectedUnit) {
        invalid(`${rulePath}.unit`, `"${expectedUnit}" for ${property}`);
      }
      const tolerance = rule.tolerance === undefined ? 0 : rule.tolerance;
      if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
        invalid(`${rulePath}.tolerance`, 'a nonnegative number');
      }

      const parsedRule: CatalogRule = {
        id: ruleId,
        property,
        expected: parseExpected(rule.expected, expectedUnit, `${rulePath}.expected`),
        unit: expectedUnit,
        tolerance,
      };
      if (rule.variants !== undefined) parsedRule.variants = stringList(rule.variants, `${rulePath}.variants`);
      if (rule.sizes !== undefined) parsedRule.sizes = stringList(rule.sizes, `${rulePath}.sizes`);
      if (rule.viewports !== undefined) parsedRule.viewports = stringList(rule.viewports, `${rulePath}.viewports`);
      if (rule.description !== undefined) parsedRule.description = nonempty(rule.description, `${rulePath}.description`);
      return parsedRule;
    });

    return {
      id,
      name: nonempty(component.name, `${path}.name`),
      match: nonempty(component.match, `${path}.match`),
      ...(component.description !== undefined
        ? { description: nonempty(component.description, `${path}.description`) }
        : {}),
      ...(component.identify !== undefined
        ? { identify: parseIdentify(component.identify, `${path}.identify`) }
        : {}),
      rules,
    };
  });

  const exclusions: CatalogExclusion[] = Array.isArray(root.exclusions)
    ? root.exclusions.map((entry, index) => {
      const path = `exclusions[${index}]`;
      const exclusion = object(entry, path, ['match', 'reason']);
      return {
        match: nonempty(exclusion.match, `${path}.match`),
        reason: nonempty(exclusion.reason, `${path}.reason`),
      };
    })
    : [];

  return {
    schemaVersion: '1',
    system: nonempty(root.system, 'system'),
    status: 'confirmed',
    confirmedBy: nonempty(root.confirmedBy, 'confirmedBy'),
    confirmedAt: nonempty(root.confirmedAt, 'confirmedAt'),
    exclusions,
    components,
  };
}

export interface ElementContext {
  variant: string;
  size: string;
  viewportId: string;
}

/**
 * Rules that apply to an element, resolved by specificity.
 *
 * A rule scoped to a size or variant *replaces* the more general rule for the same
 * property, so a "large" button can have its own height without also being judged against
 * the regular height. Nothing is inferred: only declared rules are returned.
 */
export function resolveRules(
  component: CatalogComponent,
  context: ElementContext,
): CatalogRule[] {
  const applicable = component.rules.filter((rule) => {
    if (rule.viewports && !rule.viewports.includes(context.viewportId)) return false;
    if (rule.variants && !rule.variants.includes(context.variant)) return false;
    if (rule.sizes && !rule.sizes.includes(context.size)) return false;
    return true;
  });

  const specificity = (rule: CatalogRule) => (rule.sizes ? 2 : 0) + (rule.variants ? 1 : 0);
  const byProperty = new Map<PropertyId, CatalogRule>();
  for (const rule of applicable) {
    const current = byProperty.get(rule.property);
    if (!current || specificity(rule) > specificity(current)) byProperty.set(rule.property, rule);
  }
  // Keep catalog order for a stable, predictable report.
  return component.rules.filter(rule => byProperty.get(rule.property) === rule);
}

/** Every property the catalog could judge, per component — used by the coverage model. */
export function ruledProperties(component: CatalogComponent): Map<PropertyId, CatalogRule[]> {
  const map = new Map<PropertyId, CatalogRule[]>();
  for (const rule of component.rules) {
    const list = map.get(rule.property) ?? [];
    list.push(rule);
    map.set(rule.property, list);
  }
  return map;
}
