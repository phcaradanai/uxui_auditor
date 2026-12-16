import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';

/**
 * Phase 4.1.5 / work packages D, E, F — the visual counterfactual in the guided verify beat.
 *
 * Measured in the running Studio against real runs:
 *   - the verify beat presents the original and the isolated experimental image, and never claims
 *     the correction was applied;
 *   - original / experimental / side-by-side / divider modes work, including keyboard operation;
 *   - experimental images are not revealed before the verify beat;
 *   - a failed experiment (not-achieved) and a geometry-growth experiment (not pixel-aligned) are
 *     labelled honestly;
 *   - the grouped cause states its representative scope and affected count;
 *   - manual inspection and reduced-motion contexts keep the same behaviour.
 */

const PORT = 4483;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
let child = null;
let runsDir = null;
let browser = null;
let page = null;
let workshopRunId = null;

async function waitForHealth(base, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* not up */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`studio at ${base} did not become healthy`);
}

async function runFixture(target, label) {
  await target.goto(BASE, { waitUntil: 'networkidle' });
  // A reload opens the latest recording on the Inspect tab; the fixture picker lives on Run.
  await target.locator('.rail__tabs button[data-tab="run"]').click();
  const previousRun = await target.evaluate(() => window.__studio.state.runId);
  await target.locator('.fixture', { hasText: label }).click();
  await target.locator('#btn-run').click();
  await target.waitForFunction(
    (previous) => {
      const state = window.__studio.state;
      return state.runId && state.runId !== previous && state.report
        && ['RECORDED', 'FAILED'].includes(document.querySelector('#mode-badge').textContent)
        && document.querySelectorAll('.finding-row').length > 0;
    },
    previousRun,
    { timeout: 240_000 },
  );
  await target.waitForTimeout(1600);
}

/** Start a paused journey on one recorded check and go to one beat. */
const goToVerify = (target, selector, property, beat = 5) => target.evaluate(({ sel, prop, beatIndex }) => {
  const studio = window.__studio;
  const state = studio.state;
  studio.seek(state.events.length - 1);
  const finding = state.report.findings.find((entry) => entry.selector === sel && entry.property === prop);
  if (!finding) return { ok: false, reason: 'no finding' };
  studio.activateFinding(finding, finding.viewportId);
  state.activeViewportId = finding.viewportId;
  state.selectedKey = sel;
  state.selectedProperty = prop;
  state.focusKey = sel;
  state.stepFocus = false;
  studio.renderAll();
  const ok = studio.startJourney();
  studio.pause();
  if (!ok) return { ok: false };
  studio.goToBeat(beatIndex);
  return { ok: true, kinds: state.beats.map((entry) => entry.kind), beat: state.beat, kind: studio.contextBeat()?.kind ?? null };
}, { sel: selector, prop: property, beatIndex: beat });

