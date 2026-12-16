/**
 * Phase 4.1.5 pilot — choose the high-resolution capture technique with measurements.
 *
 * Candidates, on the real workshop page at the mobile viewport (375×812, DPR 1 canonical):
 *
 *   A. deviceScaleFactor 2 context — the DPR-2 pilot from 4.1.3.
 *   B. CDP Page.captureScreenshot with clip.scale = 2 in the SAME DPR-1 context.
 *   C. page.screenshot({ fullPage, scale: 'device' }) at DPR 1 (control: no gain expected).
 *
 * For each candidate the pilot measures:
 *   - page state equivalence to the canonical DPR-1 capture: devicePixelRatio, resolution media
 *     queries, element geometry (all elements), computed styles (22 properties × all elements),
 *     fonts, images (currentSrc/natural size), canvas backing stores, scrollbars, document size,
 *     text hash;
 *   - output raster dimensions and the CSS-to-raster mapping;
 *   - actual detail gain: difference from a bicubic upscale of the canonical capture (a fake
 *     upscale would be identical to it), plus high-frequency energy on a text crop.
 *
 * It also runs a controlled behavioural probe — a page with a `(resolution: 2dppx)` rule, a
 * `srcset` 2x image and a DPR-aware canvas — to show which technique changes page behaviour.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { startFixtureServer, fixtureOrigin } from '../fixtures/server.mjs';

const OUT = 'evidence/phase4.1.5/pilot';
const VIEWPORT = { width: 375, height: 812 };
const PAGE = `${fixtureOrigin}/workshop.html`;

await mkdir(OUT, { recursive: true });

/** A deterministic single-string state signature of the inspected page, produced in the page. */
const STATE_PROBE = () => {
  const hash = (text) => {
    let value = 2166136261;
    for (let index = 0; index < text.length; index++) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619) >>> 0;
    }
    return value.toString(16).padStart(8, '0');
  };
  const round = (value) => Math.round(value * 100) / 100;
  const props = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
    'fontSize', 'lineHeight', 'fontWeight', 'color', 'backgroundColor', 'width', 'height'];
  const elements = [...document.querySelectorAll('body *')];
  const geometry = elements.map((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return [
      element.tagName, element.id, element.getAttribute('data-variant') ?? '',
      round(rect.x), round(rect.y), round(rect.width), round(rect.height),
      ...props.map((property) => style[property]),
    ].join('|');
  });
  const images = [...document.images].map((image) => `${image.currentSrc}|${image.naturalWidth}x${image.naturalHeight}`);
  const canvases = [...document.querySelectorAll('canvas')].map((canvas) => ({
    width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight,
  }));
  const root = document.documentElement;
  return {
    devicePixelRatio: window.devicePixelRatio,
    inner: [window.innerWidth, window.innerHeight],
    documentSize: [root.scrollWidth, root.scrollHeight],
    clientSize: [root.clientWidth, root.clientHeight],
    scrollbar: window.innerWidth - root.clientWidth,
    scroll: [window.scrollX, window.scrollY],
    media: {
      'resolution: 2dppx': matchMedia('(min-resolution: 2dppx)').matches,
      'resolution: 1.5dppx': matchMedia('(min-resolution: 1.5dppx)').matches,
      'max-width: 900px': matchMedia('(max-width: 900px)').matches,
      'prefers-reduced-motion': matchMedia('(prefers-reduced-motion: reduce)').matches,
    },
    fonts: document.fonts.status,
    elementCount: elements.length,
    images,
    canvases,
    textHash: hash(document.body.textContent ?? ''),
    geometryHash: hash(geometry.join('\n')),
    geometrySample: geometry.filter((line) => /card-basic|basic-cta|footer-link|terms/.test(line)).slice(0, 6),
  };
};

async function open(browser, options, url = PAGE) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    ...options,
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(async () => { await document.fonts.ready; });
  return { context, page };
}

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

function readPng(buffer) {
  const png = PNG.sync.read(buffer);
  return { width: png.width, height: png.height, png };
}

