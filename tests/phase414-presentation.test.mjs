import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  BEAT_KINDS, PROPERTY_GROUPS, groupOf, cornerOf, sideOf, familyFor, describeCheck,
  buildBeats, illustrate, valuesFor, verdictFor, formatValue, formatDelta,
} from '../studio/public/lib/presentation.js';

/**
 * Phase 4.1.4 / work packages A + B + G — the presentation contract.
 *
 * These tests are pure: no browser, no server. They pin the contract every renderer family has to
 * satisfy, and they are the first line of defence for disclosure: a beat may not carry a value the
 * later beat is supposed to reveal.
 */

const element = { rect: { x: 16, y: 313, width: 343, height: 162 } };

function failCheck(overrides = {}) {
  return {
    viewportId: 'mobile',
    selector: '#card-basic',
    property: 'border-top-left-radius',
    unit: 'px',
    source: 'computed',
    status: 'fail',
    actual: { value: 10 },
    expected: { value: 12 },
    elementRect: element.rect,
    ...overrides,
  };
}

function failingCause() {
  return {
    id: 'c_test',
    kind: 'declared',
    attribution: 'verified',
    explanation: 'border-top-left-radius is 10px because of a declaration.',
    declaration: {
      file: '/workshop.css', line: 90, column: 5, selector: '.card',
      text: 'border-radius: var(--radius-card);', specificity: [0, 1, 0], layer: 'base',
    },
    affected: [{ viewportId: 'mobile', selector: '#card-basic', property: 'border-top-left-radius', measured: 10 }],
    counterfactual: { attempted: true, confirmed: true, before: 10, after: 12 },
  };
}

