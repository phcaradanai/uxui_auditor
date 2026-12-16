import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type {
  AnyReport, Check, CheckV2, Component, Config, Finding, FindingV2, IdentityInfo, Rect,
  Report, ReportV2, Rule, SkipReason, Screenshot, ViewportEntry, ViewportReport,
} from './contracts.js';
import {
  difference, launchBrowser, matchElements, measureElement, openViewport, pageDocumentSize,
} from './browser.js';
import { assertUniqueSelector, uniqueSelector } from './selector.js';
import { elementIdentity, markAmbiguity } from './identity.js';
import { capture, capturePage, sha256 } from './evidence.js';
import { nullEventSink, type EventSink } from './events.js';
import { rulesForViewport } from './config.js';

const require = createRequire(import.meta.url);

export interface AuditOptions {
  /** Caller-supplied run identity so a supervisor knows the artifacts before they exist. */
  runId?: string;
  /** Observer for real operations. Defaults to a no-op sink: behaviour is unchanged. */
  events?: EventSink;
  /** Capture a full-page snapshot of the audited page for each viewport. */
  capturePage?: boolean;
  /** Loaded, confirmed catalog for schema-3 configurations. */
  catalog?: import('./catalog.js').Catalog;
  catalogSha256?: string;
  /** Supplemental evidence (Phase 4.1.5); catalog runs only, both flags off by default. */
  evidence?: { highResolution?: boolean; counterfactualVisuals?: boolean };
}

/** One observation, before it is serialised into the report shape for its schema version. */
interface CheckRecord {
  viewportId: string;
  ruleId: string;
  url: string;
  selector: string;
  elementKey: string;
  identity: IdentityInfo;
  expected: Rule;
  elementRect: Rect;
  documentRect: Rect;
  documentSize: { width: number; height: number };
  status: 'pass' | 'fail' | 'skipped';
  actual: number | null;
  delta: number | null;
  reason?: SkipReason;
  id?: string;
  screenshot?: Screenshot;
}

function toV1Check(record: CheckRecord, viewport: ViewportEntry, component: Component): Check {
  const base = {
    ruleId: record.ruleId,
    component: component.component,
    size: component.size,
    url: record.url,
    selector: record.selector,
    selectorMatchCount: 1 as const,
    viewport: {
      width: viewport.width as 1280,
      height: viewport.height as 800,
      deviceScaleFactor: viewport.deviceScaleFactor as 1,
    },
    property: 'height' as const,
    expected: {
      value: record.expected.expected,
      unit: record.expected.unit,
      tolerance: record.expected.tolerance,
      source: record.expected.source,
    },
    elementRect: record.elementRect,
  };
  if (record.status === 'skipped') {
    return { ...base, status: 'skipped', actual: null, delta: null, reason: record.reason! };
  }
  const actual = { value: record.actual!, unit: 'px' as const };
  if (record.status === 'pass') return { ...base, status: 'pass', actual, delta: record.delta! };
  return { ...base, id: record.id!, status: 'fail', actual, delta: record.delta!, screenshot: record.screenshot! };
}

function toV2Check(record: CheckRecord, component: Component): CheckV2 {
  const check: CheckV2 = {
    viewportId: record.viewportId,
    ruleId: record.ruleId,
    component: component.component,
    size: component.size,
    url: record.url,
    selector: record.selector,
    selectorMatchCount: 1,
    elementKey: record.elementKey,
    identity: record.identity,
    property: 'height',
    expected: {
      value: record.expected.expected,
      unit: record.expected.unit,
      tolerance: record.expected.tolerance,
      source: record.expected.source,
    },
    elementRect: record.elementRect,
    status: record.status,
    actual: record.status === 'skipped' ? null : { value: record.actual!, unit: 'px' },
    delta: record.status === 'skipped' ? null : record.delta,
  };
  if (record.status === 'skipped') check.reason = record.reason;
  if (record.status === 'fail') {
    check.id = record.id;
    check.screenshot = record.screenshot;
  }
  return check;
}

