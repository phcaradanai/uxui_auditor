/**
 * Gate B/C/D — render, beat and runtime integrity, with negative controls.
 *
 * The 4.1.3 defect passed every DOM assertion because nothing asserted *pixels* or *layout
 * size*. This suite fails when the evidence is attached but not visible, and it proves it can
 * detect the exact failures that shipped:
 *   collapsed stage (the real defect), missing screenshot, decode failure, hidden layer,
 *   zero-sized image, occluding panel, lens exception.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.3-hf01';
mkdirSync(OUT, { recursive: true });

/** Mean luminance of a PNG buffer, for a scoped region. */
function luminance(png, region) {
  const { width, height, data } = png;
  const left = Math.max(0, Math.round(region.left));
  const top = Math.max(0, Math.round(region.top));
  const right = Math.min(width, Math.round(region.right));
  const bottom = Math.min(height, Math.round(region.bottom));
  let sum = 0;
  let count = 0;
  for (let y = top; y < bottom; y += 2) {
    for (let x = left; x < right; x += 2) {
      const index = (width * y + x) << 2;
      const r = data[index];
      const g = data[index + 1];
      const b = data[index + 2];
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      count++;
    }
  }
  return count ? sum / count : 0;
}

/** The inspection evidence must actually be painted: light page inside the device window. */
async function evidenceVisibility(page) {
  const box = await page.evaluate(() => {
    const win = document.querySelector('.device .device__window');
    const img = document.querySelector('.device .page-layer img');
    const stage = document.querySelector('#stage');
    if (!win || !img || !stage) return null;
    const winRect = win.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    return {
      stageHeight: stage.getBoundingClientRect().height,
      window: { left: winRect.left, top: winRect.top, right: winRect.right, bottom: winRect.bottom, width: winRect.width, height: winRect.height },
      image: { left: imgRect.left, top: imgRect.top, right: imgRect.right, bottom: imgRect.bottom, width: imgRect.width, height: imgRect.height, complete: img.complete, naturalWidth: img.naturalWidth },
    };
  });
  if (!box) return { ok: false, reason: 'no-device' };
  const problems = [];
  if (box.stageHeight < 300) problems.push(`stage collapsed to ${Math.round(box.stageHeight)}px`);
  if (box.window.height < 300) problems.push(`window collapsed to ${Math.round(box.window.height)}px`);
  if (!box.image.complete || box.image.naturalWidth === 0) problems.push('image not decoded');
  if (box.image.width < Math.min(120, box.window.width * 0.35)) {
    problems.push(`page drawn only ${Math.round(box.image.width)}px wide`);
  }
  // Sample only the part of the evidence the user can actually see.
  const band = await page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const railOpen = document.body.dataset.rail !== 'closed';
    const drawerOpen = document.body.dataset.drawer !== 'closed';
    const rail = railOpen ? document.querySelector('#left-rail').getBoundingClientRect() : null;
    const drawer = drawerOpen ? document.querySelector('#diagnosis').getBoundingClientRect() : null;
    return {
      left: Math.max(stage.left, rail ? rail.right : stage.left),
      right: Math.min(stage.right, drawer ? drawer.left : stage.right),
      top: stage.top,
      bottom: stage.bottom,
    };
  });
  // Sample the painted page itself, intersected with the part of the stage the chrome leaves
  // visible. Sampling the whole band would mostly measure the empty stage around a narrow
  // capture — and the page is what must be on screen.
  const clip = {
    x: Math.max(0, Math.max(box.image.left, band.left)),
    y: Math.max(0, Math.max(box.image.top, band.top)),
    width: 1,
    height: 1,
  };
  clip.width = Math.max(1, Math.min(box.image.right, band.right) - clip.x);
  clip.height = Math.max(1, Math.min(box.image.bottom, band.bottom) - clip.y);
  if (clip.width < 40 || clip.height < 40) {
    problems.push('evidence region is fully occluded by chrome');
    return { ok: false, problems, luma: 0, window: box.window, image: box.image };
  }
  const screenshot = await page.screenshot({ clip: { x: clip.x, y: clip.y, width: Math.min(clip.width, 2000), height: Math.min(clip.height, 2000) } });
  const luma = luminance(PNG.sync.read(screenshot), { left: 0, top: 0, right: 4000, bottom: 4000 });
  if (luma < 90) problems.push(`visible evidence region is too dark (luma ${luma.toFixed(0)}) — page not painted`);
  return { ok: problems.length === 0, problems, luma: Number(luma.toFixed(1)), window: box.window, image: box.image };
}

