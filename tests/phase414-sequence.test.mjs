import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildSequence, normalizeRecords, subjectKey, continuityKey, checkpointOf, resolveCheckpoint,
  progressOf, describeSequence, SCOPE_LABELS,
} from '../studio/public/lib/sequence.js';

/**
 * Phase 4.1.4 / work packages D + E — sequences and cross-viewport ordering.
 *
 * Pure tests: the sequence is what the director walks, so its ordering, its denominator and its
 * checkpoints have to be exact before any pixel is drawn.
 */

const viewports = ['mobile', 'tablet', 'desktop'];

function record(overrides = {}) {
  return {
    viewportId: 'mobile',
    selector: '#card-basic',
    property: 'border-top-left-radius',
    componentId: 'card',
    component: 'Card',
    status: 'fail',
    findingId: 'f_1',
    causeId: 'c_1',
    eventIndex: 10,
    ...overrides,
  };
}

const records = [
  record({ eventIndex: 10 }),
  record({ viewportId: 'tablet', eventIndex: 40 }),
  record({ viewportId: 'desktop', eventIndex: 70 }),
  record({ selector: '#basic-cta', property: 'height', componentId: 'button', component: 'Button', findingId: 'f_2', causeId: 'c_2', eventIndex: 12 }),
  record({ viewportId: 'tablet', selector: '#basic-cta', property: 'height', componentId: 'button', component: 'Button', findingId: 'f_2', causeId: 'c_2', eventIndex: 42 }),
  record({ viewportId: 'desktop', selector: '#basic-cta', property: 'height', componentId: 'button', component: 'Button', findingId: 'f_2', causeId: 'c_2', eventIndex: 72 }),
  record({ selector: '#terms', property: 'width', componentId: 'checkbox', component: 'Checkbox', findingId: 'f_3', causeId: 'c_1', eventIndex: 14 }),
  record({ selector: '#footer-link', property: 'color', unit: 'color', componentId: 'link', component: 'Link', findingId: 'f_4', causeId: null, eventIndex: 16 }),
  // A passing check: no finding, but still a recorded inspection.
  record({ selector: '#hero-note', property: 'font-size', componentId: 'prose', component: 'Prose', status: 'pass', findingId: null, causeId: null, eventIndex: 18 }),
];

test('a subject key is stable across rebuilds and unique per viewport', () => {
  const a = subjectKey({ viewportId: 'mobile', selector: '#x', property: 'width' });
  const b = subjectKey({ viewportId: 'mobile', selector: '#x', property: 'width' });
  const c = subjectKey({ viewportId: 'tablet', selector: '#x', property: 'width' });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(continuityKey({ selector: '#x', property: 'width' }), '#x\u0000width');
});

test('the whole run orders the same element and property across viewports first', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'run' });
  // Only failing checks are findings; the passing check is not part of the run sequence.
  assert.equal(sequence.total, 8);
  const order = sequence.subjects.map((subject) => `${subject.selector}|${subject.property}|${subject.viewportId}`);
  assert.deepEqual(order.slice(0, 3), [
    '#card-basic|border-top-left-radius|mobile',
    '#card-basic|border-top-left-radius|tablet',
    '#card-basic|border-top-left-radius|desktop',
  ]);
  assert.deepEqual(order.slice(3, 6), [
    '#basic-cta|height|mobile',
    '#basic-cta|height|tablet',
    '#basic-cta|height|desktop',
  ]);
  assert.equal(sequence.subjects[0].viewportPosition, 1);
  assert.equal(sequence.subjects[1].viewportPosition, 2);
  assert.equal(sequence.subjects[2].viewportPosition, 3);
  assert.equal(sequence.subjects[0].viewportCount, 3);
});

test('a group with one viewport reports a single viewport position', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'run' });
  const single = sequence.subjects.find((subject) => subject.property === 'color');
  assert.equal(single.viewportCount, 1);
  assert.equal(single.viewportPosition, 1);
});

test('the denominator is the selected sequence, never the whole recording', () => {
  const component = buildSequence({ records, viewportOrder: viewports, scope: 'component', focus: { componentId: 'button' } });
  assert.equal(component.total, 3);
  const cause = buildSequence({ records, viewportOrder: viewports, scope: 'cause', focus: { causeId: 'c_1' } });
  assert.equal(cause.total, 4, 'card radius ×3 plus the checkbox width');
  assert.equal(cause.summary.failures, 4);
});

test('a single finding scope is exactly one subject, wherever it sits in the run', () => {
  const sequence = buildSequence({
    records, viewportOrder: viewports, scope: 'finding',
    focus: { viewportId: 'tablet', selector: '#basic-cta', property: 'height' },
  });
  assert.equal(sequence.total, 1);
  assert.equal(sequence.subjects[0].viewportId, 'tablet');
  assert.equal(sequence.subjects[0].findingId, 'f_2');
});

