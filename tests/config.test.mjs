import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseConfig, rulesForViewport } from '../dist/config.js';

const v1Source = await readFile(new URL('../config/m1.json', import.meta.url), 'utf8');
const v2Source = await readFile(new URL('../config/responsive.json', import.meta.url), 'utf8');

test('migrates the frozen v1 configuration into the viewport model', () => {
  const config = parseConfig(v1Source);
  assert.equal(config.schemaVersion, '1');
  assert.deepEqual(config.viewports, [
    { id: 'default', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 },
  ]);
  assert.equal(config.components.length, 1);
  assert.equal(config.components[0].match, 'input.text-input');
  assert.equal(config.components[0].rules.length, 1);
  assert.equal(config.components[0].rules[0].expected, 40);
});

test('v1 invalid config still names the first bad field', () => {
  const cases = [
    ['target.url', config => { config.target.url = 'file:///fixture.html'; }, 'target.url: expected an HTTP(S) URL'],
    ['viewport.width', config => { config.viewport.width = 1279; }, 'viewport.width: expected 1280'],
  ];
  for (const [, change, message] of cases) {
    const config = JSON.parse(v1Source);
    change(config);
    assert.throws(() => parseConfig(JSON.stringify(config)), { message });
  }
});

test('parses a v2 configuration with viewport-scoped rules', () => {
  const config = parseConfig(v2Source);
  assert.equal(config.schemaVersion, '2');
  assert.deepEqual(config.viewports.map(viewport => viewport.id), ['mobile', 'tablet', 'desktop']);
  assert.deepEqual(config.viewports.map(viewport => viewport.width), [375, 768, 1280]);

  const component = config.components[0];
  assert.equal(rulesForViewport(component, 'mobile').length, 1);

  const scoped = JSON.parse(v2Source);
  scoped.components[0].rules[0].viewports = ['mobile', 'tablet'];
  const parsed = parseConfig(JSON.stringify(scoped));
  assert.deepEqual(rulesForViewport(parsed.components[0], 'desktop'), []);
  assert.equal(rulesForViewport(parsed.components[0], 'mobile').length, 1);
});

test('rejects a rule scoped to a viewport that does not exist', () => {
  const scoped = JSON.parse(v2Source);
  scoped.components[0].rules[0].viewports = ['phablet'];
  assert.throws(() => parseConfig(JSON.stringify(scoped)), /components\[0\]\.rules\[0\]\.viewports/);
});

test('rejects unsupported viewport dimensions, duplicates and unknown fields', () => {
  const tooWide = JSON.parse(v2Source);
  tooWide.viewports[0].width = 4000;
  assert.throws(() => parseConfig(JSON.stringify(tooWide)), /viewports\[0\]\.width/);

  const duplicate = JSON.parse(v2Source);
  duplicate.viewports[1].id = 'mobile';
  assert.throws(() => parseConfig(JSON.stringify(duplicate)), /viewports\[1\]\.id: expected a unique viewport id/);

  const unknown = JSON.parse(v2Source);
  unknown.extra = true;
  assert.throws(() => parseConfig(JSON.stringify(unknown)), /^Error: extra: expected a supported field/);

  const noScale = JSON.parse(v2Source);
  noScale.viewports[0].deviceScaleFactor = 2;
  assert.throws(() => parseConfig(JSON.stringify(noScale)), /deviceScaleFactor: expected 1/);
});

test('rejects a schema version it does not know', () => {
  const config = JSON.parse(v2Source);
  config.schemaVersion = '9';
  assert.throws(() => parseConfig(JSON.stringify(config)), /schemaVersion: expected either "1", "2", "3" or "4"/);
});

test('a v3 configuration cannot carry inline components', () => {
  const config = JSON.parse(v2Source);
  config.schemaVersion = '3';
  config.catalog = { path: 'catalog/workshop.json' };
  assert.throws(() => parseConfig(JSON.stringify(config)), /components: expected a supported field/);
});