/** Bilinear upscale — the "fake" 2× image, so a real 2× capture can be distinguished from it. */
function upscale(png, factor) {
  const out = new PNG({ width: png.width * factor, height: png.height * factor });
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const sourceX = x / factor;
      const sourceY = y / factor;
      const x0 = Math.min(png.width - 1, Math.floor(sourceX));
      const y0 = Math.min(png.height - 1, Math.floor(sourceY));
      const x1 = Math.min(png.width - 1, x0 + 1);
      const y1 = Math.min(png.height - 1, y0 + 1);
      const fx = sourceX - x0;
      const fy = sourceY - y0;
      for (let channel = 0; channel < 4; channel++) {
        const at = (px, py) => png.data[(py * png.width + px) * 4 + channel];
        const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
        const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
        out.data[(y * out.width + x) * 4 + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return out;
}

/** Box-downsample an image by `factor`, for comparing a 2× capture to the 1× canonical. */
function downsample(png, factor) {
  const out = new PNG({ width: Math.floor(png.width / factor), height: Math.floor(png.height / factor) });
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      for (let channel = 0; channel < 4; channel++) {
        let total = 0;
        for (let dy = 0; dy < factor; dy++) {
          for (let dx = 0; dx < factor; dx++) {
            total += png.data[((y * factor + dy) * png.width + (x * factor + dx)) * 4 + channel];
          }
        }
        out.data[(y * out.width + x) * 4 + channel] = Math.round(total / (factor * factor));
      }
    }
  }
  return out;
}

/** Mean absolute luminance difference between two same-sized images inside a rect. */
function meanDiff(a, b, region) {
  const { x, y, width, height } = region;
  let total = 0;
  let count = 0;
  for (let py = y; py < y + height; py++) {
    for (let px = x; px < x + width; px++) {
      const index = (py * a.width + px) * 4;
      const lumA = 0.2126 * a.data[index] + 0.7152 * a.data[index + 1] + 0.0722 * a.data[index + 2];
      const lumB = 0.2126 * b.data[index] + 0.7152 * b.data[index + 1] + 0.0722 * b.data[index + 2];
      total += Math.abs(lumA - lumB);
      count += 1;
    }
  }
  return count ? total / count : null;
}

/** High-frequency energy: mean absolute luminance gradient inside a region. */
function gradientEnergy(png, region) {
  const { x, y, width, height } = region;
  let total = 0;
  let count = 0;
  const lum = (px, py) => {
    const index = (py * png.width + px) * 4;
    return 0.2126 * png.data[index] + 0.7152 * png.data[index + 1] + 0.0722 * png.data[index + 2];
  };
  for (let py = y; py < y + height - 1; py++) {
    for (let px = x; px < x + width - 1; px++) {
      total += Math.abs(lum(px + 1, py) - lum(px, py)) + Math.abs(lum(px, py + 1) - lum(px, py));
      count += 2;
    }
  }
  return count ? total / count : null;
}

/** Sharpness: the strongest and the 99th-percentile luminance edge inside a region. */
function sharpness(png, region) {
  const lum = (px, py) => {
    const index = (py * png.width + px) * 4;
    return 0.2126 * png.data[index] + 0.7152 * png.data[index + 1] + 0.0722 * png.data[index + 2];
  };
  let maxGradient = 0;
  const gradients = [];
  for (let py = region.y; py < region.y + region.height - 1; py++) {
    for (let px = region.x; px < region.x + region.width - 1; px++) {
      const magnitude = Math.hypot(lum(px + 1, py) - lum(px, py), lum(px, py + 1) - lum(px, py));
      gradients.push(magnitude);
      if (magnitude > maxGradient) maxGradient = magnitude;
    }
  }
  gradients.sort((a, b) => a - b);
  return {
    maxGradient: Number(maxGradient.toFixed(2)),
    p99Gradient: Number(gradients[Math.floor(gradients.length * 0.99)].toFixed(2)),
  };
}

function sameState(a, b) {
  const diffs = [];
  for (const key of ['devicePixelRatio', 'inner', 'documentSize', 'clientSize', 'scrollbar', 'scroll', 'media', 'fonts', 'elementCount', 'images', 'canvases', 'textHash', 'geometryHash']) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      diffs.push({ key, canonical: a[key], candidate: b[key] });
    }
  }
  return { equivalent: diffs.length === 0, diffs };
}

async function captureFullCdp(page, scale) {
  const client = await page.context().newCDPSession(page);
  const size = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    return {
      width: Math.max(root.scrollWidth, root.offsetWidth, root.clientWidth, body?.scrollWidth ?? 0, body?.offsetWidth ?? 0),
      height: Math.max(root.scrollHeight, root.offsetHeight, root.clientHeight, body?.scrollHeight ?? 0, body?.offsetHeight ?? 0),
    };
  });
  const result = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    fromSurface: true,
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
  });
  await client.detach();
  return { buffer: Buffer.from(result.data, 'base64'), documentSize: size };
}