async function beatContent(page) {
  return page.evaluate(() => {
    const visible = (selector) => {
      const element = document.querySelector(selector);
      if (!element || element.hidden) return false;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 8 && rect.height > 8 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    return {
      lens: visible('#inspection-lens'),
      lensState: document.querySelector('#inspection-lens')?.dataset.state ?? null,
      lensText: document.querySelector('#inspection-lens')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      cause: visible('.cause'),
      proof: visible('.proof__flow'),
      banner: visible('#beat-banner'),
    };
  });
}

const state = JSON.parse(readFileSync(process.argv[2] ?? 'evidence/phase4.1.3-hf01/journey-state.json', 'utf8'));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const runtime = { console: [], pageErrors: [], failedRequests: [], rejections: [] };
page.on('console', (message) => { if (message.type() === 'error') runtime.console.push(message.text()); });
page.on('pageerror', (error) => runtime.pageErrors.push(error.message));
page.on('requestfailed', (request) => runtime.failedRequests.push(`${request.url()} :: ${request.failure()?.errorText}`));
await page.addInitScript(() => {
  window.addEventListener('unhandledrejection', (event) => {
    // eslint-disable-next-line no-console
    console.error('unhandledrejection: ' + String(event.reason));
  });
});

const results = { beats: {}, negativeControls: {}, state };
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
await page.evaluate((snapshot) => {
  const studio = window.__studio.state;
  studio.activeViewportId = snapshot.viewportId;
  {
    const recorded = (studio.model.viewports.get(snapshot.viewportId)?.findings ?? [])
      .find(entry => entry.selector === snapshot.selector);
    if (recorded) window.__studio.activateFinding(recorded, snapshot.viewportId);
  }
  studio.selectedKey = snapshot.selector;
  studio.selectedProperty = snapshot.property;
  studio.focusKey = snapshot.selector;
  studio.stepFocus = false;
  window.__studio.renderAll();
  window.__studio.startJourney();
  window.__studio.pause();
}, state);

for (let index = 0; index < 7; index++) {
  await page.evaluate((target) => window.__studio.goToBeat(target), index);
  await page.waitForTimeout(1300);
  const evidence = await evidenceVisibility(page);
  const content = await beatContent(page);
  const kind = await page.evaluate(() => window.__studio.state.beats[window.__studio.state.beat].kind);
  results.beats[kind] = { evidence, content };
  assert.equal(evidence.ok, true, `${kind}: evidence must be visible — ${JSON.stringify(evidence.problems)}`);
  assert.equal(content.banner, true, `${kind}: the beat banner must be visible`);
  if (['measure', 'compare'].includes(kind)) {
    // The Lens is the measurement surface for these two beats; the cause and the proof own the
    // panel on their own beats instead.
    assert.equal(content.lens, true, `${kind}: the inspection lens must be visible`);
  }
  if (['diagnose', 'verify', 'continue'].includes(kind)) {
    assert.equal(content.lens, false, `${kind}: the panel hosts one surface at a time`);
  }
  if (kind === 'measure') {
    assert.match(content.lensText, /measured/i);
    assert.equal(/expected/i.test(content.lensText), false, 'measure must not reveal the expectation');
  }
  if (kind === 'compare') {
    assert.match(content.lensText, /measured/i);
    assert.match(content.lensText, /expected/i);
    assert.match(content.lensText, /mismatch/i);
  }
  if (kind === 'diagnose') {
    assert.equal(content.cause, true, 'diagnose reveals the cause');
    assert.equal(content.proof, false, 'and not the counterfactual that verify owns');
  }
  if (kind === 'verify') assert.equal(content.proof, true, 'verify reveals the proof');
  // The contextual region must never be clipped: its content is the only copy of the numbers.
  const region = await page.evaluate(() => {
    const host = document.querySelector('#context');
    if (!host || host.hidden) return null;
    return { client: host.clientHeight, scroll: host.scrollHeight };
  });
  if (region) {
    assert.ok(region.scroll <= region.client + 1,
      `${kind}: the contextual region is scroll-clipped (${region.scroll} > ${region.client})`);
  }
}

// ---------------------------------------------------------------- negative controls
async function expectFailure(name, { fault, stage = 'measure' }) {
  const stageIndex = { measure: 2, compare: 3, diagnose: 4, verify: 5 }[stage] ?? 2;
  await page.evaluate((target) => window.__studio.goToBeat(target), stageIndex);
  await page.waitForTimeout(1200);
  await page.evaluate(fault);
  await page.waitForTimeout(400);
  const result = await evidenceVisibility(page);
  results.negativeControls[name] = result;
  assert.equal(result.ok, false, `${name}: the gate must fail on this fault`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await page.evaluate((snapshot) => {
    const studio = window.__studio.state;
    studio.activeViewportId = snapshot.viewportId;
    {
      const recorded = (studio.model.viewports.get(snapshot.viewportId)?.findings ?? [])
        .find(entry => entry.selector === snapshot.selector);
      if (recorded) window.__studio.activateFinding(recorded, snapshot.viewportId);
    }
    studio.selectedKey = snapshot.selector;
    studio.selectedProperty = snapshot.property;
    studio.focusKey = snapshot.selector;
    window.__studio.renderAll();
    window.__studio.startJourney();
    window.__studio.pause();
  }, state);
}

/**
 * Scenario A — recoverable collapse. The production guard must heal it, and the gate must
 * accept the healed state. This is a positive control for the guard itself.
 */
async function expectRecovery(name, { fault }) {
  await page.evaluate((target) => window.__studio.goToBeat(target), 2);
  await page.waitForTimeout(1000);
  await page.evaluate(fault);
  await page.waitForTimeout(700);            // let the guard and its re-layout run
  const healed = await evidenceVisibility(page);
  const stageHeight = await page.evaluate(() => Math.round(document.querySelector('#stage').getBoundingClientRect().height));
  results.negativeControls[name] = { healed, stageHeight };
  assert.equal(healed.ok, true, `${name}: the guard must restore a usable stage`);
  assert.ok(stageHeight >= 300, `${name}: the stage must be usable after recovery, saw ${stageHeight}px`);
}

/**
 * Scenario B — persistent collapse. An !important rule defeats the guard's inline min-height,
 * so the failure survives recovery and the gate must reject it.
 */
async function expectPersistentCollapse(name) {
  await page.evaluate((target) => window.__studio.goToBeat(target), 2);
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'hf02-persistent-collapse';
    style.textContent = '#stage { height: 80px !important; min-height: 80px !important; }';
    document.head.append(style);
    window.__studio.layoutDevices();
  });
  await page.waitForTimeout(700);
  const stageHeight = await page.evaluate(() => Math.round(document.querySelector('#stage').getBoundingClientRect().height));
  const result = await evidenceVisibility(page);
  results.negativeControls[name] = { stageHeight, result };
  assert.ok(stageHeight < 120, `${name}: the injected collapse must persist, saw ${stageHeight}px`);
  assert.equal(result.ok, false, `${name}: the gate must reject a persistent collapse`);
  await page.evaluate(() => document.querySelector('#hf02-persistent-collapse')?.remove());
}

