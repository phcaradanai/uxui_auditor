import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
import { CauseInspector, type AttributionResult } from './root-cause.js';
import type { CauseCounterfactualV4, CauseV4, ReportV4 } from './contracts.js';
import type { Measurement } from './browser.js';
import {
  captureSupplementalPage, pageStateSignature, rasterSizeOfPng, writeSupplementalManifest,
  DEFAULT_DENSITY, SUPPLEMENTAL_KIND, SUPPLEMENTAL_SCHEMA_VERSION,
  type SupplementalCounterfactualEntry, type SupplementalManifest, type SupplementalPageArtifact,
} from './supplemental.js';

const require = createRequire(import.meta.url);

export interface CatalogAuditOptions {
  runId: string;
  catalogSha256: string;
  events?: EventSink;
  capturePage?: boolean;
  /** Root-cause analysis. Absent means the run produces a schema-3 report without causes. */
  analysis?: { rootCause: boolean; counterfactual: boolean };
  /**
   * Supplemental evidence (Phase 4.1.5). Both default to off: a run without this option produces
   * exactly the same report, events and canonical images as before.
   */
  evidence?: { highResolution?: boolean; counterfactualVisuals?: boolean };
}

interface PendingCause {
  causeId: string;
  viewportId: string;
  elementKey: string;
  selector: string;
  property: string;
  expectedCssValue: string;
  findingId: string;
  ruleId: string;
  measured: number | string;
  expected: number | string;
  result: AttributionResult;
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

function expectedCssValue(expected: number | string, unit: string): string {
  return unit === 'px' ? String(expected) + 'px' : String(expected);
}

/** Deterministic cause identity: the declaration, or the element for inline/layout causes. */
function causeIdentity(
  result: AttributionResult, property: string, selector: string, elementKey: string,
): string {
  const declaration = result.declaration;
  const basis = declaration
    ? [result.kind, property,
      declaration.inline ? elementKey : declaration.file,
      declaration.line ?? -1, declaration.column ?? -1,
      declaration.inline ? '' : declaration.selector, declaration.value]
    : [result.kind, property, elementKey, result.reason ?? 'none', selector];
  return 'c_' + sha256(JSON.stringify(basis)).slice(0, 12);
}

export async function auditCatalog(
  config: { target: { url: string }; viewports: ViewportEntry[] },
  raw: string,
  outDir: string,
  catalog: Catalog,
  options: CatalogAuditOptions,
): Promise<ReportV3 | ReportV4> {
  const started = Date.now();
  /** First time root-cause analysis touches the page; report.analysis.durationMs is measured from here. */
  let analysisStartedAt: number | null = null;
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
  const pendingCauses: PendingCause[] = [];
  const analysis = options.analysis?.rootCause ? options.analysis : null;
  // Supplemental capture is opt-in and additive: with both flags off nothing below runs and the
  // run is byte-identical to a Phase 4.1.4 run.
  const evidence = {
    highResolution: Boolean(options.evidence?.highResolution),
    counterfactualVisuals: Boolean(options.evidence?.counterfactualVisuals),
  };
  const supplemental = evidence.highResolution || evidence.counterfactualVisuals;
  const supplementalPages: SupplementalPageArtifact[] = [];
  const supplementalCounterfactuals: SupplementalCounterfactualEntry[] = [];
  const supplementalProblems: string[] = [];
  let errors = 0;

  const counterfactuals = new Map<string, CauseCounterfactualV4>();
  /** Visual experiment records keyed by cause, collected when counterfactual visuals are on. */
  const visualRecords = new Map<string, Omit<SupplementalCounterfactualEntry, 'affectedCount'>>();
  /** The representative finding per cause; also the fallback for causes with no experiment. */
  const representatives = new Map<string, PendingCause>();

  try {
    for (const viewport of config.viewports) await runViewport(viewport);
    if (analysis?.counterfactual) await runCounterfactuals();
  } finally {
    await browser.close();
  }

  /**
   * Counterfactual verification: each cause is re-tested in a fresh context by replacing the
   * winning declaration with the confirmed expectation and re-measuring. The audited pages
   * and their evidence are never touched.
   */
  async function runCounterfactuals(): Promise<void> {
    if (analysisStartedAt === null) analysisStartedAt = Date.now();
    // pendingCauses is filled while the viewports run, so the representatives are collected here,
    // after every viewport has been inspected.
    for (const pending of pendingCauses) {
      if (!representatives.has(pending.causeId)) representatives.set(pending.causeId, pending);
    }
    let budget = 12;
    for (const [causeId, pending] of representatives) {
      if (budget-- <= 0) break;
      if (!pending.result.declaration) continue;
      const viewport = config.viewports.find(entry => entry.id === pending.viewportId);
      if (!viewport) continue;
      try {
        const { context, page } = await openViewport(browser, config.target.url, viewport);
        try {
          const inspector = new CauseInspector(await context.newCDPSession(page), page);
          await inspector.start();
          if (evidence.counterfactualVisuals) {
            const { evidence: numeric, visuals } = await inspector.counterfactualWithVisuals(
              page, pending.selector, pending.property, pending.result.declaration,
              pending.expectedCssValue,
              {
                outDir,
                causeId,
                findingId: pending.findingId,
                viewportId: pending.viewportId,
                density: DEFAULT_DENSITY,
              },
            );
            counterfactuals.set(causeId, numeric);
            visualRecords.set(causeId, visuals);
            events.emit('cause.counterfactual.visual', 'instant', `op:cause:${causeId}`, {
              causeId,
              outcome: visuals.outcome,
              aligned: visuals.aligned,
              before: visuals.images.before?.path ?? null,
              after: visuals.images.after?.path ?? null,
              representative: pending.selector,
              viewportId: pending.viewportId,
            });
          } else {
            counterfactuals.set(causeId, await inspector.counterfactual(
              page, pending.selector, pending.property, pending.result.declaration, pending.expectedCssValue,
            ));
          }
        } finally {
          await context.close().catch(() => {});
        }
      } catch (error) {
        /* a counterfactual that cannot run is simply absent; the cause stays as attributed */
        const message = error instanceof Error ? error.message : String(error);
        supplementalProblems.push(`cause ${causeId}: ${message}`);
        events.emit('error.raised', 'instant', `op:cause:${causeId}`, {
          code: 'counterfactual_visual_failed', message, scope: 'analysis', viewportId: pending.viewportId,
        });
      }
    }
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
      // A high-resolution page artifact describes the canonical snapshot, so requesting it also
      // captures the canonical page snapshot when the standard flag was not passed.
      if (options.capturePage || evidence.highResolution) {
        const canonicalState = evidence.highResolution ? await pageStateSignature(page) : null;
        const snapshot = await capturePage(page, outDir, documentSize, `viewports/${viewport.id}/page.png`);
        report.snapshot = { path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize };
        events.emit('page.captured', 'instant', 'op:page', {
          path: snapshot.path, sha256: snapshot.sha256, documentSize: snapshot.documentSize,
        }, context);
        if (evidence.highResolution && canonicalState) {
          try {
            const canonicalBytes = await readFile(join(outDir, snapshot.path));
            const { artifact, problem } = await captureSupplementalPage(page, {
              outDir,
              runId,
              viewport: { id: viewport.id, width: viewport.width, height: viewport.height },
              documentSize,
              canonical: {
                path: snapshot.path,
                sha256: snapshot.sha256,
                raster: rasterSizeOfPng(canonicalBytes),
              },
              environment: {
                devicePixelRatio: canonicalState.devicePixelRatio,
                chromium: browser.version(),
                reducedMotion: 'reduce',
                colorScheme: 'light',
                locale: 'en-US',
                timezoneId: 'UTC',
                viewport: { width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor },
              },
              density: DEFAULT_DENSITY,
              canonicalState,
            });
            supplementalPages.push(artifact);
            if (problem) supplementalProblems.push(`viewport ${viewport.id}: ${problem}`);
            events.emit('page.highres.captured', 'instant', 'op:page', {
              viewportId: viewport.id,
              path: artifact.path,
              sha256: artifact.sha256,
              raster: artifact.raster,
              density: artifact.density,
              equivalent: artifact.compatibility.equivalent,
            }, context);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            supplementalProblems.push(`viewport ${viewport.id}: ${message}`);
            events.emit('error.raised', 'instant', 'op:page', {
              code: 'highres_unavailable', message, scope: 'evidence', viewportId: viewport.id,
            }, context);
          }
        }
      }
      report.url = url.href;

      let causeInspector: CauseInspector | null = null;
      if (analysis) {
        try {
          causeInspector = new CauseInspector(await page.context().newCDPSession(page), page);
          await causeInspector.start();
        } catch { causeInspector = null; }
      }
      await inspectPage(page, url.href, viewport, report, documentSize, context, causeInspector);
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
    causeInspector: CauseInspector | null,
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

      const identifySpec = {
        variant: component.identify?.variant ?? [{ attribute: 'data-variant' }],
        size: component.identify?.size ?? [{ attribute: 'data-size' }],
      };
      const classification = await entry.element.evaluate((node, spec) => {
        const resolve = (rules: { attribute?: string; className?: string; selector?: string; value?: string }[]) => {
          if (!rules || rules.length === 0) return { value: null, ambiguous: false, source: null, reason: null };
          const attributes = new Set<string>();
          const inferred: string[] = [];
          for (const rule of rules) {
            if (rule.attribute) {
              const value = node.getAttribute(rule.attribute);
              if (value) attributes.add(value);
            } else if (rule.className) {
              if (rule.value && node.classList.contains(rule.className)) inferred.push(rule.value);
            } else if (rule.selector) {
              if (rule.value && node.matches(rule.selector)) inferred.push(rule.value);
            }
          }
          const found = [...attributes];
          if (found.length > 1) {
            return { value: found[0], ambiguous: true, source: 'attribute', reason: 'conflicting-attributes' };
          }
          if (found.length === 1) {
            if (inferred.length && !inferred.includes(found[0])) {
              return { value: found[0], ambiguous: true, source: 'attribute', reason: 'attribute-and-class-disagree' };
            }
            return { value: found[0], ambiguous: false, source: 'attribute', reason: null };
          }
          if (inferred.length) return { value: inferred[0], ambiguous: false, source: 'class', reason: null };
          return { value: null, ambiguous: false, source: null, reason: null };
        };
        return { variant: resolve(spec.variant), size: resolve(spec.size) };
      }, identifySpec);
      const attributes = {
        variant: classification.variant.value ?? 'default',
        size: classification.size.value ?? 'regular',
      };
      const classificationAmbiguous = classification.variant.ambiguous || classification.size.ambiguous;
      const classificationReason = classification.variant.reason ?? classification.size.reason ?? null;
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
        const ambiguousReason = classificationAmbiguous ? 'classification-ambiguous'
          : identity.identity.ambiguous ? 'identity-ambiguous' : null;
        const status: CheckStatusV3 = comparison.withinTolerance
          ? 'pass'
          : ambiguousReason ? 'ambiguous' : 'fail';
        const actual = { value: read.value, unit: rule.unit };
        verdicts.push({
          rule, status, actual, delta: comparison.delta,
          ...(status === 'ambiguous' && ambiguousReason ? { reason: ambiguousReason } : {}),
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
          if (analysis && causeInspector) {
            try {
              if (analysisStartedAt === null) analysisStartedAt = Date.now();
              const result = await causeInspector.attribute(entry.selector, verdict.rule.property);
              const causeId = causeIdentity(result, verdict.rule.property, entry.selector, identity.key);
              check.causeId = causeId;
              pendingCauses.push({
                causeId,
                viewportId: viewport.id,
                elementKey: identity.key,
                selector: entry.selector,
                property: verdict.rule.property,
                expectedCssValue: expectedCssValue(verdict.rule.expected, verdict.rule.unit),
                findingId: check.id,
                ruleId: verdict.rule.id,
                measured: verdict.actual?.value ?? '',
                expected: verdict.rule.expected,
                result,
              });
            } catch { /* attribution failure must not lose the finding */ }
          }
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
  const analysisDuration = analysis ? Math.max(0, Date.now() - (analysisStartedAt ?? started)) : 0;
  /** Group findings by verified cause identity. Findings are never merged or dropped. */
  function buildCauses(): CauseV4[] {
    const map = new Map<string, CauseV4>();
    for (const pending of pendingCauses) {
      const result = pending.result;
      const affected = {
        viewportId: pending.viewportId,
        findingId: pending.findingId,
        elementKey: pending.elementKey,
        selector: pending.selector,
        property: pending.property,
        measured: pending.measured,
        expected: pending.expected,
      };
      const existing = map.get(pending.causeId);
      if (existing) {
        existing.affected.push(affected);
        if (!existing.viewports.includes(pending.viewportId)) existing.viewports.push(pending.viewportId);
        continue;
      }
      map.set(pending.causeId, {
        id: pending.causeId,
        kind: result.kind,
        attribution: result.attribution,
        property: pending.property,
        explanation: result.explanation,
        ...(result.reason ? { reason: result.reason } : {}),
        declaration: result.declaration,
        competing: result.competing.map(entry => ({ ...entry })),
        inheritedFrom: result.inheritedFrom,
        counterfactual: counterfactuals.get(pending.causeId) ?? null,
        affected: [affected],
        viewports: [pending.viewportId],
        media: result.declaration?.media ?? [],
      });
    }
    return [...map.values()];
  }
  const causes = analysis ? buildCauses() : [];
  const findings: FindingV3[] = checks
    .filter((check): check is CheckV3 & { status: 'fail'; id: string; actual: NonNullable<CheckV3['actual']>; delta: number } =>
      check.status === 'fail' && typeof check.id === 'string'
      && check.actual !== null && typeof check.delta === 'number')
    .map(check => ({ ...check, status: 'fail' as const, ...(check.screenshot ? { screenshot: check.screenshot } : {}) }));

  if (analysis) {
    for (const cause of causes) {
      events.emit('cause.attributed', 'instant', `op:cause:${cause.id}`, {
        causeId: cause.id,
        kind: cause.kind,
        attribution: cause.attribution,
        property: cause.property,
        explanation: cause.explanation,
        reason: cause.reason,
        declaration: cause.declaration,
        competing: cause.competing.slice(0, 4).map(entry => ({
          selector: entry.selector, text: entry.text, file: entry.file, line: entry.line,
          matches: entry.matches, specificity: entry.specificity, layer: entry.layer,
        })),
        affected: cause.affected.length,
        viewports: cause.viewports,
        media: cause.media,
      });
      if (cause.counterfactual) {
        events.emit('cause.counterfactual', 'instant', `op:cause:${cause.id}`, {
          causeId: cause.id,
          ...cause.counterfactual,
        });
      }
    }
  }

  // ------------------------------------------------------------ supplemental sidecar
  //
  // Written only when supplemental evidence was requested. The report, the event log and the
  // canonical images are unaffected by it; the sidecar indexes the additive artifacts.
  if (supplemental) {
    const counterfactualEntries: SupplementalCounterfactualEntry[] = [];
    if (evidence.counterfactualVisuals && analysis) {
      for (const cause of causes) {
        const record = visualRecords.get(cause.id);
        if (record) {
          counterfactualEntries.push({ ...record, affectedCount: cause.affected.length });
          continue;
        }
        const representative = representatives.get(cause.id);
        const reason = !cause.declaration ? 'no-declaration'
          : representative?.result.declaration ? 'experiment-not-completed' : 'no-declaration';
        counterfactualEntries.push(unavailableCounterfactual(cause, representative, reason));
      }
    }
    const manifest: SupplementalManifest = {
      schemaVersion: SUPPLEMENTAL_SCHEMA_VERSION,
      kind: SUPPLEMENTAL_KIND,
      runId,
      createdAt: new Date().toISOString(),
      generator: {
        toolVersion: require('../package.json').version,
        node: process.versions.node,
        playwright: require('playwright/package.json').version,
        chromium: browser.version(),
      },
      capture: {
        method: 'cdp-page-capture-screenshot-clip',
        density: DEFAULT_DENSITY,
        densityUnit: 'rasterPxPerCssPx',
        cssToRaster: `rasterPx = (cssPx - originCss) * ${DEFAULT_DENSITY}`,
        canonicalDensity: 1,
        canonicalReplaced: false,
        sidecarOnly: true,
        highResolution: evidence.highResolution,
        counterfactualVisuals: evidence.counterfactualVisuals,
        analysisCounterfactual: Boolean(analysis?.counterfactual),
      },
      pages: supplementalPages,
      counterfactuals: counterfactualEntries,
    };
    await writeSupplementalManifest(outDir, manifest);
    events.emit('supplemental.written', 'completed', 'op:supplemental', {
      path: 'supplemental.json',
      pages: supplementalPages.length,
      counterfactuals: counterfactualEntries.length,
      equivalentPages: supplementalPages.filter((page) => page.compatibility.equivalent).length,
      problems: supplementalProblems,
    });
  }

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

  const reportV3: ReportV3 = {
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

  if (!analysis) return reportV3;

  const causeSummary = {
    total: causes.length,
    verified: causes.filter(cause => cause.attribution === 'verified').length,
    partial: causes.filter(cause => cause.attribution === 'partial').length,
    ambiguous: causes.filter(cause => cause.attribution === 'ambiguous').length,
    unsupported: causes.filter(cause => cause.attribution === 'unsupported').length,
    unattributed: causes.filter(cause => cause.attribution === 'unattributed').length,
    groupedFindings: causes.reduce((total, cause) => total + cause.affected.length, 0),
  };

  return {
    ...reportV3,
    schemaVersion: '4',
    run: {
      ...reportV3.run,
      analysis: {
        rootCause: true,
        counterfactual: Boolean(analysis?.counterfactual),
        durationMs: analysisDuration,
      },
    },
    summary: { ...reportV3.summary, causes: causeSummary },
    causes,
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

/** Sidecar entry for a cause whose visual experiment could not run: the numeric explanation stays. */
function unavailableCounterfactual(
  cause: CauseV4,
  representative: PendingCause | undefined,
  reason: string,
): SupplementalCounterfactualEntry {
  const expectedValue = representative?.expectedCssValue ?? '';
  return {
    causeId: cause.id,
    findingId: representative?.findingId ?? cause.affected[0]?.findingId ?? '',
    viewportId: representative?.viewportId ?? cause.affected[0]?.viewportId ?? '',
    selector: representative?.selector ?? cause.affected[0]?.selector ?? '',
    property: cause.property,
    representative: true,
    affectedCount: cause.affected.length,
    verificationScope: 'representative-element-only',
    declaration: cause.declaration ? {
      file: cause.declaration.file, line: cause.declaration.line, column: cause.declaration.column,
      selector: cause.declaration.selector, text: cause.declaration.text,
      value: cause.declaration.value, resolvedValue: cause.declaration.resolvedValue,
      layer: cause.declaration.layer, inline: cause.declaration.inline,
    } : null,
    experimental: representative ? {
      property: cause.property,
      value: expectedValue,
      text: `${cause.property}: ${expectedValue}`,
    } : null,
    before: { value: representative ? String(representative.measured) : null, rectCss: null, stable: true },
    expected: { value: expectedValue, unit: expectedValue.endsWith('px') ? 'px' : '' },
    after: { value: null, rectCss: null, stable: false },
    confirmed: false,
    outcome: 'unavailable',
    reason,
    aligned: false,
    alignment: null,
    images: { before: null, after: null },
    environment: {
      method: 'cdp-page-capture-screenshot-clip',
      isolated: true,
      devicePixelRatio: 1,
      density: DEFAULT_DENSITY,
      settleMs: 0,
      waitedMs: 0,
    },
    knownDifferences: ['the experiment was not run for this cause; no visual artifact exists'],
  };
}
