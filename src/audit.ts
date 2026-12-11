import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Config, Check, Finding, Report } from './contracts.js';
import {
  difference, matchElements, measureElement, openPage, pageDocumentSize,
} from './browser.js';
import { assertUniqueSelector, uniqueSelector } from './selector.js';
import { capture, capturePage, sha256 } from './evidence.js';
import { nullEventSink, type EventSink } from './events.js';

const require = createRequire(import.meta.url);

export interface AuditOptions {
  /** Caller-supplied run identity so a supervisor knows the artifacts before they exist. */
  runId?: string;
  /** Observer for real operations. Defaults to a no-op sink: behaviour is unchanged. */
  events?: EventSink;
  /** Capture a full-page snapshot of the audited page for the Studio surface. */
  capturePage?: boolean;
}

export async function audit(
  config: Config,
  raw: string,
  outDir: string,
  options: AuditOptions = {},
): Promise<Report> {
  const started = Date.now();
  const runId = options.runId ?? randomUUID();
  const events: EventSink = options.events ?? nullEventSink();
  const pageId = 'page-0';
  const viewportId = `${config.viewport.width}x${config.viewport.height}@${config.viewport.deviceScaleFactor}`;
  const context = { pageId, viewportId };
  const configSha256 = sha256(raw);

  const [component] = config.components;
  const [rule] = component.rules;

  events.emit('run.started', 'started', 'op:run', {
    runId,
    configSha256,
    toolchain: {
      node: process.versions.node,
      playwright: require('playwright/package.json').version,
      chromium: null,
    },
    plan: {
      pages: [{ id: pageId, url: config.target.url }],
      viewports: [{ id: viewportId, ...config.viewport }],
      components: [{ id: component.id, component: component.component, size: component.size, match: component.match }],
      rules: [{ id: rule.id, property: rule.property, expected: rule.expected, unit: rule.unit, tolerance: rule.tolerance }],
    },
  }, context);

  events.emit('page.started', 'started', 'op:page', { url: config.target.url }, context);
  const navigationStarted = Date.now();
  const { browser, page } = await openPage(config);

  try {
    const url = new URL(page.url());
    url.hash = '';

    events.emit('browser.ready', 'instant', 'op:run', {
      chromium: browser.version(),
      url: url.href,
    }, context);
    events.emit('page.ready', 'instant', 'op:page', {
      url: url.href,
      waitedMs: Date.now() - navigationStarted,
    }, context);

    const documentSize = await pageDocumentSize(page);
    if (options.capturePage) {
      const snapshot = await capturePage(page, outDir, documentSize);
      events.emit('page.captured', 'instant', 'op:page', { ...snapshot }, context);
    }

    // Pass 1 — resolve and assert a unique selector for every match before deciding anything.
    // No finding is ever produced for an element whose identity is ambiguous.
    const elements = await matchElements(page, config);
    const verified: { element: typeof elements[number]; selector: string }[] = [];
    for (const [index, element] of elements.entries()) {
      const operationId = `op:element:${index}`;
      const selector = await uniqueSelector(element);
      const selectorMatchCount = await assertUniqueSelector(element, selector);
      events.emit('element.matched', 'instant', operationId, {
        selector,
        index,
        total: elements.length,
        selectorMatchCount,
      }, context);
      verified.push({ element, selector });
    }

    // Pass 2 — observe each verified element in DOM order.
    const checks: Check[] = [];
    const findings: Finding[] = [];
    let passed = 0;
    let skipped = 0;

    for (const [index, { element, selector }] of verified.entries()) {
      const operationId = `op:element:${index}`;
      events.emit('element.measure.started', 'started', operationId, { selector }, context);
      const measurement = await measureElement(element, rule);
      const base = {
        ruleId: rule.id, component: component.component, size: component.size,
        url: url.href, selector, selectorMatchCount: 1 as const, viewport: config.viewport,
        property: rule.property,
        expected: { value: rule.expected, unit: rule.unit, tolerance: rule.tolerance, source: rule.source },
        elementRect: measurement.elementRect,
      };

      if (measurement.status === 'skipped') {
        events.emit('element.skipped', 'completed', operationId, {
          selector,
          reason: measurement.reason,
          elementRect: measurement.elementRect,
          documentRect: measurement.documentRect,
        }, context);
        events.emit('check.evaluated', 'instant', operationId, {
          selector, status: 'skipped', reason: measurement.reason,
        }, context);
        checks.push({ ...base, status: 'skipped', actual: null, delta: null, reason: measurement.reason });
        skipped++;
        continue;
      }

      const actual = { value: measurement.actual, unit: rule.unit };
      const delta = difference(actual.value, rule.expected);

      events.emit('element.measured', 'completed', operationId, {
        selector,
        property: rule.property,
        actual,
        delta,
        status: measurement.status,
        elementRect: measurement.elementRect,
        documentRect: measurement.documentRect,
        documentSize: measurement.documentSize,
        viewport: config.viewport,
      }, context);
      events.emit('check.evaluated', 'instant', operationId, {
        selector,
        status: measurement.status,
        expected: { value: rule.expected, unit: rule.unit, tolerance: rule.tolerance },
        delta,
      }, context);

      if (measurement.status === 'pass') {
        checks.push({ ...base, status: 'pass', actual, delta });
        passed++;
        continue;
      }

      const identity = JSON.stringify([rule.id, url.href, selector,
        [config.viewport.width, config.viewport.height, config.viewport.deviceScaleFactor]]);
      const id = 'f_' + sha256(identity).slice(0, 12);
      const evidenceOperation = `op:evidence:${index}`;
      events.emit('evidence.capture.started', 'started', evidenceOperation, { selector, findingId: id }, context);
      await assertUniqueSelector(element, selector);
      const screenshot = await capture(page, element, measurement, outDir, id);
      events.emit('evidence.captured', 'completed', evidenceOperation, {
        findingId: id,
        path: screenshot.path,
        sha256: screenshot.sha256,
        highlightRect: screenshot.highlightRect,
        elementRect: measurement.elementRect,
      }, context);

      const finding: Finding = { ...base, id, status: 'fail', actual, delta, screenshot };
      checks.push(finding);
      findings.push(finding);
      events.emit('finding.recorded', 'instant', operationId, {
        id, selector, actual, expected: rule.expected, delta,
      }, context);
    }

    const durationMs = Date.now() - started;
    events.emit('page.completed', 'completed', 'op:page', { status: 'ok', checks: checks.length }, context);
    events.emit('run.completed', 'completed', 'op:run', {
      summary: { checked: checks.length, passed, failed: findings.length, skipped },
      complete: true,
      exitCode: findings.length ? 1 : 0,
      durationMs,
    }, context);

    return {
      schemaVersion: config.schemaVersion,
      run: {
        id: runId,
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        toolVersion: require('../package.json').version,
        nodeVersion: process.versions.node,
        playwrightVersion: require('playwright/package.json').version,
        chromiumVersion: browser.version(),
        configSha256,
      },
      summary: { checked: checks.length, passed, failed: findings.length, skipped },
      checks,
      findings,
    };
  } finally {
    await browser.close();
  }
}
