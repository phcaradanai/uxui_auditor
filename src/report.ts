import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AnyReport, Check, Finding, Report, ReportV2, ReportV3, ReportV4 } from './contracts.js';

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

const STYLE = `    :root { color-scheme: light; font: 14px/1.5 system-ui, sans-serif; color: #172033; background: #f3f5f9; }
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
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 7px 9px; border-bottom: 1px solid #e5eaf3; }
    th { color: #667085; font-weight: 600; }
    .fail { color: #b42318; }
    .pass { color: #067647; }
    .skipped { color: #93610f; }`;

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
${STYLE}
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

/** Human-readable report for multi-viewport runs. Data-first, matching the v1 spirit. */
function renderHtmlV2(report: ReportV2): string {
  const rows = report.viewports.map(viewport => {
    const findings = viewport.checks.filter(check => check.status === 'fail').length;
    const passed = viewport.checks.filter(check => check.status === 'pass').length;
    const skipped = viewport.checks.filter(check => check.status === 'skipped').length;
    return `<tr>
      <td>${escapeHtml(viewport.label)} <span class="field">${viewport.width}×${viewport.height}</span></td>
      <td class="${viewport.status === 'ok' ? 'pass' : 'fail'}">${viewport.status}${viewport.errorCode ? ` · ${escapeHtml(viewport.errorCode)}` : ''}</td>
      <td>${viewport.checks.length}</td>
      <td class="pass">${passed}</td>
      <td class="fail">${findings}</td>
      <td class="skipped">${skipped}</td>
    </tr>`;
  }).join('\n');

  const findings = report.findings.map(finding => {
    const viewport = report.viewports.find(item => item.id === finding.viewportId);
    return `<article class="finding" data-finding-id="${escapeHtml(finding.id)}">
      <h2>${escapeHtml(viewport?.label ?? finding.viewportId)} · ${escapeHtml(finding.selector)}</h2>
      <p class="${finding.status}">measured ${finding.actual.value.toFixed(2)} px · expected ${finding.expected.value.toFixed(2)} px · delta ${finding.delta.toFixed(2)} px</p>
      <figure><img src="${escapeHtml(finding.screenshot.path)}" alt="Highlighted element for finding ${escapeHtml(finding.id)}"><figcaption>${escapeHtml(finding.screenshot.path)}</figcaption></figure>
      <dl>${flattenFields(finding, `findings.${report.findings.indexOf(finding)}`).join('\n')}</dl>
    </article>`;
  }).join('\n');

  const runFields = flattenFields(report.run, 'run').join('\n');
  const summaryFields = flattenFields(report.summary, 'summary').join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>UX/UI responsive audit report</title>
  <style>
${STYLE}
  </style>
</head>
<body>
  <h1>UX/UI responsive audit report</h1>
  <section class="panel"><h2>Viewports</h2>
    <table><thead><tr><th>Viewport</th><th>Status</th><th>Checks</th><th>Pass</th><th>Fail</th><th>Skipped</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </section>
  <section class="panel"><h2>Summary</h2><dl>${summaryFields}</dl></section>
  <section class="panel"><h2>Findings (${report.findings.length})</h2>${findings || '<p>No findings.</p>'}</section>
  <details class="panel"><summary>Run details</summary><dl>${runFields}</dl></details>
</body>
</html>
`;
}

/** Human-readable report for catalog-driven runs: coverage first, then findings. */
function renderHtmlV3(report: ReportV3 | ReportV4): string {
  const componentRows = report.coverage.components.map((component) => {
    const cells = component.properties.map(property => {
      const parts = [];
      if (property.passed) parts.push(`<span class="pass">${property.passed} pass</span>`);
      if (property.failed) parts.push(`<span class="fail">${property.failed} fail</span>`);
      if (property.skipped) parts.push(`<span class="skipped">${property.skipped} skipped</span>`);
      if (property.unsupported) parts.push(`<span class="skipped">${property.unsupported} unsupported</span>`);
      if (property.ambiguous) parts.push(`<span class="skipped">${property.ambiguous} ambiguous</span>`);
      return `<td><strong>${escapeHtml(property.property)}</strong><br>${parts.join(' · ') || '—'}</td>`;
    }).join('');
    return `<tr><td>${escapeHtml(component.name)}<br><span class="field">${component.matched} element(s) · ${component.excluded} excluded</span></td>${cells}</tr>`;
  }).join('\n');

  const header = report.coverage.components
    .flatMap(component => component.properties.map(property => property.property))
    .filter((property, index, all) => all.indexOf(property) === index)
    .map(property => `<th>${escapeHtml(property)}</th>`)
    .join('');

  const findings = report.findings.map((finding) => `
    <article class="finding" data-finding-id="${escapeHtml(finding.id)}">
      <h2>${escapeHtml(finding.component)} · ${escapeHtml(finding.property)} · ${escapeHtml(finding.selector)}</h2>
      <p class="fail">measured ${escapeHtml(String(finding.actual.value))} ${escapeHtml(finding.unit)}
        · expected ${escapeHtml(String(finding.expected.value))} ${escapeHtml(finding.unit)}
        · delta ${finding.delta}</p>
      ${finding.screenshot
        ? `<figure><img src="${escapeHtml(finding.screenshot.path)}" alt="Evidence for ${escapeHtml(finding.selector)}"><figcaption>${escapeHtml(finding.screenshot.path)}</figcaption></figure>`
        : `<p class="skipped">Evidence unavailable${finding.reason ? `: ${escapeHtml(finding.reason)}` : ''}</p>`}
      <dl><div class="field"><dt>viewport</dt><dd>${escapeHtml(finding.viewportId)}</dd></div>
          <div class="field"><dt>rule</dt><dd>${escapeHtml(finding.ruleId)}</dd></div>
          <div class="field"><dt>element key</dt><dd>${escapeHtml(finding.elementKey)}</dd></div></dl>
    </article>`).join('\n');

  const runFields = flattenFields(report.run, 'run').join('\n');
  const summaryFields = flattenFields(report.summary, 'summary').join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>UX/UI inspection report</title>
  <style>
${STYLE}
    .coverage-table td { vertical-align: top; font-size: 12px; }
    .statement { padding: 12px 14px; border-left: 4px solid #2456a6; background: #eef4ff; border-radius: 8px; }
  </style>
</head>
<body>
  <h1>UX/UI inspection report</h1>
  <section class="panel"><h2>Coverage</h2><p class="statement">${escapeHtml(report.coverage.statement)}</p>
    <table class="coverage-table"><thead><tr><th>Component</th>${header}</tr></thead>
    <tbody>${componentRows}</tbody></table>
  </section>
  <section class="panel"><h2>Summary</h2><dl>${summaryFields}</dl></section>
  <section class="panel"><h2>Findings (${report.findings.length})</h2>${findings || '<p>No findings.</p>'}</section>
  <details class="panel"><summary>Run details</summary><dl>${runFields}</dl></details>
</body>
</html>
`;
}

export async function writeReport(outDir: string, report: AnyReport): Promise<void> {
  const absoluteOutDir = resolve(outDir);
  await mkdir(absoluteOutDir, { recursive: true });
  const jsonPath = join(absoluteOutDir, 'report.json');
  const htmlPath = join(absoluteOutDir, 'report.html');
  const html = report.schemaVersion === '1'
    ? renderHtml(report)
    : report.schemaVersion === '2' ? renderHtmlV2(report) : renderHtmlV3(report);
  void 0;
  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8'),
    writeFile(htmlPath, html, 'utf8'),
  ]);
}