const readCounterfactual = (target) => target.evaluate(() => {
  const host = document.querySelector('.cf');
  const stage = host?.querySelector('.cf__stage');
  const text = (node) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const beforeImg = host?.querySelector('.cf__panel[data-role="before"] img');
  const afterImg = host?.querySelector('.cf__panel[data-role="after"] img');
  const region = document.querySelector('#context');
  const notes = [...(host?.querySelectorAll('.cf__note') ?? [])];
  return {
    exists: Boolean(host),
    inDrawer: Boolean(host?.closest('#diagnosis')),
    onStage: Boolean(document.querySelector('#stage .cf')),
    outcome: host?.dataset.outcome ?? null,
    aligned: host?.dataset.aligned ?? null,
    label: text(host?.querySelector('.cf__outcome')),
    values: [...(host?.querySelectorAll('.cf__value') ?? [])].map((node) => node.textContent.trim()),
    labels: [...(host?.querySelectorAll('.cf__label') ?? [])].map((node) => node.textContent.trim()),
    outcomeNote: text(host?.querySelector('.cf__outcome-note')),
    // Colour is part of the claim: a failed experiment's result must not be painted as a success.
    afterTone: host?.querySelector('.cf__value[data-tone="after"], .cf__value[data-tone="after-inconclusive"]')?.dataset?.tone ?? null,
    method: text(host?.querySelector('.cf__method')),
    scope: text(host?.querySelector('.cf__scope')),
    note: text(notes[notes.length - 1]),
    alignmentNote: text(host?.querySelector('[data-alignment="separate"], [data-alignment="numeric-only"]')),
    modes: [...(host?.querySelectorAll('[data-cf-mode]') ?? [])].map((button) => ({
      mode: button.dataset.cfMode, pressed: button.getAttribute('aria-pressed'), tag: button.tagName, type: button.getAttribute('type'),
    })),
    stageMode: stage?.dataset.mode ?? null,
    beforeSrc: beforeImg?.getAttribute('src') ?? null,
    afterSrc: afterImg?.getAttribute('src') ?? null,
    beforeAlt: beforeImg?.getAttribute('alt') ?? null,
    afterAlt: afterImg?.getAttribute('alt') ?? null,
    afterExperimental: afterImg?.getAttribute('data-experimental') ?? null,
    beforeNatural: beforeImg ? [beforeImg.naturalWidth, beforeImg.naturalHeight] : null,
    afterNatural: afterImg ? [afterImg.naturalWidth, afterImg.naturalHeight] : null,
    beforeCaption: text(host?.querySelector('.cf__panel[data-role="before"] figcaption')),
    afterCaption: text(host?.querySelector('.cf__panel[data-role="after"] figcaption')),
    stamp: text(host?.querySelector('.cf__stamp')),
    dividerCount: host?.querySelectorAll('.cf__divider').length ?? 0,
    slider: Boolean(host?.querySelector('#cf-divider')),
    region: text(region),
    proofCount: document.querySelectorAll('#context .proof').length,
  };
});

/** Pixel difference between two same-origin images, computed in the page. */
const imageDiff = (target, beforeSrc, afterSrc) => target.evaluate(async ({ a, b }) => {
  const load = async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  const left = await load(a);
  const right = await load(b);
  if (left.width !== right.width || left.height !== right.height) {
    return { sameSize: false, left: [left.width, left.height], right: [right.width, right.height] };
  }
  let changed = 0;
  let max = 0;
  for (let index = 0; index < left.data.length; index += 4) {
    const delta = Math.abs(left.data[index] - right.data[index])
      + Math.abs(left.data[index + 1] - right.data[index + 1])
      + Math.abs(left.data[index + 2] - right.data[index + 2]);
    if (delta > 8) changed += 1;
    if (delta > max) max = delta;
  }
  return { sameSize: true, changedShare: changed / (left.data.length / 4), max, size: [left.width, left.height] };
}, { a: beforeSrc, b: afterSrc });

before(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'studio-415-verify-'));
  child = spawn(process.execPath, ['studio/bin/studio.mjs', '--no-open', '--port', String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, STUDIO_RUNS: runsDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth(BASE);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await runFixture(page, 'Inspection workshop');
  workshopRunId = await page.evaluate(() => window.__studio.state.runId);
});

after(async () => {
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once('close', resolve);
      setTimeout(resolve, 3000);
    });
  }
  if (runsDir) await rm(runsDir, { recursive: true, force: true });
});

