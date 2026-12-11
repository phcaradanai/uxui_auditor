import { createRequire } from 'node:module';
import type {
  CheckStatusV3, CheckV3, ComponentCoverage, CoverageV3, ExcludedElement, FindingV3,
  IdentityInfo, PropertyCoverage, ReportV3, Screenshot, ViewportEntry, ViewportReportV3,
} from './contracts.js';
import { resolveRules, ruledProperties, type Catalog, type CatalogComponent } from './catalog.js';
import {
  PROPERTIES, PROPERTY_IDS, compareValues, readProperty, snapshotInPage, type StyleSnapshot,
} from './properties.js';
import { launchBrowser, matchSelector, openViewport, pageDocumentSize } from './browser.js';
import { assertUniqueSelector, uniqueSelector } from './selector.js';
import { elementIdentity, markAmbiguity } from './identity.js';
import { capture, capturePage, sha256 } from './evidence.js';
import { nullEventSink, type EventSink } from './events.js';
import type { Measurement } from './browser.js';

const require = createRequire(import.meta.url);

export interface CatalogAuditOptions {
  runId: string;
  catalogSha256: string;
  events?: EventSink;
  capturePage?: boolean;
}

interface ClassifiedElement {
  element: import('playwright').ElementHandle<Element>;
  selector: string;
  component: CatalogComponent;
  order: number;
  exclusion: string | null;
}

function errorCode(message: string): string {
  if (/HTTP \d+/.test(message)) return 'load_failed';
  if (/Selector validation failed/.test(message)) return 'selector_ambiguous';
  if (/invalid CSS selector/.test(message)) return 'invalid_selector';
  if (/Evidence changed element geometry/.test(message)) return 'evidence_unstable';
  if (/outside the document bounds/.test(message)) return 'evidence_out_of_bounds';
  return 'audit_failed';
}

/**
 * Assign every catalog-matching element to at most one component, in DOM order.
 * Catalog order decides: an element is never judged twice by two definitions.
 */
async function classify(page: import('playwright').Page, catalog: Catalog): Promise<ClassifiedElement[]> {
  const entries: ClassifiedElement[] = [];
  const seen = new Set<string>();

  for (const component of catalog.components) {
    const elements = await matchSelector(page, component.match);
    for (const element of elements) {
      const selector = await uniqueSelector(element);
      await assertUniqueSelector(element, selector);
      if (seen.has(selector)) continue;
      seen.add(selector);
      entries.push({ element, selector, component, order: -1, exclusion: null });
    }
  }

  const info = await page.evaluate(({ selectors, exclusions }) => {
    const all = Array.from(document.querySelectorAll('*'));
    const order = new Map(all.map((element, index) => [element, index]));
    return selectors.map((selector) => {
      const element = document.querySelector(selector);
      if (!element) return { index: -1, exclusion: null as string | null };
      let exclusion: string | null = null;
      for (const candidate of exclusions) {
        try {
          if (element.matches(candidate.match)) { exclusion = candidate.reason; break; }
        } catch { /* an invalid exclusion selector never hides a finding */ }
      }
      return { index: order.get(element) ?? -1, exclusion };
    });
  }, {
    selectors: entries.map(entry => entry.selector),
    exclusions: catalog.exclusions,
  });

  entries.forEach((entry, index) => {
    entry.order = info[index].index;
    entry.exclusion = info[index].exclusion;
  });
  entries.sort((a, b) => a.order - b.order);
  return entries;
}

interface Verdict {
  rule: ReturnType<typeof resolveRules>[number];
  status: CheckStatusV3;
  actual: { value: number | string; unit: string } | null;
  delta: number | null;
  reason?: string;
}