test('the presentation groups mirror the engine property registry', async () => {
  const source = await readFile('src/properties.ts', 'utf8');
  const found = new Map();
  for (const match of source.matchAll(/define\('([a-z-]+)',\s*'[^']*',\s*'([a-z]+)'/g)) {
    found.set(match[1], match[2]);
  }
  assert.ok(found.size >= 20, `the registry should expose its properties, found ${found.size}`);
  const ours = new Map(Object.entries(PROPERTY_GROUPS));
  assert.deepEqual([...ours.keys()].sort(), [...found.keys()].sort(),
    'the client must not carry its own property list');
  for (const [property, group] of found) {
    assert.equal(ours.get(property), group, `${property} must keep the engine's group`);
  }
});

test('every registered property resolves to a renderer family', () => {
  const expected = {
    'border-top-left-radius': 'radius',
    width: 'geometry',
    height: 'geometry',
    'padding-left': 'geometry'.replace('geometry', 'box'),
    'margin-top': 'box',
    color: 'color',
    'background-color': 'color',
    'border-top-width': 'text',
    'font-size': 'text',
    'line-height': 'text',
    'font-weight': 'text',
  };
  for (const [property, family] of Object.entries(expected)) {
    assert.equal(groupOf(property), PROPERTY_GROUPS[property]);
    assert.equal(familyFor(property).id, family, `${property} → ${family}`);
  }
});

test('corner and side helpers read the property they are given', () => {
  assert.deepEqual(cornerOf('border-top-left-radius'), { vertical: 'top', horizontal: 'left' });
  assert.deepEqual(cornerOf('border-bottom-right-radius'), { vertical: 'bottom', horizontal: 'right' });
  assert.equal(cornerOf('padding-left'), null);
  assert.deepEqual(sideOf('padding-left'), { family: 'padding', side: 'left' });
  assert.deepEqual(sideOf('border-top-width'), { family: 'border', side: 'top' });
});

test('a failing check is described with all of its recorded fields', () => {
  const descriptor = describeCheck({ check: failCheck(), finding: { id: 'f_1', status: 'fail', delta: -2 }, cause: failingCause() });
  assert.equal(descriptor.property, 'border-top-left-radius');
  assert.equal(descriptor.group, 'radius');
  assert.equal(descriptor.familyId, 'radius');
  assert.equal(descriptor.status, 'fail');
  assert.equal(descriptor.isFailure, true);
  assert.equal(descriptor.tone, 'fail');
  assert.equal(descriptor.measured, 10);
  assert.equal(descriptor.expected, 12);
  assert.equal(descriptor.delta, -2);
  assert.equal(descriptor.hasCause, true);
  assert.equal(descriptor.hasCounterfactual, true);
  assert.equal(descriptor.reason, null);
});

test('a passing check is not a failure and claims neither cause nor counterfactual', () => {
  const descriptor = describeCheck({
    check: failCheck({ status: 'pass', actual: { value: 12 }, expected: { value: 12 } }),
    finding: null,
    cause: failingCause(),
  });
  assert.equal(descriptor.isPass, true);
  assert.equal(descriptor.isFailure, false);
  assert.equal(descriptor.tone, 'pass');
  assert.equal(descriptor.delta, 0);
  assert.equal(descriptor.hasCause, false, 'a passing check must not borrow a failing cause');
  assert.equal(descriptor.hasCounterfactual, false);
});

test('unsupported and ambiguous checks stay distinct and are never coloured as failures', () => {
  const unsupported = describeCheck({ check: failCheck({ status: 'unsupported', actual: { value: null }, expected: { value: 24 } }) });
  assert.equal(unsupported.isUnsupported, true);
  assert.equal(unsupported.isFailure, false);
  assert.equal(unsupported.tone, 'neutral');
  assert.match(unsupported.reason ?? unsupported.reasons.join(' '), /could not measure|no recorded/);

  const ambiguous = describeCheck({ check: failCheck({ status: 'ambiguous' }) });
  assert.equal(ambiguous.isAmbiguous, true);
  assert.equal(ambiguous.tone, 'neutral');
  assert.match(ambiguous.reasons.join(' '), /ambiguous/);
});

test('a beat never carries a value — disclosure lives in the illustration', () => {
  const descriptor = describeCheck({ check: failCheck(), finding: { id: 'f_1', delta: -2 }, cause: failingCause() });
  const beats = buildBeats({ subject: { descriptor, property: 'border-top-left-radius', selector: '#card-basic', viewportId: 'mobile' }, viewportLabel: 'Mobile', component: 'Card' });
  assert.equal(beats.length, 7);
  assert.deepEqual(beats.map((beat) => beat.kind), BEAT_KINDS);
  for (const beat of beats) {
    const text = `${beat.title} ${beat.detail ?? ''}`;
    assert.equal(/10\s*px|12\s*px|-2|-−2/.test(text), false, `${beat.kind} must not carry a recorded value: ${text}`);
  }
  // Attribution is only allowed from the diagnose beat onward.
  for (const beat of beats.filter((entry) => ['observe', 'acquire', 'measure', 'compare'].includes(entry.kind))) {
    assert.equal(/declaration|workshop\.css|cause/i.test(`${beat.title} ${beat.detail ?? ''}`), false,
      `${beat.kind} must not reveal the attribution`);
  }
});

test('a passing check has no diagnose or verify beat', () => {
  const descriptor = describeCheck({ check: failCheck({ status: 'pass', actual: { value: 12 } }) });
  const beats = buildBeats({ subject: { descriptor, property: 'border-top-left-radius', selector: '#card-basic', viewportId: 'mobile' } });
  assert.deepEqual(beats.map((beat) => beat.kind), ['observe', 'acquire', 'measure', 'compare', 'continue']);
});

test('an unsupported check gets an explicit "nothing is claimed" beat instead of a diagnosis', () => {
  const descriptor = describeCheck({ check: failCheck({ status: 'unsupported', actual: { value: null } }) });
  const beats = buildBeats({ subject: { descriptor, property: 'border-top-left-radius', selector: '#x', viewportId: 'mobile' } });
  const diagnose = beats.find((beat) => beat.kind === 'diagnose');
  assert.ok(diagnose);
  assert.match(diagnose.detail, /could not measure|no recorded/i);
  assert.equal(beats.some((beat) => beat.kind === 'verify'), false);
});

test('a failing check without a counterfactual still gets diagnose but no verify', () => {
  const cause = failingCause();
  delete cause.counterfactual;
  const descriptor = describeCheck({ check: failCheck(), finding: { id: 'f_1', delta: -2 }, cause });
  const beats = buildBeats({ subject: { descriptor, property: 'border-top-left-radius', selector: '#card-basic', viewportId: 'mobile' } });
  assert.deepEqual(beats.map((beat) => beat.kind),
    ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'continue']);
});