test('the verify beat presents the genuine before/after record, labelled as an isolated experiment', async () => {
  const started = await goToVerify(page, '#card-basic', 'border-top-left-radius');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.deepEqual(started.kinds, ['observe', 'acquire', 'measure', 'compare', 'diagnose', 'verify', 'continue']);
  assert.equal(started.kind, 'verify');
  await page.waitForFunction(() => {
    const after = document.querySelector('.cf__panel[data-role="after"] img');
    return after && after.complete && after.naturalWidth > 0;
  }, null, { timeout: 15_000 });
  const cf = await readCounterfactual(page);
  assert.equal(cf.exists, true);
  assert.equal(cf.inDrawer, true, 'the comparison lives in the reserved drawer surface');
  assert.equal(cf.onStage, false, 'no competing floating comparison on the evidence stage');
  assert.equal(cf.outcome, 'confirmed');
  assert.equal(cf.aligned, 'true');
  assert.equal(cf.label, 'verified · numeric + visual');
  assert.deepEqual(cf.values, ['10px', '12px', '12px']);
  assert.deepEqual(cf.labels, ['recorded', 'experimental result', 'expected']);
  assert.equal(cf.afterTone, 'after', 'a confirmed experimental result is shown in the pass colour');
  assert.match(cf.outcomeNote, /moved the measured value to the confirmed expectation/);
  assert.match(cf.method, /Replaced border-radius: var\(--radius-card\);/);
  assert.match(cf.method, /border-top-left-radius: 12px/);
  assert.match(cf.method, /isolated context/);
  // The experimental image is always marked as an experiment, never as an applied fix.
  assert.equal(cf.afterExperimental, 'true');
  assert.match(cf.afterAlt, /not applied/);
  assert.match(cf.afterCaption, /Experimental result/);
  assert.match(cf.afterCaption, /isolated context, not applied/);
  assert.match(cf.beforeCaption, /Original evidence/);
  assert.match(cf.stamp, /not applied/);
  assert.match(cf.note, /not modified/);
  assert.match(cf.note, /not applied/);
  assert.match(cf.note, /isolated experiment only/);
  // Representative scope of the grouped cause.
  assert.match(cf.scope, /Representative element #card-basic at Mobile/);
  assert.match(cf.scope, /9 findings share this cause; the other 8 were not independently re-tested/);
  // Real 2x artifacts, served from this run's supplemental directory.
  assert.ok(cf.beforeSrc.includes('/files/supplemental/counterfactual/'), cf.beforeSrc);
  assert.ok(cf.afterSrc.includes('/files/supplemental/counterfactual/'), cf.afterSrc);
  assert.notEqual(cf.beforeSrc, cf.afterSrc);
  assert.deepEqual(cf.beforeNatural, [750, 420]);
  assert.deepEqual(cf.afterNatural, [750, 420]);
  // All four view modes exist, including the divider, and the default is side by side.
  assert.deepEqual(cf.modes.map((entry) => entry.mode), ['before', 'after', 'side', 'divider']);
  assert.deepEqual(cf.modes.map((entry) => entry.pressed), ['false', 'false', 'true', 'false']);
  assert.deepEqual([...new Set(cf.modes.map((entry) => entry.tag))], ['BUTTON']);
  assert.deepEqual([...new Set(cf.modes.map((entry) => entry.type))], ['button']);
  assert.equal(cf.stageMode, 'side');
  assert.equal(cf.slider, true);
  // The pixels actually differ (the correction is visible, not a duplicated image).
  const pixels = await imageDiff(page, cf.beforeSrc, cf.afterSrc);
  assert.equal(pixels.sameSize, true);
  assert.ok(pixels.changedShare > 0.001, `before/after differ in ${(pixels.changedShare * 100).toFixed(2)}% of pixels`);
  // The declaration is shown once, and the canonical page remains reachable in the stage.
  assert.match(cf.region, /border-radius: var\(--radius-card\);/);
  assert.equal(cf.proofCount, 0, 'the numeric proof card is replaced by the richer visual record, not duplicated');
  assert.equal(await page.evaluate(() => {
    const rig = window.__studio.rigs.get('mobile');
    return Boolean(rig?.image?.getAttribute('src')?.includes('/files/'));
  }), true, 'the stage keeps showing the evidence page');
});

test('no experimental image is revealed before the verify beat', async () => {
  await goToVerify(page, '#card-basic', 'border-top-left-radius', 0);
  for (let beat = 0; beat <= 4; beat++) {
    const state = await page.evaluate((index) => {
      window.__studio.goToBeat(index);
      return {
        kind: window.__studio.contextBeat()?.kind ?? null,
        onStage: document.querySelectorAll('#stage .cf').length,
        inDrawer: document.querySelectorAll('#drawer-surface .cf').length,
        inContext: document.querySelectorAll('#context .cf').length,
        contextText: document.querySelector('#context')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        images: [...document.querySelectorAll('img[data-experimental="true"]')].map((img) => img.getAttribute('src')),
      };
    }, beat);
    assert.ok(!['verify', 'continue'].includes(state.kind), `beat ${beat} is ${state.kind}`);
    assert.equal(state.onStage, 0);
    assert.equal(state.inDrawer, 0, `beat ${state.kind}: no counterfactual images before verify`);
    assert.equal(state.images.length, 0, `beat ${state.kind}: no experimental image in the DOM`);
    if (state.kind === 'diagnose') {
      assert.match(state.contextText, /cause/i);
      assert.equal(/before|experimental/i.test(state.contextText), false,
        'the diagnose beat does not spend the visual counterfactual that verify reveals');
    }
  }
  await page.evaluate(() => window.__studio.goToBeat(5));
  const atVerify = await readCounterfactual(page);
  assert.equal(atVerify.exists, true);
  assert.ok(atVerify.afterSrc.includes('supplemental/counterfactual'));
});

test('original, experimental, side-by-side and divider modes work; the divider is interactive and keyboard operable', async () => {
  await goToVerify(page, '#card-basic', 'border-top-left-radius');
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0);

  const panelDisplays = () => page.evaluate(() => {
    const before = document.querySelector('.cf__panel[data-role="before"]');
    const after = document.querySelector('.cf__panel[data-role="after"]');
    const divider = document.querySelector('.cf__divider');
    const stage = document.querySelector('.cf__stage');
    return {
      mode: stage?.dataset.mode ?? null,
      before: before ? getComputedStyle(before).display : null,
      after: after ? getComputedStyle(after).display : null,
      dividerHidden: divider ? divider.hidden : null,
      dividerDisplay: divider ? getComputedStyle(divider).display : null,
      sliderDisplay: document.querySelector('.cf__slider') ? getComputedStyle(document.querySelector('.cf__slider')).display : null,
    };
  });

  // Original evidence only.
  await page.locator('[data-cf-mode="before"]').click();
  let view = await panelDisplays();
  assert.equal(view.mode, 'before');
  assert.notEqual(view.before, 'none');
  assert.equal(view.after, 'none');
  assert.equal(view.dividerHidden, true);
  assert.equal(await page.locator('[data-cf-mode="before"]').getAttribute('aria-pressed'), 'true');

  // Experimental result only.
  await page.locator('[data-cf-mode="after"]').click();
  view = await panelDisplays();
  assert.equal(view.mode, 'after');
  assert.equal(view.before, 'none');
  assert.notEqual(view.after, 'none');
  assert.equal(await page.locator('[data-cf-mode="after"]').getAttribute('aria-pressed'), 'true');

  // Side by side shows both.
  await page.locator('[data-cf-mode="side"]').click();
  view = await panelDisplays();
  assert.equal(view.mode, 'side');
  assert.notEqual(view.before, 'none');
  assert.notEqual(view.after, 'none');

  // Divider: both images stacked, after clipped by --cf-split, slider visible.
  await page.locator('[data-cf-mode="divider"]').click();
  view = await panelDisplays();
  assert.equal(view.mode, 'divider');
  assert.equal(view.before, 'none');
  assert.equal(view.after, 'none');
  assert.equal(view.dividerHidden, false);
  assert.notEqual(view.dividerDisplay, 'none');
  assert.notEqual(view.sliderDisplay, 'none');
  const divider = await page.evaluate(() => {
    const stage = document.querySelector('.cf__stage');
    const after = document.querySelector('.cf__divider .cf__after');
    const before = document.querySelector('.cf__divider img[data-role="before"]');
    return {
      split: stage.style.getPropertyValue('--cf-split'),
      clip: getComputedStyle(after).clipPath,
      afterSrc: after.getAttribute('src'),
      beforeSrc: before.getAttribute('src'),
      sameRaster: after.naturalWidth === before.naturalWidth && after.naturalHeight === before.naturalHeight,
      input: (() => { const i = document.querySelector('#cf-divider'); return i ? { min: i.min, max: i.max, value: i.value, type: i.type, aria: i.getAttribute('aria-label') } : null; })(),
      seamLeft: getComputedStyle(document.querySelector('.cf__seam')).left,
    };
  });
  assert.equal(divider.split, '50%');
  assert.match(divider.clip, /50%/);
  assert.ok(divider.afterSrc.includes('supplemental/counterfactual'));
  assert.ok(divider.beforeSrc.includes('supplemental/counterfactual'));
  assert.equal(divider.sameRaster, true, 'the divider is only offered for a pixel-aligned pair');
  assert.equal(divider.input.type, 'range');
  assert.equal(divider.input.min, '0');
  assert.equal(divider.input.max, '100');
  assert.ok(divider.input.aria.length > 0, 'the slider has an accessible name');

  // Pointer interaction: moving the slider updates the clip, the seam and the readout.
  await page.locator('#cf-divider').fill('30');
  await page.locator('#cf-divider').dispatchEvent('input');
  const moved = await page.evaluate(() => ({
    split: document.querySelector('.cf__stage').style.getPropertyValue('--cf-split'),
    clip: getComputedStyle(document.querySelector('.cf__divider .cf__after')).clipPath,
    seam: getComputedStyle(document.querySelector('.cf__seam')).left,
    readout: document.querySelector('.cf__split-value')?.textContent ?? null,
  }));
  assert.equal(moved.split, '30%');
  assert.match(moved.clip, /30%/);
  assert.notEqual(moved.seam, '50%');
  assert.match(moved.readout, /30% experimental/);

  // Keyboard: the slider is focusable and responds to arrow keys.
  await page.locator('#cf-divider').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const afterKeys = await page.evaluate(() => ({
    value: document.querySelector('#cf-divider')?.value ?? null,
    split: document.querySelector('.cf__stage').style.getPropertyValue('--cf-split'),
    active: document.activeElement?.id ?? null,
  }));
  assert.equal(afterKeys.active, 'cf-divider');
  assert.ok(Number(afterKeys.value) > 30, `ArrowRight moves the divider, value ${afterKeys.value}`);
  assert.equal(afterKeys.split, `${afterKeys.value}%`);
  await page.keyboard.press('Home');
  const atHome = await page.evaluate(() => ({
    value: document.querySelector('#cf-divider')?.value ?? null,
    split: document.querySelector('.cf__stage').style.getPropertyValue('--cf-split'),
  }));
  assert.equal(atHome.value, '0');
  assert.equal(atHome.split, '0%');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.querySelector('#cf-divider')?.value), '100');

  // Mode buttons are real focusable buttons: Enter activates them.
  await page.locator('[data-cf-mode="side"]').focus();
  await page.keyboard.press('Enter');
  const viaKeyboard = await panelDisplays();
  assert.equal(viaKeyboard.mode, 'side');
  assert.equal(viaKeyboard.after !== 'none', true);
  assert.equal(await page.evaluate(() => document.querySelector('.cf__divider')?.hidden), true);
});

