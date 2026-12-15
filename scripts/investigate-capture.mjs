/**
 * R01 — capture and coordinate-space investigation.
 *
 * Reproduces the current framing and measures what the user actually sees:
 * the PNG's real pixel dimensions, the recorded viewport, the document size,
 * the element rectangles in document space, and the resulting on-screen scale.
 *
 * Read-only: queries the running Studio and the run directory on disk.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const BASE = process.env.STUDIO_URL ?? 'http://127.0.0.1:4400';
const OUT = 'evidence/phase4.1.1';
await mkdir(OUT, { recursive: true });

function pngSize(path) {
  const buffer = execFileSync('node', ['-e', `
    const fs = require('fs');
    const b = fs.readFileSync(process.argv[1]);
    process.stdout.write(JSON.stringify({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) }));
  `, path], { encoding: 'utf8' });
  return JSON.parse(buffer);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const runs = await page.evaluate(async () => (await (await fetch('/api/runs')).json()).runs);
const runId = runs.find(run => run.report?.schemaVersion === '4')?.runId ?? runs[0].runId;
const runDir = join('runs', runId);

const report = JSON.parse(await readFile(join(runDir, 'report.json'), 'utf8'));
const manifest = JSON.parse(await readFile(join(runDir, 'manifest.json'), 'utf8'));

const viewportInfo = report.viewports.map(entry => ({
  id: entry.id,
  label: entry.label,
  cssWidth: entry.width,
  cssHeight: entry.height,
}));

const shots = [];
for (const entry of report.viewports) {
  const artifact = manifest.artifacts.find(file =>
    file.path === `viewports/${entry.id}/page.png`);
  if (!artifact) continue;
  const size = pngSize(join(runDir, artifact.path));
  shots.push({
    viewport: entry.id,
    cssViewport: `${entry.width}×${entry.height}`,
    pngPixels: `${size.width}×${size.height}`,
    dpr: size.width / entry.width,
    documentRatio: size.height / entry.height,
  });
}

// What the current Studio draws, and therefore how big the evidence really is on screen.
const presentation = await page.evaluate(async (id) => {
  const state = window.__studio.state;
  const devices = [...document.querySelectorAll('.device')].map((device) => {
    const windowRect = device.querySelector('.device__window').getBoundingClientRect();
    const image = device.querySelector('.page-layer img');
    const camera = window.__studio.cameras.get(device.dataset.viewport);
    return {
      viewport: device.dataset.viewport,
      deviceWindowCssPx: `${Math.round(windowRect.width)}×${Math.round(windowRect.height)}`,
      pageCssPx: `${camera?.pageWidth}×${camera?.pageHeight}`,
      cameraScale: Number(camera?.scale?.toFixed(3)),
      renderedPageCssPx: `${Math.round((camera?.pageWidth ?? 0) * (camera?.scale ?? 0))}×${Math.round((camera?.pageHeight ?? 0) * (camera?.scale ?? 0))}`,
      imageNaturalPx: `${image?.naturalWidth}×${image?.naturalHeight}`,
      imageDrawnCssPx: `${Math.round(image?.getBoundingClientRect().width ?? 0)}×${Math.round(image?.getBoundingClientRect().height ?? 0)}`,
    };
  });
  const inspector = document.querySelector('#diagnosis').getBoundingClientRect();
  const stage = document.querySelector('#stage').getBoundingClientRect();
  const overlays = [...document.querySelectorAll('.anno-label')].map((label) => {
    const rect = label.getBoundingClientRect();
    const stageRect = stage;
    return {
      text: label.textContent.trim(),
      clipped: rect.left < stageRect.left || rect.top < stageRect.top
        || rect.right > stageRect.right || rect.bottom > stageRect.bottom,
    };
  });
  return {
    devices,
    stageCssPx: `${Math.round(stage.width)}×${Math.round(stage.height)}`,
    inspectorOverlapPx: Math.max(0, Math.round(stage.right - inspector.left)),
    selected: state.selectedKey,
    overlayLabels: overlays,
  };
}, runId);

// The element the product owner is expected to understand, in both coordinate spaces.
const golden = report.findings.find(finding => finding.selector === '#card-basic')
  ?? report.findings[0];
const elementEvidence = await page.evaluate(async (payload) => {
  const events = await (await fetch(`/api/runs/${payload.runId}/events`)).json();
  const measured = events.events.find(event =>
    event.type === 'element.measured'
    && event.viewportId === payload.viewportId
    && event.payload.selector === payload.selector);
  return measured
    ? { elementRect: measured.payload.elementRect, documentRect: measured.payload.documentRect,
      documentSize: measured.payload.documentSize, viewport: measured.payload.viewport }
    : null;
}, { runId, viewportId: golden.viewportId, selector: golden.selector });

const result = {
  runId,
  viewportInfo,
  shots,
  golden: {
    viewport: golden.viewportId,
    selector: golden.selector,
    property: golden.property,
    expected: golden.expected,
    actual: golden.actual,
    evidence: elementEvidence,
    cause: report.causes.find(cause => cause.affected.some(affected => affected.findingId === golden.id))?.declaration ?? null,
  },
  presentation,
};

await writeFile(join(OUT, 'capture-findings.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 1).slice(0, 2600));
await browser.close();