test('the radius family draws one curve at measure and two at compare, on one scale', () => {
  const descriptor = describeCheck({ check: failCheck(), finding: { id: 'f_1', delta: -2 }, cause: failingCause() });
  const subject = { descriptor, property: 'border-top-left-radius', selector: '#card-basic', viewportId: 'mobile', element };
  const measure = illustrate({ subject, kind: 'measure' });
  const compare = illustrate({ subject, kind: 'compare' });
  assert.equal(measure.family, 'radius');
  assert.equal((measure.svg.body.match(/lens__arc--measured/g) ?? []).length, 1);
  assert.equal((measure.svg.body.match(/lens__arc--expected/g) ?? []).length, 0);
  assert.equal((compare.svg.body.match(/lens__arc--expected/g) ?? []).length, 1);
  assert.match(compare.caption, /not a screenshot/i);
  assert.match(compare.svg.aria, /schematic/i);
  // Both curves are drawn with the same radius scale: the drawn radii keep the recorded ratio.
  const radii = [...compare.svg.body.matchAll(/A ([\d.]+) /g)].map((match) => Number(match[1]));
  assert.equal(radii.length, 2);
  const ratio = Math.min(...radii) / Math.max(...radii);
  assert.ok(Math.abs(ratio - 10 / 12) < 0.02, `drawn ratio ${ratio.toFixed(3)} must equal 10/12`);
});

test('the geometry family draws a shared-scale dimension for width and height', () => {
  for (const property of ['width', 'height']) {
    const descriptor = describeCheck({
      check: failCheck({ property, actual: { value: 36 }, expected: { value: 40 }, status: 'fail' }),
      finding: { id: 'f_2', status: 'fail', delta: -4 },
    });
    const art = illustrate({ subject: { descriptor, property, element, viewportId: 'mobile' }, kind: 'compare' });
    assert.equal(art.family, 'geometry');
    assert.equal((art.svg.body.match(/class="lens__bar--measured"/g) ?? []).length, 1);
    assert.equal((art.svg.body.match(/class="lens__bar--expected"/g) ?? []).length, 1);
    assert.match(art.caption, /not a screenshot/i);
  }
});