test('the visual counterfactual survives pause/resume, beats, seek, replay and manual inspection', async () => {
  await goToVerify(page, '#card-basic', 'border-top-left-radius');
  const atVerify = await page.evaluate(() => ({
    exists: Boolean(document.querySelector('.cf')),
    beat: window.__studio.state.beat,
    playing: window.__studio.state.playing,
  }));
  assert.equal(atVerify.exists, true);
  assert.equal(atVerify.playing, false);

  // Resume then pause: the same beat and evidence stay on screen.
  await page.evaluate(async () => {
    window.__studio.stopJourney({ keepBeats: false });
    window.__studio.startJourney();
    window.__studio.pause();
    window.__studio.goToBeat(5);
  });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.cf'))), true);

  // continue: no counterfactual block on the completion beat.
  await page.evaluate(() => window.__studio.goToBeat(6));
  assert.equal(await page.evaluate(() => window.__studio.contextBeat()?.kind), 'continue');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.cf'))), false);

  // back to verify: the visual record returns.
  await page.evaluate(() => window.__studio.goToBeat(5));
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('.cf'))), true);

  // Leaving the journey and replaying chronologically: the visual record is not shown before its event.
  const replay = await page.evaluate(async () => {
    const studio = window.__studio;
    const state = studio.state;
    studio.seek(0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const early = document.querySelectorAll('#inspector .cf').length;
    studio.seek(state.events.length - 1);
    state.activeViewportId = 'mobile';
    state.selectedKey = '#card-basic';
    state.selectedProperty = 'border-top-left-radius';
    state.focusKey = '#card-basic';
    studio.renderAll();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const atEnd = document.querySelectorAll('#inspector .cf').length;
    const mode = document.querySelector('#inspector .cf__stage')?.dataset.mode ?? null;
    return { early, atEnd, mode, journey: state.beat };
  });
  assert.equal(replay.early, 0);
  assert.equal(replay.atEnd, 1, 'manual inspection shows the visual counterfactual when available');
  assert.equal(replay.journey, -1, 'seeking ends the guided session');
  // Mode controls work in the inspector too.
  await page.locator('#inspector [data-cf-mode="divider"]').click();
  assert.equal(await page.evaluate(() => document.querySelector('#inspector .cf__stage')?.dataset.mode), 'divider');
  assert.equal(await page.evaluate(() => document.querySelector('#inspector .cf__divider')?.hidden), false);
});