await expectRecovery('collapsed-stage-recoverable', {
  fault: () => {
    const stage = document.querySelector('#stage');
    stage.style.height = '80px';
    window.__studio.layoutDevices();
  },
});
await expectPersistentCollapse('collapsed-stage-persistent');
await expectFailure('missing-screenshot', {
  fault: () => { document.querySelector('.device .page-layer img').src = '/api/runs/none/files/none.png'; },
});
await expectFailure('decode-failure', {
  fault: () => {
    const img = document.querySelector('.device .page-layer img');
    img.src = 'data:image/png;base64,AAAA';
  },
});
await expectFailure('hidden-layer', {
  fault: () => { document.querySelector('.device .page-layer').style.visibility = 'hidden'; },
});
await expectFailure('zero-sized-image', {
  fault: () => { document.querySelector('.device .page-layer img').style.width = '0px'; },
});
await expectFailure('occluding-panel', {
  fault: () => {
    const drawer = document.querySelector('#diagnosis');
    document.body.dataset.drawer = 'open';
    Object.assign(drawer.style, { left: '0px', right: 'auto', width: '1600px', transform: 'none' });
  },
});

// a lens exception must not remove the evidence, and must be recorded
{
  // fresh session: the previous control removed the lens node
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await page.evaluate((snapshot) => {
    const studio = window.__studio.state;
    studio.activeViewportId = snapshot.viewportId;
    const recorded = (studio.model.viewports.get(snapshot.viewportId)?.findings ?? [])
      .find(entry => entry.selector === snapshot.selector);
    if (recorded) window.__studio.activateFinding(recorded, snapshot.viewportId);
    studio.selectedKey = snapshot.selector;
    studio.selectedProperty = snapshot.property;
    studio.focusKey = snapshot.selector;
    window.__studio.renderAll();
    window.__studio.startJourney();
    window.__studio.pause();
  }, state);
  await page.evaluate(() => window.__studio.goToBeat(3));
  await page.waitForTimeout(1200);
  const before = await evidenceVisibility(page);
  await page.evaluate(() => {
    const lens = document.querySelector('#inspection-lens');
    // Inject the failure class the guard exists for: the Lens renderer's markup step throws.
    Object.defineProperty(lens, 'innerHTML', {
      configurable: true,
      get() { return ''; },
      set() { throw new Error('lens-exception'); },
    });
    window.__studio.renderAll();
  });
  await page.waitForTimeout(400);
  const after = await evidenceVisibility(page);
  const recorded = await page.evaluate(() => window.__studio.state.surfaceErrors?.lens ?? null);
  results.negativeControls['lens-exception'] = { before: before.ok, after: after.ok, recorded };
  assert.equal(before.ok, true);
  assert.equal(after.ok, true, 'a failing lens must never remove the evidence');
  assert.equal(recorded, 'lens-exception', 'and the failure is recorded');
}