export async function audit(
  config: Config,
  raw: string,
  outDir: string,
  options: AuditOptions = {},
): Promise<AnyReport> {
  const started = Date.now();
  const runId = options.runId ?? randomUUID();
  const events: EventSink = options.events ?? nullEventSink();
  const configSha256 = sha256(raw);

  // Schema 3 is the catalog-driven engine: components and properties come from a confirmed
  // rule catalog instead of an inline single component. The v1/v2 paths below are untouched.
  if (config.schemaVersion === '3' || config.schemaVersion === '4') {
    if (!options.catalog) throw new Error('a catalog configuration needs a loaded catalog');
    const { auditCatalog } = await import('./audit-catalog.js');
    return auditCatalog(config, raw, outDir, options.catalog, {
      runId,
      catalogSha256: options.catalogSha256 ?? '',
      events,
      capturePage: options.capturePage,
      ...(options.evidence ? { evidence: options.evidence } : {}),
      ...(config.analysis ? { analysis: config.analysis } : {}),
    });
  }

  const legacy = config.schemaVersion === '1';
  const component = config.components[0];
  const toolchain = {
    node: process.versions.node,
    playwright: require('playwright/package.json').version,
    chromium: null as string | null,
  };

  const plan = {
    url: config.target.url,
    viewports: config.viewports.map(viewport => ({
      id: viewport.id, label: viewport.label, width: viewport.width,
      height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor,
    })),
    components: config.components.map(entry => ({
      id: entry.id, component: entry.component, size: entry.size, match: entry.match,
      rules: entry.rules.map(rule => ({
        id: rule.id, property: rule.property, expected: rule.expected,
        unit: rule.unit, tolerance: rule.tolerance,
        ...(rule.viewports ? { viewports: rule.viewports } : {}),
      })),
    })),
  };

  events.emit('run.started', 'started', 'op:run', {
    runId,
    configSha256,
    configSchema: config.schemaVersion,
    toolchain,
    plan,
  });

  const browser = await launchBrowser();
  const viewportReports: ViewportReport[] = [];
  const records: CheckRecord[] = [];

  try {
    if (legacy) {
      // Frozen v1 event order: page.started precedes the browser.ready observation.
      await runViewport(config.viewports[0]);
    } else {
      toolchain.chromium = browser.version();
      events.emit('browser.ready', 'instant', 'op:run', {
        chromium: browser.version(),
        url: config.target.url,
      }, { viewportId: config.viewports[0]?.id });
      for (const viewport of config.viewports) {
        await runViewport(viewport);
      }
    }
  } finally {
    await browser.close();
  }

  async function runViewport(viewport: ViewportEntry): Promise<void> {
    const context = { viewportId: viewport.id };
    const operationId = legacy ? 'op:page' : `op:viewport:${viewport.id}`;
    const isLastViewport = config.viewports.at(-1)?.id === viewport.id;
    const report: ViewportReport = {
      id: viewport.id,
      label: viewport.label,
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      status: 'ok',
      url: null,
      checks: [],
    };
    viewportReports.push(report);

    if (!legacy) {
      events.emit('viewport.started', 'started', operationId, {
        viewportId: viewport.id,
        label: viewport.label,
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
      }, context);
    }

    events.emit('page.started', 'started', 'op:page', { url: config.target.url }, context);
    const navigationStarted = Date.now();

    let page;
    try {
      ({ page } = await openViewport(browser, config.target.url, viewport));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      handleViewportError(viewport, report, message, operationId, context, isLastViewport);
      if (legacy) throw error;
      return;
    }

    try {
      const url = new URL(page.url());
      url.hash = '';

      if (legacy) {
        events.emit('browser.ready', 'instant', 'op:run', {
          chromium: browser.version(),
          url: url.href,
        }, { pageId: 'page-0', viewportId: viewport.id });
        toolchain.chromium = browser.version();
      }
      events.emit('page.ready', 'instant', 'op:page', {
        url: url.href,
        waitedMs: Date.now() - navigationStarted,
      }, context);

      const documentSize = await pageDocumentSize(page);
      if (options.capturePage) {
        const snapshot = await capturePage(
          page, outDir, documentSize,
          legacy ? 'target/page.png' : `viewports/${viewport.id}/page.png`,
        );
        report.snapshot = { path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize };
        events.emit('page.captured', 'instant', 'op:page', {
          path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize,
        }, context);
      }
      report.url = url.href;

      await auditPage(page, url.href, viewport, report, operationId, context);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      handleViewportError(viewport, report, message, operationId, context, isLastViewport);
      if (legacy) throw error;
    } finally {
      await page.context().close().catch(() => {});
    }

    if (!legacy) {
      events.emit('viewport.completed', 'completed', operationId, {
        viewportId: viewport.id,
        status: report.status,
        checks: report.checks.length,
        findings: report.checks.filter(check => check.status === 'fail').length,
        ...(report.errorCode ? { errorCode: report.errorCode } : {}),
      }, context);
    }
  }

  async function auditPage(
    page: import('playwright').Page,
    url: string,
    viewport: ViewportEntry,
    report: ViewportReport,
    operationId: string,
    context: { viewportId: string },
  ): Promise<void> {
    const elements = await matchElements(page, config);
    const verified: {
      element: typeof elements[number];
      selector: string;
      identity: Awaited<ReturnType<typeof elementIdentity>>;
    }[] = [];

    for (const [index, element] of elements.entries()) {
      const selector = await uniqueSelector(element);
      await assertUniqueSelector(element, selector);
      const identity = await elementIdentity(element, selector);
      verified.push({ element, selector, identity });
      events.emit('element.matched', 'instant', `op:element:${viewport.id}:${index}`, {
        selector,
        index,
        total: elements.length,
        selectorMatchCount: 1,
        ...(legacy ? {} : {
          elementKey: identity.key,
          identity: identity.identity,
        }),
      }, context);
    }
    markAmbiguity(verified.map(entry => entry.identity));

    for (const [index, entry] of verified.entries()) {
      const rules = rulesForViewport(component, viewport.id);
      if (rules.length === 0) continue;
      const elementOperation = legacy ? `op:element:${index}` : `op:element:${viewport.id}:${index}`;

      for (const rule of rules) {
        events.emit('element.measure.started', 'started', elementOperation, {
          selector: entry.selector, ruleId: rule.id,
        }, context);
        const measurement = await measureElement(entry.element, rule);

        const record: CheckRecord = {
          viewportId: viewport.id,
          ruleId: rule.id,
          url,
          selector: entry.selector,
          elementKey: entry.identity.key,
          identity: entry.identity.identity,
          expected: rule,
          elementRect: measurement.elementRect,
          documentRect: measurement.documentRect,
          documentSize: measurement.documentSize,
          status: measurement.status,
          actual: measurement.status === 'skipped' ? null : measurement.actual,
          delta: null,
        };

        if (measurement.status === 'skipped') {
          record.reason = measurement.reason;
          events.emit('element.skipped', 'completed', elementOperation, {
            selector: entry.selector,
            reason: measurement.reason,
            elementRect: measurement.elementRect,
            documentRect: measurement.documentRect,
            ...(legacy ? {} : { elementKey: entry.identity.key }),
          }, context);
          events.emit('check.evaluated', 'instant', elementOperation, {
            selector: entry.selector, status: 'skipped', reason: measurement.reason,
          }, context);
          commit(record);
          continue;
        }

        const delta = difference(measurement.actual, rule.expected);
        record.delta = delta;
        events.emit('element.measured', 'completed', elementOperation, {
          selector: entry.selector,
          property: rule.property,
          actual: { value: measurement.actual, unit: rule.unit },
          delta,
          status: measurement.status,
          elementRect: measurement.elementRect,
          documentRect: measurement.documentRect,
          documentSize: measurement.documentSize,
          viewport,
          ...(legacy ? {} : { elementKey: entry.identity.key, identity: entry.identity.identity }),
        }, context);
        events.emit('check.evaluated', 'instant', elementOperation, {
          selector: entry.selector,
          ruleId: rule.id,
          status: measurement.status,
          expected: { value: rule.expected, unit: rule.unit, tolerance: rule.tolerance },
          delta,
        }, context);

        if (measurement.status === 'fail') {
          const identity = JSON.stringify([rule.id, url, entry.selector,
            [viewport.width, viewport.height, viewport.deviceScaleFactor]]);
          const id = 'f_' + sha256(identity).slice(0, 12);
          const evidenceOperation = legacy ? `op:evidence:${index}` : `op:evidence:${viewport.id}:${index}`;
          events.emit('evidence.capture.started', 'started', evidenceOperation, {
            selector: entry.selector, findingId: id,
          }, context);
          await assertUniqueSelector(entry.element, entry.selector);
          const screenshot = await capture(
            page, entry.element, measurement, outDir, id,
            legacy ? 'screenshots' : `viewports/${viewport.id}/screenshots`,
          );
          events.emit('evidence.captured', 'completed', evidenceOperation, {
            findingId: id,
            selector: entry.selector,
            path: screenshot.path,
            sha256: screenshot.sha256,
            highlightRect: screenshot.highlightRect,
            elementRect: measurement.elementRect,
            ...(legacy ? {} : { viewportId: viewport.id, elementKey: entry.identity.key }),
          }, context);
          record.id = id;
          record.screenshot = screenshot;
        }

        commit(record);
        if (measurement.status === 'fail') {
          events.emit('finding.recorded', 'instant', elementOperation, {
            id: record.id,
            selector: entry.selector,
            actual: { value: measurement.actual, unit: rule.unit },
            expected: rule.expected,
            delta,
            ...(legacy ? {} : { viewportId: viewport.id, elementKey: entry.identity.key }),
          }, context);
        }
      }
    }

    if (legacy) {
      events.emit('page.completed', 'completed', 'op:page', {
        status: 'ok', checks: report.checks.length,
      }, context);
    }
    void operationId;
  }

  function commit(record: CheckRecord): void {
    records.push(record);
    viewportReports.at(-1)?.checks.push(toV2Check(record, component));
  }

  function handleViewportError(
    viewport: ViewportEntry,
    report: ViewportReport,
    message: string,
    operationId: string,
    context: { viewportId: string },
    isLast: boolean,
  ): void {
    report.status = 'error';
    report.errorCode = errorCode(message);
    report.errorMessage = message;
    events.emit('error.raised', 'instant', operationId, {
      code: report.errorCode,
      message,
      scope: legacy ? 'run' : 'viewport',
      viewportId: viewport.id,
    }, context);
    void isLast;
  }

  const passed = records.filter(record => record.status === 'pass').length;
  const failed = records.filter(record => record.status === 'fail').length;
  const skipped = records.filter(record => record.status === 'skipped').length;
  const errors = viewportReports.filter(report => report.status === 'error').length;
  const durationMs = Date.now() - started;
  const exitCode = errors > 0 ? 2 : failed > 0 ? 1 : 0;

  events.emit('run.completed', 'completed', 'op:run', {
    summary: legacy
      ? { checked: records.length, passed, failed, skipped }
      : { viewports: viewportReports.length, checked: records.length, passed, failed, skipped, errors },
    complete: errors === 0,
    exitCode,
    durationMs,
  }, { viewportId: config.viewports[0]?.id });

  const runBase = {
    id: runId,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    toolVersion: require('../package.json').version,
    nodeVersion: process.versions.node,
    playwrightVersion: require('playwright/package.json').version,
    chromiumVersion: browser.version(),
    configSha256,
  };

  if (legacy) {
    const checks = records.map(record => toV1Check(record, config.viewports[0], component));
    const report: Report = {
      schemaVersion: '1',
      run: {
        id: runBase.id,
        startedAt: runBase.startedAt,
        durationMs: runBase.durationMs,
        toolVersion: runBase.toolVersion,
        nodeVersion: runBase.nodeVersion,
        playwrightVersion: runBase.playwrightVersion,
        chromiumVersion: runBase.chromiumVersion,
        configSha256: runBase.configSha256,
      },
      summary: { checked: checks.length, passed, failed, skipped },
      checks,
      findings: checks.filter((check): check is Finding => check.status === 'fail'),
    };
    return report;
  }

  const checksV2 = records.map(record => toV2Check(record, component));
  const reportV2: ReportV2 = {
    schemaVersion: '2',
    run: { ...runBase, complete: errors === 0 },
    summary: {
      viewports: viewportReports.length,
      checked: checksV2.length,
      passed,
      failed,
      skipped,
      errors,
    },
    viewports: viewportReports,
    checks: checksV2,
    findings: checksV2.filter((check): check is FindingV2 =>
      check.status === 'fail' && Boolean(check.id) && Boolean(check.screenshot)),
  };
  return reportV2;
}

function errorCode(message: string): string {
  if (/HTTP \d+/.test(message)) return 'load_failed';
  if (/Selector validation failed/.test(message)) return 'selector_ambiguous';
  if (/invalid CSS selector/.test(message)) return 'invalid_selector';
  if (/Evidence changed element geometry/.test(message)) return 'evidence_unstable';
  if (/outside the document bounds/.test(message)) return 'evidence_out_of_bounds';
  return 'audit_failed';
}