test('a passing check can be the subject of its own inspection', () => {
  const sequence = buildSequence({
    records, viewportOrder: viewports, scope: 'finding',
    focus: { viewportId: 'mobile', selector: '#hero-note', property: 'font-size' },
  });
  assert.equal(sequence.total, 1);
  assert.equal(sequence.subjects[0].status, 'pass');
  assert.equal(sequence.subjects[0].findingId, null);
});

test('a scope with no recorded subject is empty, not fabricated', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'cause', focus: { causeId: 'c_missing' } });
  assert.equal(sequence.total, 0);
  assert.deepEqual(sequence.subjects, []);
  assert.equal(describeSequence(sequence), '0 inspections · 0 elements · 0 viewports');
});

test('duplicate records collapse to one subject per key', () => {
  const sequence = buildSequence({ records: [...records, record({ eventIndex: 10 })], viewportOrder: viewports, scope: 'run' });
  const keys = sequence.subjects.map((subject) => subject.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(sequence.total, 8);
});

test('a checkpoint survives a rebuild and lands on the same recorded subject', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'run' });
  const checkpoint = checkpointOf(sequence, 4, 3);
  assert.equal(checkpoint.subjectIndex, 4);
  assert.equal(checkpoint.beatIndex, 3);
  assert.equal(checkpoint.subjectKey, sequence.subjects[4].key);

  // Rebuild with the viewports in a different order — the key, not the index, wins.
  const rebuilt = buildSequence({ records, viewportOrder: ['desktop', 'tablet', 'mobile'], scope: 'run' });
  const resolved = resolveCheckpoint(rebuilt, checkpoint);
  assert.equal(rebuilt.subjects[resolved.subjectIndex].key, checkpoint.subjectKey);
});

test('a checkpoint from a shorter sequence is clamped, not thrown away', () => {
  const short = buildSequence({ records, viewportOrder: viewports, scope: 'finding', focus: { viewportId: 'desktop', selector: '#card-basic', property: 'border-top-left-radius' } });
  const resolved = resolveCheckpoint(short, { subjectKey: 'gone', subjectIndex: 9, beatIndex: 99 });
  assert.equal(resolved.subjectIndex, 0);
  assert.equal(resolved.beatIndex, 6, 'clamped to the default seven-beat subject, not to zero');

  // With the subject's real beat count, a five-beat subject clamps to four.
  const counts = new Map([[short.subjects[0].key, 5]]);
  const clamped = resolveCheckpoint(short, { subjectKey: 'gone', subjectIndex: 9, beatIndex: 99 }, counts);
  assert.equal(clamped.beatIndex, 4);
});

test('presentation progress counts subjects and beats, never a fabricated percentage', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'run' });
  const first = progressOf({ sequence, subjectIndex: 0, beatIndex: 0, beatCount: 7 });
  assert.deepEqual([first.subject, first.total, first.beat, first.beats], [1, 8, 1, 7]);
  const last = progressOf({ sequence, subjectIndex: 7, beatIndex: 6, beatCount: 7 });
  assert.equal(last.ratio, 1);
  const middle = progressOf({ sequence, subjectIndex: 3, beatIndex: 3, beatCount: 7 });
  assert.ok(middle.ratio > 0.4 && middle.ratio < 0.6, `ratio ${middle.ratio}`);
});

test('normalizeRecords reads the recorded model without inventing anything', () => {
  const checksByViewport = new Map([
    ['mobile', [
      { selector: '#card-basic', property: 'border-top-left-radius', status: 'fail', componentId: 'card', ruleId: 'card.radius', unit: 'px' },
      { selector: '#hero-note', property: 'font-size', status: 'pass', componentId: 'prose', ruleId: 'prose.font', unit: 'px' },
    ]],
  ]);
  const findingsByViewport = new Map([
    ['mobile', new Map([['#card-basic\u0000border-top-left-radius', { id: 'f_1', causeId: 'c_1', delta: -2 }]])],
  ]);
  const eventIndexByKey = new Map([['mobile\u0000#card-basic\u0000border-top-left-radius', 21]]);
  const normalized = normalizeRecords({ viewports: ['mobile'], checksByViewport, findingsByViewport, eventIndexByKey });
  assert.equal(normalized.length, 2);
  const failing = normalized.find((entry) => entry.property === 'border-top-left-radius');
  assert.equal(failing.findingId, 'f_1');
  assert.equal(failing.causeId, 'c_1');
  assert.equal(failing.delta, -2);
  assert.equal(failing.eventIndex, 21);
  const passing = normalized.find((entry) => entry.property === 'font-size');
  assert.equal(passing.findingId, null, 'a passing check has no finding');
  assert.equal(passing.status, 'pass');
});

test('scope labels are the ones the interface shows', () => {
  assert.deepEqual(Object.keys(SCOPE_LABELS).sort(), ['cause', 'component', 'finding', 'run']);
  assert.equal(SCOPE_LABELS.run, 'Whole run');
});

test('sequence descriptions state the real coverage', () => {
  const sequence = buildSequence({ records, viewportOrder: viewports, scope: 'run' });
  assert.match(describeSequence(sequence), /^8 inspections · 4 elements · 3 viewports$/);
});
