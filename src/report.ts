import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Check, Finding, Report } from './contracts.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function displayValue(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function field(path: string, value: unknown): string {
  const encodedValue = escapeHtml(JSON.stringify(value));
  const visibleValue = escapeHtml(displayValue(value));
  return `<div class="field"><dt>${escapeHtml(path)}</dt><dd data-field="${escapeHtml(path)}" data-value="${encodedValue}">${visibleValue}</dd></div>`;
}

function flattenFields(value: unknown, path: string): string[] {
  if (value === null || typeof value !== 'object') return [field(path, value)];

  return Object.entries(value).flatMap(([key, child]) =>
    flattenFields(child, path ? `${path}.${key}` : key),
  );
}

function renderCheck(check: Check, path: string): string {
  const status = check.status;
  const fields = flattenFields(check, path).join('\n');
  return `<section class="check ${status}"><h3>${escapeHtml(check.selector)}</h3><dl>${fields}</dl></section>`;
}

function renderFinding(finding: Finding, index: number): string {
  const path = `findings.${index}`;
  const fields = flattenFields(finding, path).join('\n');
  const imagePath = escapeHtml(finding.screenshot.path);
  const image = `<figure><img src="${imagePath}" alt="Highlighted element for finding ${escapeHtml(finding.id)}"><figcaption>Screenshot · ${escapeHtml(finding.screenshot.path)}</figcaption></figure>`;

  return `<article class="finding" data-finding-id="${escapeHtml(finding.id)}"><h2>${escapeHtml(finding.component)} · ${escapeHtml(finding.size)} · ${escapeHtml(finding.property)}</h2>${image}<dl>${fields}</dl></article>`;
}

function renderHtml(report: Report): string {
  const runFields = flattenFields(report.run, 'run').join('\n');
  const summaryFields = flattenFields(report.summary, 'summary').join('\n');
  const schemaVersion = field('schemaVersion', report.schemaVersion);
  const checkSections = report.checks.map((check, index) => renderCheck(check, `checks.${index}`)).join('\n');
  const findings = report.findings.map(renderFinding).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>UX/UI audit report</title>
  <style>
    :root { color-scheme: light; font: 14px/1.5 system-ui, sans-serif; color: #172033; background: #f3f5f9; }
    body { max-width: 1080px; margin: 0 auto; padding: 32px 20px 64px; }
    h1, h2, h3 { line-height: 1.2; }
    h1 { margin: 0 0 20px; font-size: 28px; }
    h2 { margin: 0 0 12px; font-size: 18px; }
    h3 { margin: 0 0 10px; overflow-wrap: anywhere; font: 600 14px/1.4 ui-monospace, monospace; }
    .panel, .finding, .check { margin: 16px 0; padding: 18px; border: 1px solid #d8deea; border-radius: 12px; background: white; }
    .finding { border-left: 5px solid #d64545; }
    .check.pass { border-left: 5px solid #25835b; }
    .check.fail { border-left: 5px solid #d64545; }
    .check.skipped { border-left: 5px solid #9a6b13; }
    dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 8px 18px; margin: 0; }
    .field { min-width: 0; }
    dt { color: #667085; font-size: 12px; }
    dd { margin: 0; overflow-wrap: anywhere; font-family: ui-monospace, monospace; }
    figure { margin: 0 0 18px; }
    img { display: block; max-width: 100%; height: auto; }
    figcaption { margin-top: 6px; color: #667085; font-size: 12px; }
  </style>
</head>
<body>
  <h1>UX/UI audit report</h1>
  <section class="panel"><h2>Schema</h2><dl>${schemaVersion}</dl></section>
  <section class="panel"><h2>Summary</h2><dl>${summaryFields}</dl></section>
  <section class="panel"><h2>Findings (${report.findings.length})</h2>${findings || '<p>No findings.</p>'}</section>
  <section class="panel"><h2>Checks (${report.checks.length})</h2>${checkSections}</section>
  <details class="panel"><summary>Run details</summary><dl>${runFields}</dl></details>
</body>
</html>
`;
}

export async function writeReport(outDir: string, report: Report): Promise<void> {
  const absoluteOutDir = resolve(outDir);
  await mkdir(absoluteOutDir, { recursive: true });
  const jsonPath = join(absoluteOutDir, 'report.json');
  const htmlPath = join(absoluteOutDir, 'report.html');
  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'),
    writeFile(htmlPath, renderHtml(report), 'utf8'),
  ]);
}