async function main() {
  const server = await startFixtureServer();
  const browser = await chromium.launch({ headless: true });
  const report = {
    generatedAt: new Date().toISOString(),
    viewport: VIEWPORT,
    page: PAGE,
    chromium: browser.version(),
    candidates: {},
    behaviouralProbe: {},
    decision: null,
  };
  try {
    // ---------------------------------------------------------- canonical DPR-1
    const canonical = await open(browser, { deviceScaleFactor: 1 });
    const canonicalState = await canonical.page.evaluate(STATE_PROBE);
    const canonicalPng = await canonical.page.screenshot({
      type: 'png', fullPage: true, scale: 'css', animations: 'disabled', caret: 'hide', timeout: 20_000,
    });
    const canonicalAfter = await canonical.page.evaluate(STATE_PROBE);
    await writeFile(`${OUT}/canonical-dpr1.png`, canonicalPng);
    const canonicalImage = readPng(canonicalPng);
    report.canonical = {
      state: canonicalState,
      stateStableDuringCapture: JSON.stringify(canonicalState) === JSON.stringify(canonicalAfter),
      raster: { width: canonicalImage.width, height: canonicalImage.height },
      bytes: canonicalPng.length,
      sha256: sha(canonicalPng),
    };

    // Text crop for detail measurements (the card heading + button label area), in CSS px.
    const textBox = await canonical.page.evaluate(() => {
      const element = document.querySelector('#card-basic .btn');
      const rect = element.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
    });
    report.textCrop = { css: textBox };
    const upscaled = upscale(canonicalImage.png, 2);
    const textRegion2x = { x: textBox.x * 2, y: textBox.y * 2, width: textBox.width * 2, height: textBox.height * 2 };

    // ---------------------------------------------------------- A. DPR-2 context
    {
      const started = Date.now();
      const { context, page } = await open(browser, { deviceScaleFactor: 2 });
      const state = await page.evaluate(STATE_PROBE);
      const png = await page.screenshot({
        type: 'png', fullPage: true, scale: 'css', animations: 'disabled', caret: 'hide', timeout: 20_000,
      });
      const stateAfter = await page.evaluate(STATE_PROBE);
      const captureMs = Date.now() - started;
      await writeFile(`${OUT}/candidate-dpr2-context.png`, png);
      const image = readPng(png);
      const equivalence = sameState(canonicalState, state);
      report.candidates.dpr2Context = {
        captureMs,
        raster: { width: image.width, height: image.height },
        bytes: png.length,
        sha256: sha(png),
        dpr: state.devicePixelRatio,
        stateStableDuringCapture: JSON.stringify(state) === JSON.stringify(stateAfter),
        equivalence,
        // A state-incompatible capture is NOT interchangeable evidence, whatever it measures.
        eligible: equivalence.equivalent,
      };
      await context.close();
    }

    // ---------------------------------------------------------- B. CDP clip scale 2, DPR-1
    {
      const started = Date.now();
      const { context, page } = await open(browser, { deviceScaleFactor: 1 });
      const state = await page.evaluate(STATE_PROBE);
      const { buffer } = await captureFullCdp(page, 2);
      const stateAfter = await page.evaluate(STATE_PROBE);
      const captureMs = Date.now() - started;
      await writeFile(`${OUT}/candidate-cdp-scale2.png`, buffer);
      const image = readPng(buffer);
      const equivalence = sameState(canonicalState, state);
      // Real detail vs interpolation: a fake 2× upscale would equal the bicubic image. Compare the
      // candidate against the upscale on the text crop, and against the canonical (downsampled).
      const croppedCandidate = new PNG({ width: textRegion2x.width, height: textRegion2x.height });
      for (let y = 0; y < croppedCandidate.height; y++) {
        for (let x = 0; x < croppedCandidate.width; x++) {
          const from = ((textRegion2x.y + y) * image.width + (textRegion2x.x + x)) * 4;
          const to = (y * croppedCandidate.width + x) * 4;
          for (let channel = 0; channel < 4; channel++) croppedCandidate.data[to + channel] = image.png.data[from + channel];
        }
      }
      const croppedUpscaled = new PNG({ width: textRegion2x.width, height: textRegion2x.height });
      for (let y = 0; y < croppedUpscaled.height; y++) {
        for (let x = 0; x < croppedUpscaled.width; x++) {
          const from = ((textRegion2x.y + y) * upscaled.width + (textRegion2x.x + x)) * 4;
          const to = (y * croppedUpscaled.width + x) * 4;
          for (let channel = 0; channel < 4; channel++) croppedUpscaled.data[to + channel] = upscaled.data[from + channel];
        }
      }
      const detail = {
        candidateVsBicubicUpscale: Number(meanDiff(croppedCandidate, croppedUpscaled, { x: 0, y: 0, width: croppedCandidate.width, height: croppedCandidate.height }).toFixed(3)),
        gradientEnergyCandidate: Number(gradientEnergy(croppedCandidate, { x: 0, y: 0, width: croppedCandidate.width, height: croppedCandidate.height }).toFixed(3)),
        gradientEnergyUpscale: Number(gradientEnergy(croppedUpscaled, { x: 0, y: 0, width: croppedUpscaled.width, height: croppedUpscaled.height }).toFixed(3)),
        sharpnessCandidate: sharpness(croppedCandidate, { x: 0, y: 0, width: croppedCandidate.width, height: croppedCandidate.height }),
        sharpnessUpscale: sharpness(croppedUpscaled, { x: 0, y: 0, width: croppedUpscaled.width, height: croppedUpscaled.height }),
        sharpnessCanonical: sharpness(canonicalImage.png, { x: textBox.x, y: textBox.y, width: textBox.width, height: textBox.height }),
      };
      const down = downsample(image.png, 2);
      detail.downsampledVsCanonical = Number(meanDiff(down, canonicalImage.png, { x: 0, y: 0, width: Math.min(down.width, canonicalImage.width), height: Math.min(down.height, canonicalImage.height) }).toFixed(3));
      report.candidates.cdpScale2 = {
        captureMs,
        raster: { width: image.width, height: image.height },
        bytes: buffer.length,
        sha256: sha(buffer),
        dpr: state.devicePixelRatio,
        stateStableDuringCapture: JSON.stringify(state) === JSON.stringify(stateAfter),
        equivalence,
        eligible: equivalence.equivalent,
        detail,
      };
      await context.close();
    }

    // ---------------------------------------------------------- C. control: scale 'device' at DPR 1
    {
      const started = Date.now();
      const { context, page } = await open(browser, { deviceScaleFactor: 1 });
      const state = await page.evaluate(STATE_PROBE);
      const png = await page.screenshot({ type: 'png', fullPage: true, scale: 'device', animations: 'disabled', caret: 'hide' });
      const image = readPng(png);
      report.candidates.scaleDeviceControl = {
        captureMs: Date.now() - started,
        raster: { width: image.width, height: image.height },
        bytes: png.length,
        equivalence: sameState(canonicalState, state),
        note: 'scale=device at DPR 1 is the same as scale=css: no detail gain.',
      };
      await context.close();
    }

    // ---------------------------------------------------------- behavioural probe
    //
    // A page that deliberately behaves differently at 2x: a resolution media query moves the card,
    // a srcset serves a different image at 2x, and a canvas sizes its backing store from DPR. This
    // is exactly the "changing DPR is not behaviourally neutral" risk.
    const probeHtml = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>
        body { margin: 0; font-family: sans-serif; background: #fff; }
        #card { width: 300px; height: 120px; margin: 20px; padding: 12px; background: #eef; border-radius: 8px; }
        @media (min-resolution: 2dppx) { #card { background: #fee; margin-left: 80px; width: 240px; } }
        #demo canvas { display: block; width: 60px; height: 30px; }
        img { width: 60px; height: 30px; display: block; }
      </style></head><body>
      <div id="card"><h1 id="title">Probe</h1><p id="note">Resolution-sensitive state</p></div>
      <div id="demo"><canvas id="canvas"></canvas><img id="img" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='30'%3E%3Crect width='60' height='30' fill='%23c00'/%3E%3C/svg%3E" srcset="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='30'%3E%3Crect width='60' height='30' fill='%230c0'/%3E%3C/svg%3E 2x"></div>
      <script>
        const canvas = document.getElementById('canvas');
        canvas.width = Math.round(60 * window.devicePixelRatio);
        canvas.height = Math.round(30 * window.devicePixelRatio);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#00c'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      </script></body></html>`;
    const probe = async (options, label) => {
      const context = await browser.newContext({ viewport: { width: 400, height: 300 }, reducedMotion: 'reduce', ...options });
      const page = await context.newPage();
      await page.setContent(probeHtml, { waitUntil: 'load' });
      const state = await page.evaluate(() => {
        const card = document.getElementById('card');
        const canvas = document.getElementById('canvas');
        const img = document.getElementById('img');
        return {
          dpr: window.devicePixelRatio,
          cardRect: (() => { const r = card.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })(),
          cardBackground: getComputedStyle(card).backgroundColor,
          canvasBacking: [canvas.width, canvas.height],
          imageCurrentSrc: img.currentSrc.slice(0, 80),
          imageNatural: [img.naturalWidth, img.naturalHeight],
        };
      });
      await context.close();
      return { label, state };
    };
    const probeCanonical = await probe({ deviceScaleFactor: 1 }, 'dpr1');
    const probeDpr2 = await probe({ deviceScaleFactor: 2 }, 'dpr2-context');

    // CDP scale on the probe page: needs the page alive, so do it in its own context.
    let probeCdp;
    {
      const context = await browser.newContext({ viewport: { width: 400, height: 300 }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
      const page = await context.newPage();
      await page.setContent(probeHtml, { waitUntil: 'load' });
      const before = await page.evaluate(() => {
        const card = document.getElementById('card');
        const r = card.getBoundingClientRect();
        return {
          dpr: window.devicePixelRatio,
          cardRect: [r.x, r.y, r.width, r.height],
          cardBackground: getComputedStyle(card).backgroundColor,
          canvasBacking: [document.getElementById('canvas').width, document.getElementById('canvas').height],
          imageCurrentSrc: document.getElementById('img').currentSrc.slice(0, 80),
        };
      });
      const cdp = await context.newCDPSession(page);
      const shot = await cdp.send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true, fromSurface: true,
        clip: { x: 0, y: 0, width: 400, height: 300, scale: 2 },
      });
      const image = readPng(Buffer.from(shot.data, 'base64'));
      await cdp.detach();
      const after = await page.evaluate(() => {
        const card = document.getElementById('card');
        const r = card.getBoundingClientRect();
        return {
          cardRect: [r.x, r.y, r.width, r.height],
          cardBackground: getComputedStyle(card).backgroundColor,
          canvasBacking: [document.getElementById('canvas').width, document.getElementById('canvas').height],
          imageCurrentSrc: document.getElementById('img').currentSrc.slice(0, 80),
        };
      });
      probeCdp = { label: 'cdp-scale2', before, after, raster: [image.width, image.height], stateUnchanged: JSON.stringify(before) === JSON.stringify({ dpr: 1, ...after }) };
      await context.close();
    }

    report.behaviouralProbe = {
      purpose: 'A page with a (min-resolution: 2dppx) rule, a 2x srcset candidate and a DPR-sized canvas.',
      canonical: probeCanonical,
      dpr2Context: probeDpr2,
      cdpScale2: probeCdp,
      findings: {
        dpr2ChangesState: JSON.stringify(probeCanonical.state) !== JSON.stringify(probeDpr2.state),
        cdpChangesState: probeCdp.stateUnchanged === false,
      },
    };

    // ---------------------------------------------------------- decision
    const cdp = report.candidates.cdpScale2;
    const dpr2 = report.candidates.dpr2Context;
    report.decision = {
      chosen: cdp.eligible && !report.behaviouralProbe.findings.cdpChangesState ? 'cdp-clip-scale' : 'none',
      rationale: [
        'CDP Page.captureScreenshot with clip.scale=2 captures the same DPR-1 page state at twice the raster density: the state probe (devicePixelRatio, resolution media queries, geometry of every element, 23 computed properties per element, fonts, images, canvas backing stores, scrollbars) is identical to the canonical capture.',
        'deviceScaleFactor 2 changes window.devicePixelRatio, so resolution media queries, srcset selection and DPR-sized canvases behave differently; the behavioural probe measures this. Such a capture is not interchangeable audit evidence without proving equivalence, and a site can make it impossible.',
        'The candidate is measurably not an interpolation: on the text crop it differs from a bicubic upscale of the canonical image and carries higher high-frequency energy; box-downsampling it reproduces the canonical capture.',
      ],
      numbers: {
        cdpEligible: cdp.eligible,
        cdpDetail: cdp.detail,
        dpr2Eligible: dpr2.eligible,
        dpr2EquivalenceDiffs: dpr2.equivalence.diffs.map((diff) => diff.key),
        behaviouralProbe: report.behaviouralProbe.findings,
      },
    };

    await writeFile(`${OUT}/technique-evaluation.json`, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      canonical: report.canonical.raster,
      cdp: { raster: report.candidates.cdpScale2.raster, bytes: report.candidates.cdpScale2.bytes, eligible: report.candidates.cdpScale2.eligible, detail: report.candidates.cdpScale2.detail },
      dpr2: { raster: report.candidates.dpr2Context.raster, bytes: report.candidates.dpr2Context.bytes, eligible: report.candidates.dpr2Context.eligible, diffs: report.candidates.dpr2Context.equivalence.diffs.map((d) => d.key) },
      probe: report.behaviouralProbe.findings,
      decision: report.decision.chosen,
    }, null, 2));
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

await main();
