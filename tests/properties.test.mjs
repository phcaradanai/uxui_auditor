import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PROPERTIES, PROPERTY_IDS, compareValues, parseColor, readProperty,
} from '../dist/properties.js';

const snapshot = (overrides = {}) => ({
  rect: { x: 10, y: 20, width: 120, height: 40 },
  documentRect: { x: 10, y: 20, width: 120, height: 40 },
  viewport: { width: 1280, height: 800 },
  hidden: null,
  computed: {
    paddingTop: '10px', paddingRight: '12px', paddingBottom: '10px', paddingLeft: '12px',
    marginTop: '0px', marginRight: '0px', marginBottom: '16px', marginLeft: '0px',
    borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
    borderTopLeftRadius: '8px', borderTopRightRadius: '8px',
    borderBottomRightRadius: '8px', borderBottomLeftRadius: '8px',
    fontSize: '15px', lineHeight: '24px', fontWeight: '600',
    color: 'rgb(37, 99, 235)', backgroundColor: 'rgb(255, 255, 255)',
    ...overrides,
  },
});

test('the registry defines semantics for every supported property', () => {
  assert.ok(PROPERTY_IDS.length >= 20);
  for (const id of PROPERTY_IDS) {
    const definition = PROPERTIES[id];
    assert.ok(definition.label, `${id} has a label`);
    assert.ok(definition.description.length > 10, `${id} documents what it measures`);
    assert.ok(definition.limitations.length > 10, `${id} documents its limitations`);
    assert.ok(['rendered', 'computed'].includes(definition.source));
    assert.ok(['px', 'number', 'color'].includes(definition.unit));
  }
  // Rendered geometry is distinguished from computed CSS.
  assert.equal(PROPERTIES.width.source, 'rendered');
  assert.equal(PROPERTIES.height.source, 'rendered');
  assert.equal(PROPERTIES['padding-left'].source, 'computed');
});

test('reads pixel, numeric and colour values', () => {
  const data = snapshot();
  assert.deepEqual(readProperty(data, 'height'), { ok: true, value: 40, unit: 'px', display: '40.00 px' });
  assert.deepEqual(readProperty(data, 'padding-left'), { ok: true, value: 12, unit: 'px', display: '12.00 px' });
  assert.deepEqual(readProperty(data, 'font-weight'), { ok: true, value: 600, unit: 'number', display: '600' });
  assert.deepEqual(readProperty(data, 'color'), { ok: true, value: '#2563eb', unit: 'color', display: '#2563eb' });
  assert.deepEqual(readProperty(data, 'background-color'), { ok: true, value: '#ffffff', unit: 'color', display: '#ffffff' });
});

test('reports values it cannot measure instead of guessing', () => {
  const normalLineHeight = readProperty(snapshot({ lineHeight: 'normal' }), 'line-height');
  assert.equal(normalLineHeight.ok, false);
  assert.equal(normalLineHeight.code, 'line-height-normal');

  const transparent = readProperty(snapshot({ backgroundColor: 'rgba(0, 0, 0, 0)' }), 'background-color');
  assert.equal(transparent.ok, false);
  assert.equal(transparent.code, 'transparent');

  // The browser reports a numeric weight; a keyword that reaches the registry is reported
  // as not measurable rather than silently coerced.
  const keyword = readProperty(snapshot({ fontWeight: 'bold' }), 'font-weight');
  assert.equal(keyword.ok, false);
  assert.equal(keyword.code, 'not-measurable');
  assert.equal(readProperty(snapshot({ fontWeight: '700' }), 'font-weight').value, 700);

  const garbage = readProperty(snapshot({ fontSize: 'auto' }), 'font-size');
  assert.equal(garbage.ok, false);
});

test('normalises colours and compares them by channel distance', () => {
  assert.deepEqual(parseColor('rgb(37, 99, 235)'), { hex: '#2563eb' });
  assert.deepEqual(parseColor('rgba(37, 99, 235, 0.5)'), { hex: '#2563eb' });
  assert.deepEqual(parseColor('rgba(0, 0, 0, 0)'), { transparent: true });
  assert.deepEqual(parseColor('#ABCDEF'), { hex: '#abcdef' });

  assert.deepEqual(compareValues('color', '#2563eb', '#2563eb', 0), { delta: 0, withinTolerance: true });
  const close = compareValues('color', '#2563eb', '#2563ec', 0);
  assert.equal(close.delta, 1);
  assert.equal(close.withinTolerance, false);
  assert.equal(compareValues('color', '#2563eb', '#2563ec', 1).withinTolerance, true);
});

test('pixel comparison honours tolerance and reports the delta', () => {
  assert.deepEqual(compareValues('height', 38, 40, 0), { delta: -2, withinTolerance: false });
  assert.equal(compareValues('height', 39.5, 40, 0.5).withinTolerance, true);
  assert.equal(compareValues('height', 41, 40, 0).delta, 1);
  assert.equal(compareValues('font-weight', 600, 600, 0).withinTolerance, true);
});

test('rendered geometry is rounded to two decimals before comparison', () => {
  // Binary noise from layout maths must never reach the comparator.
  const noisy = readProperty({
    rect: { x: 0, y: 0, width: 320.00000000000006, height: 39.99999999999999 },
    documentRect: { x: 0, y: 0, width: 320.00000000000006, height: 39.99999999999999 },
    viewport: { width: 1280, height: 800 },
    hidden: null,
    computed: {},
  }, 'height');
  assert.equal(noisy.ok, true);
  assert.equal(noisy.value, 40);
  assert.deepEqual(compareValues('height', noisy.value, 40, 0), { delta: 0, withinTolerance: true });
});
