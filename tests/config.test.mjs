import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseConfig } from '../dist/config.js';

const source = await readFile(new URL('../config/m1.json', import.meta.url), 'utf8');

test('reads the confirmed regular input rule', () => {
  assert.deepEqual(parseConfig(source), JSON.parse(source));
});

test('invalid config names the first bad field', () => {
  const cases = [
    ['target.url', config => config.target.url = 'file:///fixture.html'],
    ['viewport.width', config => config.viewport.width = 1279],
    ['components[0].rules[0].expected', config => config.components[0].rules[0].expected = '40'],
  ];
  for (const [path, change] of cases) {
    const config = JSON.parse(source);
    change(config);
    assert.throws(() => parseConfig(JSON.stringify(config)), { message: path + ': ' +
      ({ 'target.url': 'expected an HTTP(S) URL', 'viewport.width': 'expected 1280',
        'components[0].rules[0].expected': 'expected a positive finite number' })[path] });
  }
});