test('a failed experiment is shown truthfully as not-achieved with identical before/after images', { timeout: 300_000 }, async () => {
  await runFixture(page, 'Failed experiment');
  const started = await goToVerify(page, '#dup', 'height');
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(started.kind, 'verify');
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0, null, { timeout: 15_000 });
  const cf = await readCounterfactual(page);
  assert.equal(cf.exists, true);
  assert.equal(cf.outcome, 'not-achieved');
  assert.equal(cf.aligned, 'true');
  assert.equal(cf.label, 'did not reach the expected value');
  assert.deepEqual(cf.values, ['36px', '36px', '40px']);
  assert.equal(cf.afterTone, 'after-inconclusive',
    'a failed experiment\'s resulting value is not painted in the pass colour');
  assert.match(cf.outcomeNote, /was applied, but the value stayed at 36px instead of reaching 40px/);
  assert.match(cf.outcomeNote, /after image is what actually happened/);
  assert.match(cf.method, /Replaced height: 36px;/);
  assert.match(cf.method, /height: 40px/);
  assert.equal(cf.afterExperimental, 'true');
  assert.equal(cf.stamp.includes('not applied'), true);
  assert.match(cf.scope, /tested once/);
  // Images exist, are real files, and are honestly identical.
  assert.ok(cf.beforeSrc.includes('supplemental/counterfactual'));
  assert.ok(cf.afterSrc.includes('supplemental/counterfactual'));
  const pixels = await imageDiff(page, cf.beforeSrc, cf.afterSrc);
  assert.equal(pixels.sameSize, true);
  assert.equal(pixels.max, 0, 'a failed experiment does not fabricate a visual change');
  assert.equal(pixels.changedShare, 0);
  // The mode set still includes the divider because the pair shares one clip.
  assert.deepEqual(cf.modes.map((entry) => entry.mode), ['before', 'after', 'side', 'divider']);
  // The report agrees with the UI.
  const report = await page.evaluate(() => {
    const cause = window.__studio.state.report.causes.find((entry) => entry.property === 'height'
      && entry.affected?.some((item) => item.selector === '#dup'));
    return cause.counterfactual;
  });
  assert.equal(report.confirmed, false);
  assert.equal(report.before, '36px');
  assert.equal(report.after, '36px');
  assert.equal(report.expected, '40px');

  // The same page also carries one genuinely fixable defect: radius is confirmed.
  const radius = await goToVerify(page, '#dup', 'border-top-left-radius');
  assert.equal(radius.ok, true);
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0, null, { timeout: 15_000 });
  const confirmed = await readCounterfactual(page);
  assert.equal(confirmed.outcome, 'confirmed');
  assert.equal(confirmed.label, 'verified · numeric + visual');
  assert.deepEqual(confirmed.values, ['10px', '12px', '12px']);
  const changed = await imageDiff(page, confirmed.beforeSrc, confirmed.afterSrc);
  assert.ok(changed.changedShare > 0.001, 'the confirmed experiment really changes pixels');
});