export async function auditCatalog(
  config: { target: { url: string }; viewports: ViewportEntry[] },
  raw: string,
  outDir: string,
  catalog: Catalog,
  options: CatalogAuditOptions,
): Promise<ReportV3> {
  const started = Date.now();
  const runId = options.runId;
  const events = options.events ?? nullEventSink();
  const configSha256 = sha256(raw);
  const toolchain = {
    node: process.versions.node,
    playwright: require('playwright/package.json').version,
    chromium: null as string | null,
  };

  events.emit('run.started', 'started', 'op:run', {
    runId,
    configSha256,
    configSchema: '3',
    catalog: {
      system: catalog.system,
      sha256: options.catalogSha256,
      confirmedBy: catalog.confirmedBy,
      confirmedAt: catalog.confirmedAt,
      components: catalog.components.length,
      rules: catalog.components.reduce((total, component) => total + component.rules.length, 0),
    },
    toolchain,
    plan: {
      url: config.target.url,
      viewports: config.viewports.map(viewport => ({
        id: viewport.id, label: viewport.label, width: viewport.width,
        height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor,
      })),
      components: catalog.components.map(component => ({
        id: component.id, name: component.name, match: component.match,
        rules: component.rules.map(rule => ({
          id: rule.id, property: rule.property, expected: rule.expected, unit: rule.unit,
          ...(rule.variants ? { variants: rule.variants } : {}),
          ...(rule.sizes ? { sizes: rule.sizes } : {}),
          ...(rule.viewports ? { viewports: rule.viewports } : {}),
        })),
      })),
    },
  });

  const browser = await launchBrowser();
  toolchain.chromium = browser.version();
  events.emit('browser.ready', 'instant', 'op:run', { chromium: browser.version(), url: config.target.url });

  const viewportReports: ViewportReportV3[] = [];
  const checks: CheckV3[] = [];
  const excluded: ExcludedElement[] = [];
  let errors = 0;

  try {
    for (const viewport of config.viewports) await runViewport(viewport);
  } finally {
    await browser.close();
  }

  async function runViewport(viewport: ViewportEntry): Promise<void> {
    const context = { viewportId: viewport.id };
    const operationId = `op:viewport:${viewport.id}`;
    const report: ViewportReportV3 = {
      id: viewport.id, label: viewport.label, width: viewport.width, height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor, status: 'ok', url: null,
      matched: 0, excluded: 0, checks: [],
    };
    viewportReports.push(report);

    events.emit('viewport.started', 'started', operationId, {
      viewportId: viewport.id, label: viewport.label,
      width: viewport.width, height: viewport.height,
    }, context);
    events.emit('page.started', 'started', 'op:page', { url: config.target.url }, context);
    const navigationStarted = Date.now();

    let page: import('playwright').Page;
    try {
      ({ page } = await openViewport(browser, config.target.url, viewport));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report.status = 'error';
      report.errorCode = errorCode(message);
      report.errorMessage = message;
      errors += 1;
      events.emit('error.raised', 'instant', operationId, {
        code: report.errorCode, message, scope: 'viewport', viewportId: viewport.id,
      }, context);
      events.emit('viewport.completed', 'completed', operationId, {
        viewportId: viewport.id, status: 'error', checks: 0, errorCode: report.errorCode,
      }, context);
      return;
    }

    try {
      const url = new URL(page.url());
      url.hash = '';
      events.emit('page.ready', 'instant', 'op:page', { url: url.href, waitedMs: Date.now() - navigationStarted }, context);

      const documentSize = await pageDocumentSize(page);
      if (options.capturePage) {
        const snapshot = await capturePage(page, outDir, documentSize, `viewports/${viewport.id}/page.png`);
        report.snapshot = { path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize };
        events.emit('page.captured', 'instant', 'op:page', {
          path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize,
        }, context);
      }
      report.url = url.href;

      await inspectPage(page, url.href, viewport, report, documentSize, context);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report.status = 'error';
      report.errorCode = errorCode(message);
      report.errorMessage = message;
      errors += 1;
      events.emit('error.raised', 'instant', operationId, {
        code: report.errorCode, message, scope: 'viewport', viewportId: viewport.id,
      }, context);
    } finally {
      await page.context().close().catch(() => {});
    }

    events.emit('viewport.completed', 'completed', operationId, {
      viewportId: viewport.id,
      status: report.status,
      checks: report.checks.length,
      findings: report.checks.filter(check => check.status === 'fail').length,
      ...(report.errorCode ? { errorCode: report.errorCode } : {}),
    }, context);
  }

  async function inspectPage(
    page: import('playwright').Page,
    url: string,
    viewport: ViewportEntry,
    report: ViewportReportV3,
    documentSize: { width: number; height: number },
    context: { viewportId: string },
  ): Promise<void> {
    const entries = await classify(page, catalog);

    const identities = new Map<ClassifiedElement, { key: string; identity: IdentityInfo }>();
    for (const entry of entries) {
      identities.set(entry, await elementIdentity(entry.element, entry.selector));
    }
    markAmbiguity([...identities.values()]);

    for (const [index, entry] of entries.entries()) {
      const identity = identities.get(entry)!;
      const operation = `op:element:${viewport.id}:${index}`;
      const component = entry.component;

      if (entry.exclusion) {
        report.excluded += 1;
        excluded.push({
          viewportId: viewport.id, elementKey: identity.key, selector: entry.selector,
          reason: entry.exclusion, matchedComponents: [component.id],
        });
        events.emit('element.excluded', 'instant', operation, {
          selector: entry.selector, elementKey: identity.key,
          componentId: component.id, reason: entry.exclusion,
        }, context);
        continue;
      }

      const attributes = await entry.element.evaluate(node => ({
        variant: node.getAttribute('data-variant') ?? 'default',
        size: node.getAttribute('data-size') ?? 'regular',
      }));
      report.matched += 1;

      events.emit('element.matched', 'instant', operation, {
        selector: entry.selector, index, total: entries.length, selectorMatchCount: 1,
        componentId: component.id, component: component.name,
        variant: attributes.variant, size: attributes.size,
        elementKey: identity.key, identity: identity.identity,
      }, context);

      const rules = resolveRules(component, {
        variant: attributes.variant, size: attributes.size, viewportId: viewport.id,
      });
      const snapshot = await entry.element.evaluate(snapshotInPage) as StyleSnapshot;

      // Measure every applicable property first, then judge, then capture evidence once.
      const verdicts: Verdict[] = [];
      for (const rule of rules) {
        events.emit('element.measure.started', 'started', operation, {
          selector: entry.selector, property: rule.property, ruleId: rule.id,
        }, context);

        if (snapshot.hidden) {
          verdicts.push({ rule, status: 'skipped', actual: null, delta: null, reason: snapshot.hidden });
          events.emit('element.skipped', 'completed', operation, {
            selector: entry.selector, property: rule.property, reason: snapshot.hidden,
            elementKey: identity.key,
          }, context);
          continue;
        }

        const read = readProperty(snapshot, rule.property);
        if (!read.ok) {
          verdicts.push({ rule, status: 'unsupported', actual: null, delta: null, reason: `${read.code}: ${read.reason}` });
          events.emit('element.measured', 'completed', operation, {
            selector: entry.selector, property: rule.property, status: 'unsupported',
            reason: read.code, elementKey: identity.key, source: PROPERTIES[rule.property].source,
          }, context);
          continue;
        }

        const comparison = compareValues(rule.property, read.value, rule.expected, rule.tolerance);
        const status: CheckStatusV3 = comparison.withinTolerance
          ? 'pass'
          : identity.identity.ambiguous ? 'ambiguous' : 'fail';
        const actual = { value: read.value, unit: rule.unit };
        verdicts.push({
          rule, status, actual, delta: comparison.delta,
          ...(status === 'ambiguous' ? { reason: 'identity-ambiguous' } : {}),
        });

        events.emit('element.measured', 'completed', operation, {
          selector: entry.selector,
          property: rule.property,
          unit: rule.unit,
          source: PROPERTIES[rule.property].source,
          actual,
          delta: comparison.delta,
          status,
          elementKey: identity.key,
          elementRect: snapshot.rect,
          documentRect: snapshot.documentRect,
          documentSize,
          variant: attributes.variant,
          size: attributes.size,
        }, context);
        events.emit('check.evaluated', 'instant', operation, {
          selector: entry.selector, ruleId: rule.id, property: rule.property,
          componentId: component.id, status,
          expected: { value: rule.expected, unit: rule.unit, tolerance: rule.tolerance },
          delta: comparison.delta,
        }, context);
      }

      const checkFor = (verdict: Verdict): CheckV3 => ({
        viewportId: viewport.id,
        componentId: component.id,
        component: component.name,
        variant: attributes.variant,
        size: attributes.size,
        elementKey: identity.key,
        identity: identity.identity,
        selector: entry.selector,
        selectorMatchCount: 1,
        url,
        ruleId: verdict.rule.id,
        property: verdict.rule.property,
        unit: verdict.rule.unit,
        source: PROPERTIES[verdict.rule.property].source,
        expected: {
          value: verdict.rule.expected, unit: verdict.rule.unit,
          tolerance: verdict.rule.tolerance, source: 'user-confirmed',
        },
        actual: verdict.actual,
        delta: verdict.delta,
        status: verdict.status,
        ...(verdict.reason ? { reason: verdict.reason } : {}),
        elementRect: snapshot.rect,
      });

      // One evidence capture per element, shared by all its failing properties.
      let screenshot: Screenshot | null = null;
      const failing = verdicts.filter(verdict => verdict.status === 'fail');
      if (failing.length && !snapshot.hidden) {
        const evidenceOperation = `op:evidence:${viewport.id}:${index}`;
        events.emit('evidence.capture.started', 'started', evidenceOperation, {
          selector: entry.selector, properties: failing.map(verdict => verdict.rule.property),
        }, context);
        try {
          const anchor = findingId(failing[0].rule.id, url, entry.selector, viewport);
          const measurement = {
            elementRect: snapshot.rect,
            documentRect: snapshot.documentRect,
            documentSize,
          } as unknown as Measurement;
          screenshot = await capture(page, entry.element, measurement, outDir, anchor,
            `viewports/${viewport.id}/screenshots`);
          events.emit('evidence.captured', 'completed', evidenceOperation, {
            findingId: anchor, selector: entry.selector, path: screenshot.path,
            sha256: screenshot.sha256, highlightRect: screenshot.highlightRect,
            viewportId: viewport.id, elementKey: identity.key,
          }, context);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          events.emit('error.raised', 'instant', evidenceOperation, {
            code: errorCode(message), message, scope: 'evidence',
            viewportId: viewport.id, selector: entry.selector,
          }, context);
        }
      }

      for (const verdict of verdicts) {
        const check = checkFor(verdict);
        if (verdict.status === 'fail') {
          check.id = findingId(verdict.rule.id, url, entry.selector, viewport);
          if (screenshot) check.screenshot = screenshot;
          else check.reason = 'evidence-unavailable';
        }
        checks.push(check);
        report.checks.push(check);
        if (verdict.status === 'fail') {
          events.emit('finding.recorded', 'instant', operation, {
            id: check.id, selector: entry.selector, property: verdict.rule.property,
            ruleId: verdict.rule.id, componentId: component.id,
            actual: verdict.actual, expected: verdict.rule.expected, delta: verdict.delta,
            viewportId: viewport.id, elementKey: identity.key,
            evidence: screenshot ? 'captured' : 'unavailable',
          }, context);
        }
      }
    }
  }

  function findingId(ruleId: string, url: string, selector: string, viewport: ViewportEntry): string {
    const identity = JSON.stringify([ruleId, url, selector,
      [viewport.width, viewport.height, viewport.deviceScaleFactor]]);
    return 'f_' + sha256(identity).slice(0, 12);
  }

  const passed = checks.filter(check => check.status === 'pass').length;
  const failed = checks.filter(check => check.status === 'fail').length;
  const skipped = checks.filter(check => check.status === 'skipped').length;
  const unsupported = checks.filter(check => check.status === 'unsupported').length;
  const ambiguous = checks.filter(check => check.status === 'ambiguous').length;
  const durationMs = Date.now() - started;

  const coverage = buildCoverage();
  const findings: FindingV3[] = checks
    .filter((check): check is CheckV3 & { status: 'fail'; id: string; actual: NonNullable<CheckV3['actual']>; delta: number } =>
      check.status === 'fail' && typeof check.id === 'string'
      && check.actual !== null && typeof check.delta === 'number')
    .map(check => ({ ...check, status: 'fail' as const, ...(check.screenshot ? { screenshot: check.screenshot } : {}) }));

  events.emit('run.completed', 'completed', 'op:run', {
    summary: {
      viewports: viewportReports.length,
      components: catalog.components.length,
      checked: checks.length,
      passed, failed, skipped, unsupported, ambiguous,
      excluded: excluded.length,
      errors,
    },
    complete: errors === 0,
    exitCode: errors > 0 ? 2 : failed > 0 ? 1 : 0,
    durationMs,
  });

  return {
    schemaVersion: '3',
    run: {
      id: runId,
      startedAt: new Date(started).toISOString(),
      durationMs,
      complete: errors === 0,
      toolVersion: require('../package.json').version,
      nodeVersion: process.versions.node,
      playwrightVersion: require('playwright/package.json').version,
      chromiumVersion: browser.version(),
      configSha256,
      catalog: {
        system: catalog.system,
        sha256: options.catalogSha256,
        confirmedBy: catalog.confirmedBy,
        confirmedAt: catalog.confirmedAt,
        version: catalog.schemaVersion,
      },
    },
    summary: {
      viewports: viewportReports.length,
      components: catalog.components.length,
      checked: checks.length,
      passed, failed, skipped, unsupported, ambiguous,
      excluded: excluded.length,
      errors,
    },
    viewports: viewportReports,
    coverage,
    checks,
    findings,
  };

  function buildCoverage(): CoverageV3 {
    const components: ComponentCoverage[] = catalog.components.map((component) => {
      const componentChecks = checks.filter(check => check.componentId === component.id);
      const ruled = ruledProperties(component);
      const properties: PropertyCoverage[] = [...ruled.entries()].map(([property, rules]) => {
        const matching = componentChecks.filter(check => check.property === property);
        return {
          property,
          ruleId: rules[0].id,
          inspected: matching.length,
          passed: matching.filter(check => check.status === 'pass').length,
          failed: matching.filter(check => check.status === 'fail').length,
          skipped: matching.filter(check => check.status === 'skipped').length,
          unsupported: matching.filter(check => check.status === 'unsupported').length,
          ambiguous: matching.filter(check => check.status === 'ambiguous').length,
        };
      });
      return {
        id: component.id,
        name: component.name,
        matched: new Set(componentChecks.map(check => `${check.viewportId}:${check.elementKey}`)).size,
        excluded: excluded.filter(item => item.matchedComponents.includes(component.id)).length,
        properties,
        unruled: PROPERTY_IDS.filter(property => !ruled.has(property)),
      };
    });

    const unruledTotal = components.reduce((total, component) => total + component.unruled.length, 0);
    const inspectedElements = new Set(checks.map(check => `${check.viewportId}:${check.elementKey}`)).size;
    const failedViewports = viewportReports.filter(viewport => viewport.status === 'error').length;
    const statement = [
      `${viewportReports.length} viewport${viewportReports.length === 1 ? '' : 's'} of one page.`,
      `${catalog.components.length} components matched against ${catalog.components.reduce((total, component) => total + component.rules.length, 0)} confirmed rules.`,
      `${inspectedElements} element${inspectedElements === 1 ? '' : 's'} inspected.`,
      excluded.length ? `${excluded.length} excluded by the catalog.` : null,
      unruledTotal ? `${unruledTotal} supported properties have no confirmed rule and were NOT inspected.` : null,
      failedViewports ? `${failedViewports} viewport${failedViewports === 1 ? '' : 's'} failed; coverage is incomplete.` : null,
    ].filter(Boolean).join(' ');

    return {
      statement,
      totals: {
        elementsMatched: viewportReports.reduce((total, viewport) => total + viewport.matched, 0),
        elementsInspected: inspectedElements,
        checks: checks.length,
        failed,
        excluded: excluded.length,
        unruledProperties: unruledTotal,
      },
      components,
      excluded,
    };
  }
}