test('the box family draws the affected edge, and says the padding box is not captured', () => {
  const descriptor = describeCheck({
    check: failCheck({ property: 'padding-left', actual: { value: 16 }, expected: { value: 20 } }),
    finding: { id: 'f_3', status: 'fail', delta: -4 },
  });
  const art = illustrate({ subject: { descriptor, property: 'padding-left', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(art.family, 'box');
  assert.equal((art.svg.body.match(/class="lens__band--measured"/g) ?? []).length, 1);
  assert.equal((art.svg.body.match(/class="lens__band--expected"/g) ?? []).length, 1);
  assert.match(art.caption, /padding box itself is not captured/i);
});

test('the colour family draws swatches and makes no contrast claim', () => {
  const descriptor = describeCheck({
    check: failCheck({ property: 'color', unit: 'color', actual: { value: '#7c3aed' }, expected: { value: '#2563eb' } }),
    finding: { id: 'f_4', status: 'fail', delta: 55 },
  });
  const measure = illustrate({ subject: { descriptor, property: 'color', element, viewportId: 'mobile' }, kind: 'measure' });
  const compare = illustrate({ subject: { descriptor, property: 'color', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(measure.family, 'color');
  assert.equal((measure.svg.body.match(/class="lens__swatch--measured"/g) ?? []).length, 1);
  assert.equal((measure.svg.body.match(/lens__swatch--expected/g) ?? []).length, 0);
  assert.equal((compare.svg.body.match(/lens__swatch--expected"/g) ?? []).length, 1);
  assert.match(compare.caption, /no contrast|not a/i);
});

test('a property without recorded geometry falls back to text with a stated reason', () => {
  const descriptor = describeCheck({
    check: failCheck({ property: 'font-size', actual: { value: 15 }, expected: { value: 16 } }),
    finding: { id: 'f_5', status: 'fail', delta: -1 },
  });
  const art = illustrate({ subject: { descriptor, property: 'font-size', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(art.family, 'text');
  assert.equal(art.svg, null);
  assert.ok(art.reason && art.reason.length > 0, 'the fallback must say why it is a fallback');
});

test('values are withheld until compare, and the verdict never precedes it', () => {
  const descriptor = describeCheck({ check: failCheck(), finding: { id: 'f_1', delta: -2 }, cause: failingCause() });
  for (const kind of ['observe', 'acquire', 'measure']) {
    const rows = valuesFor({ descriptor, kind });
    assert.equal(rows.length, 1, `${kind} shows the measurement only`);
    assert.equal(rows.some((row) => /expected/i.test(row.label)), false, `${kind} must not name the rule`);
    assert.equal(verdictFor({ descriptor, kind }), null, `${kind} has no verdict`);
  }
  const compare = valuesFor({ descriptor, kind: 'compare' });
  assert.equal(compare.length, 2);
  assert.deepEqual(compare.map((row) => row.label), ['measured', 'expected']);
  const verdict = verdictFor({ descriptor, kind: 'compare' });
  assert.equal(verdict.tone, 'mismatch');
  assert.match(verdict.text, /−2 px/);
});

test('a passing comparison says so instead of inventing a mismatch', () => {
  const descriptor = describeCheck({ check: failCheck({ status: 'pass', actual: { value: 12 } }) });
  const verdict = verdictFor({ descriptor, kind: 'compare' });
  assert.equal(verdict.tone, 'ok');
  assert.match(verdict.text, /matches the rule/);
});

test('value formatting keeps units truthful', () => {
  assert.equal(formatValue(10, 'px'), '10 px');
  assert.equal(formatValue(10.456, 'px'), '10.46 px');
  assert.equal(formatValue('#7c3aed', 'color'), '#7c3aed');
  assert.equal(formatValue(null, 'px'), '—');
  assert.equal(formatDelta(-2, 'px'), '−2 px');
  assert.equal(formatDelta(2.5, 'px'), '+2.5 px');
  assert.equal(formatDelta(0, 'px'), '±0 px');
});

// ------------------------------------------------------------------ negative controls
//
// These are the checks on the checks. Each one asserts that the contract *fails closed*: a
// regression that drew the wrong family, invented geometry it did not have, or revealed a value
// early is caught here rather than in a screenshot nobody looks at.

test('negative control: a colour subject is never drawn as corner geometry', () => {
  const descriptor = describeCheck({
    check: failCheck({ property: 'color', unit: 'color', actual: { value: '#7c3aed' }, expected: { value: '#2563eb' } }),
  });
  const art = illustrate({ subject: { descriptor, property: 'color', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(art.family, 'color');
  assert.equal(/lens__arc|lens__bar|lens__band/.test(art.svg.body), false,
    'a renderer regression that reused the radius geometry would be caught here');
  assert.match(art.svg.body, /lens__swatch/);

  // ...and the radius family is not accidentally generic either.
  const radius = describeCheck({ check: failCheck(), finding: { id: 'f', delta: -2 } });
  const radiusArt = illustrate({ subject: { descriptor: radius, property: 'border-top-left-radius', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(/lens__swatch|lens__bar|lens__band/.test(radiusArt.svg.body), false);
});

test('negative control: without the recorded geometry the contract draws nothing and says why', () => {
  const descriptor = describeCheck({ check: failCheck({ elementRect: null }), finding: { id: 'f', delta: -2 }, element: null });
  assert.ok(descriptor.reasons.includes('no recorded element box'));
  assert.equal(descriptor.elementRect, null);
  const art = illustrate({ subject: { descriptor, property: 'border-top-left-radius', element: null, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(art.svg, null, 'an illustration without its recorded box would be an invention');
  assert.ok(art.reason && /element box/i.test(art.reason));
});

test('negative control: a missing expected value cannot be illustrated as a comparison', () => {
  const descriptor = describeCheck({
    check: failCheck({ status: 'unsupported', expected: null }),
    element,
  });
  assert.ok(descriptor.reasons.includes('no recorded expected value'));
  const art = illustrate({ subject: { descriptor, property: 'border-top-left-radius', element, viewportId: 'mobile' }, kind: 'compare' });
  assert.equal(art.svg, null);
  assert.ok(art.reason);
});

test('negative control: the drawn comparison tracks the recorded values, not a constant', () => {
  const draw = (measured, expected) => {
    const descriptor = describeCheck({
      check: failCheck({ actual: { value: measured }, expected: { value: expected } }),
      finding: { id: 'f', delta: measured - expected },
      element,
    });
    return illustrate({ subject: { descriptor, property: 'border-top-left-radius', element, viewportId: 'mobile' }, kind: 'compare' });
  };
  const radii = (art) => [...art.svg.body.matchAll(/A ([\d.]+) /g)].map((match) => Number(match[1]));
  const small = radii(draw(6, 24));
  const large = radii(draw(24, 6));
  assert.ok(Math.abs(Math.min(...small) / Math.max(...small) - 6 / 24) < 0.02);
  assert.ok(Math.abs(Math.min(...large) / Math.max(...large) - 6 / 24) < 0.02);
  // Swapping which value is measured swaps which curve is the outer one.
  assert.notDeepEqual(small, large);
});

test('negative control: a measure beat cannot see the rule even when it is recorded', () => {
  const descriptor = describeCheck({
    check: failCheck(),
    finding: { id: 'f', delta: -2 },
    cause: failingCause(),
    element,
  });
  const subject = { descriptor, property: 'border-top-left-radius', element, viewportId: 'mobile' };
  const measure = illustrate({ subject, kind: 'measure' });
  // The expectation is recorded but is not on screen before compare — neither as text nor as a
  // second curve whose size would reveal it.
  assert.equal((measure.svg.body.match(/lens__arc--/g) ?? []).length, 1);
  assert.equal(JSON.stringify(valuesFor({ descriptor, kind: 'measure' })).includes('12'), false);
  assert.equal(verdictFor({ descriptor, kind: 'measure' }), null);
  assert.equal(JSON.stringify(measure).includes('12 px'), false);
});

test('negative control: no family scales its measure drawing by the withheld rule', () => {
  // The geometry family draws proportional bars, so a scale fitted to the expectation would put the
  // expectation's size on screen as the length of the measured bar.
  const barLength = (art) => {
    const match = art.svg.body.match(/class="lens__bar--measured"><line class="lens__bar--measured-line" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)"/);
    return match ? Math.abs(Number(match[3]) - Number(match[1])) : null;
  };
  const draw = (measured, expected, kind) => {
    const descriptor = describeCheck({
      check: failCheck({ property: 'width', actual: { value: measured }, expected: { value: expected } }),
      finding: { id: 'f', delta: measured - expected },
      element,
    });
    return illustrate({ subject: { descriptor, property: 'width', element, viewportId: 'mobile' }, kind });
  };
  const smallExpectation = barLength(draw(40, 40, 'measure'));
  const hugeExpectation = barLength(draw(40, 400, 'measure'));
  assert.equal(smallExpectation, hugeExpectation,
    'the measured bar must be drawn at the same length whatever the rule says');
  const compared = barLength(draw(40, 400, 'compare'));
  assert.ok(compared < hugeExpectation, 'at compare the shared scale shrinks the measured bar');
  // The same rule holds for the radius family.
  const radiusArc = (art) => Number(art.svg.body.match(/lens__arc--measured" d="[^"]*A ([\d.]+) /)[1]);
  const radiusMeasure = (expected) => radiusArc(illustrate({
    subject: {
      descriptor: describeCheck({
        check: failCheck({ actual: { value: 10 }, expected: { value: expected } }),
        finding: { id: 'f', delta: 10 - expected },
        element,
      }),
      property: 'border-top-left-radius', element, viewportId: 'mobile',
    },
    kind: 'measure',
  }));
  assert.equal(radiusMeasure(12), radiusMeasure(120));
});