// Required-Lens failure, in its own page so no earlier control can leave session state behind.
{
  const fresh = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const seed = async (beatIndex) => fresh.evaluate((payload) => {
    const studio = window.__studio;
    const state = studio.state;
    state.activeViewportId = payload.viewportId;
    const recorded = (state.model.viewports.get(payload.viewportId)?.findings ?? [])
      .find(entry => entry.selector === payload.selector);
    if (recorded) studio.activateFinding(recorded, payload.viewportId);
    state.selectedKey = payload.selector;
    state.selectedProperty = payload.property;
    state.focusKey = payload.selector;
    studio.renderAll();
    studio.startJourney();
    studio.pause();
    studio.goToBeat(payload.beat);
  }, { ...state, beat: beatIndex });

  await fresh.goto(BASE, { waitUntil: 'networkidle' });
  await fresh.waitForTimeout(1700);

  // A beat that does not require a Lens is valid without one.
  await seed(0);
  await fresh.waitForTimeout(1100);
  const observe = await beatContent(fresh);
  const observeErrors = await fresh.evaluate(() => Object.keys(window.__studio.state.surfaceErrors ?? {}).length);
  assert.equal(observe.lens, false, 'observe does not require a lens');
  assert.equal(observeErrors, 0, 'and nothing has failed');
  assert.equal((await evidenceVisibility(fresh)).ok, true, 'observe still shows the evidence');

  // Healthy Compare baseline before the fault.
  await seed(3);
  await fresh.waitForTimeout(1100);
  const healthy = await beatContent(fresh);
  const healthyEvidence = await evidenceVisibility(fresh);
  assert.equal(healthy.lens, true, 'compare requires the lens');
  assert.equal(healthyEvidence.ok, true, 'compare shows the evidence');
  assert.equal(await fresh.evaluate(() => Object.keys(window.__studio.state.surfaceErrors ?? {}).length), 0);

  // Required Lens failure: the stage survives, the beat is rejected, nothing stale remains.
  await fresh.evaluate(() => {
    const host = document.querySelector('#inspection-lens');
    // The docked Lens no longer measures itself, so the injected fault is the markup step of
    // its renderer — the failure class the isolation guard exists for.
    Object.defineProperty(host, 'innerHTML', {
      configurable: true,
      get() { return ''; },
      set() { throw new Error('lens-boom'); },
    });
    window.__studio.renderAll();
  });
  await fresh.waitForTimeout(400);
  const evidence = await evidenceVisibility(fresh);
  const failed = await beatContent(fresh);
  const recorded = await fresh.evaluate(() => window.__studio.state.surfaceErrors?.lens ?? null);
  const staleText = await fresh.evaluate(() => document.querySelector('#inspection-lens')?.textContent?.trim() ?? '');
  const lensRequiredOk = failed.lens === true && recorded === null;
  results.negativeControls['lens-required-failure'] = {
    evidenceOk: evidence.ok,
    lensBefore: healthy.lens,
    lensAfter: failed.lens,
    recorded,
    staleText: staleText.length,
    lensRequiredOk,
  };
  assert.equal(evidence.ok, true, 'the primary stage must survive an optional-surface failure');
  assert.equal(recorded, 'lens-boom', 'the failure is recorded');
  assert.equal(failed.lens, false, 'the beat check must not see a Lens that failed to render');
  assert.equal(lensRequiredOk, false, 'a required lens that failed must fail the beat check');
  assert.equal(staleText, '', 'a failed lens leaves no stale evidence behind');
  await fresh.close();
}

writeFileSync(`${OUT}/browser-runtime-validation.json`, `${JSON.stringify({ ...runtime, beats: results.beats, negativeControls: results.negativeControls }, null, 2)}\n`);
console.log(JSON.stringify({ beats: Object.keys(results.beats), controls: Object.keys(results.negativeControls), runtime }, null, 1).slice(0, 1400));
assert.deepEqual(runtime.pageErrors, [], 'no page errors during the journey');
assert.deepEqual(runtime.failedRequests, [], 'no failed resources during the journey');
await browser.close();