test('an experiment whose geometry outgrows the clip is shown as two separate, non-aligned images', { timeout: 300_000 }, async () => {
  await runFixture(page, 'Geometry growth');
  const started = await goToVerify(page, '#grow', 'height');
  assert.equal(started.ok, true, JSON.stringify(started));
  await page.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0, null, { timeout: 15_000 });
  const cf = await readCounterfactual(page);
  assert.equal(cf.exists, true);
  assert.equal(cf.outcome, 'confirmed');
  assert.equal(cf.aligned, 'false');
  assert.deepEqual(cf.values, ['36px', '200px', '200px']);
  assert.match(cf.alignmentNote, /changed beyond the capture margin/);
  assert.match(cf.alignmentNote, /separate clips/);
  assert.match(cf.alignmentNote, /not pixel-aligned/);
  // No divider: the pair cannot be compared with one shared clip.
  assert.deepEqual(cf.modes.map((entry) => entry.mode), ['before', 'after', 'side']);
  assert.equal(cf.dividerCount, 0);
  assert.equal(cf.slider, false);
  // Different raster sizes prove the clips really differ.
  assert.notDeepEqual(cf.beforeNatural, cf.afterNatural);
  assert.ok(cf.afterNatural[1] > cf.beforeNatural[1]);
  assert.equal(cf.afterExperimental, 'true');
});

