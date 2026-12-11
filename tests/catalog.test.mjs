import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseCatalog, resolveRules } from '../dist/catalog.js';

const source = await readFile(new URL('../catalog/workshop.json', import.meta.url), 'utf8');

test('parses the confirmed workshop catalog', () => {
  const catalog = parseCatalog(source);
  assert.equal(catalog.system, 'northwind-workshop');
  assert.equal(catalog.status, 'confirmed');
  assert.equal(catalog.components.length, 9);
  assert.equal(catalog.exclusions.length, 1);
  const button = catalog.components.find(component => component.id === 'button');
  assert.ok(button.rules.length >= 10);
  const colorRule = button.rules.find(rule => rule.id === 'button.primary.background');
  assert.equal(colorRule.unit, 'color');
  assert.deepEqual(colorRule.variants, ['primary']);
});

test('refuses an unconfirmed catalog', () => {
  const draft = JSON.parse(source);
  draft.status = 'draft';
  assert.throws(() => parseCatalog(JSON.stringify(draft)), /a draft catalog must not be used/);
});

test('rejects unsupported properties, wrong units and bad colours', () => {
  const unknown = JSON.parse(source);
  unknown.components[0].rules[0].property = 'contrast-ratio';
  assert.throws(() => parseCatalog(JSON.stringify(unknown)), /property: expected a supported property/);

  const wrongUnit = JSON.parse(source);
  wrongUnit.components[0].rules[2].unit = 'px';
  assert.throws(() => parseCatalog(JSON.stringify(wrongUnit)), /unit: expected "color" for color/);

  const badColour = JSON.parse(source);
  badColour.components[0].rules[2].expected = 'blue';
  assert.throws(() => parseCatalog(JSON.stringify(badColour)), /expected: expected a colour in #rrggbb form/);

  const badTolerance = JSON.parse(source);
  badTolerance.components[0].rules[0].tolerance = -1;
  assert.throws(() => parseCatalog(JSON.stringify(badTolerance)), /tolerance: expected a nonnegative number/);
});

test('a size-specific rule replaces the general rule for the same property', () => {
  const catalog = parseCatalog(source);
  const button = catalog.components.find(component => component.id === 'button');

  const regular = resolveRules(button, { variant: 'secondary', size: 'regular', viewportId: 'desktop' });
  assert.equal(regular.find(rule => rule.property === 'height').expected, 40);
  assert.equal(regular.find(rule => rule.property === 'height').id, 'button.height');

  const large = resolveRules(button, { variant: 'secondary', size: 'lg', viewportId: 'desktop' });
  assert.equal(large.find(rule => rule.property === 'height').expected, 48);
  assert.equal(large.find(rule => rule.property === 'padding-left').expected, 20);
});

test('a viewport-scoped variant rule wins only where it applies', () => {
  const catalog = parseCatalog(source);
  const button = catalog.components.find(component => component.id === 'button');

  const mobile = resolveRules(button, { variant: 'primary', size: 'regular', viewportId: 'mobile' });
  assert.equal(mobile.find(rule => rule.property === 'height').expected, 44);

  const desktop = resolveRules(button, { variant: 'primary', size: 'regular', viewportId: 'desktop' });
  assert.equal(desktop.find(rule => rule.property === 'height').expected, 40);

  // A secondary button is untouched by a primary-only rule.
  const secondary = resolveRules(button, { variant: 'secondary', size: 'regular', viewportId: 'mobile' });
  assert.equal(secondary.find(rule => rule.property === 'height').expected, 40);
});

test('variant-scoped rules never leak to other variants', () => {
  const catalog = parseCatalog(source);
  const button = catalog.components.find(component => component.id === 'button');
  const secondary = resolveRules(button, { variant: 'secondary', size: 'regular', viewportId: 'desktop' });
  assert.ok(!secondary.some(rule => rule.id.startsWith('button.primary.')), 'no primary rule for a secondary button');
  assert.equal(secondary.find(rule => rule.property === 'background-color').expected, '#e2e8f0');
});