test('reduced-motion contexts keep the visual counterfactual and its instant mode switching', async () => {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
  const target = await context.newPage();
  try {
    // The workshop run already exists under this Studio: open it from the run list.
    await target.goto(BASE, { waitUntil: 'networkidle' });
    await target.locator('.rail__tabs button[data-tab="run"]').click();
    await target.locator(`.run-item[data-run-id="${workshopRunId}"]`).click();
    await target.waitForFunction((id) => window.__studio.state.runId === id && window.__studio.state.report
      && document.querySelectorAll('.finding-row').length > 0, workshopRunId, { timeout: 60_000 });
    await target.waitForTimeout(1200);
    assert.equal(await target.evaluate(() => window.__studio.state.reducedMotion), true, 'the context really prefers reduced motion');
    const started = await goToVerify(target, '#card-basic', 'border-top-left-radius');
    assert.equal(started.ok, true, JSON.stringify(started));
    await target.waitForFunction(() => document.querySelector('.cf__panel[data-role="after"] img')?.naturalWidth > 0, null, { timeout: 15_000 });
    // Mode switches are instant; reduced motion never blocks or delays the evidence.
    await target.locator('[data-cf-mode="after"]').click();
    const after = await target.evaluate(() => ({
      mode: document.querySelector('.cf__stage')?.dataset.mode,
      before: getComputedStyle(document.querySelector('.cf__panel[data-role="before"]')).display,
      after: getComputedStyle(document.querySelector('.cf__panel[data-role="after"]')).display,
    }));
    assert.equal(after.mode, 'after');
    assert.equal(after.before, 'none');
    assert.notEqual(after.after, 'none');
    await target.locator('[data-cf-mode="divider"]').click();
    const divider = await target.evaluate(() => ({
      mode: document.querySelector('.cf__stage')?.dataset.mode,
      dividerHidden: document.querySelector('.cf__divider')?.hidden,
      canSlide: Boolean(document.querySelector('#cf-divider')),
    }));
    assert.equal(divider.mode, 'divider');
    assert.equal(divider.dividerHidden, false);
    assert.equal(divider.canSlide, true, 'the divider stays operable under reduced motion');
  } finally {
    await context.close();
  }
});
