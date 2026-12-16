export interface Viewport {
  width: 1280;
  height: 800;
  deviceScaleFactor: 1;
}

/** A configurable viewport. Config schema v2 introduces lists of these. */
export interface ViewportEntry {
  id: string;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export interface Rule {
  id: string;
  property: 'height';
  expected: number;
  unit: 'px';
  tolerance: number;
  source: 'user-confirmed';
  /** Optional viewport scope. Absent means the rule applies to every viewport. */
  viewports?: string[];
}

export interface Component {
  id: string;
  component: 'Input';
  size: 'regular';
  match: string;
  rules: Rule[];
}

/**
 * Normalised configuration.
 *
 * Schema v1 (one `viewport`) is migrated on parse to a single-entry `viewports` list, so
 * the engine has one execution model. `schemaVersion` is retained because the *output*
 * shape depends on it: a v1 configuration still produces a byte-identical v1 report.
 */
export interface Config {
  schemaVersion: '1' | '2' | '3' | '4';
  target: { url: string };
  viewports: ViewportEntry[];
  /** Schema 1 and 2 carry their rules inline. */
  components: Component[];
  /** Schema 3 points at a confirmed catalog file. */
  catalog?: { path: string; sha256?: string };
  /** Schema 4 adds root-cause analysis on top of a catalog run. */
  analysis?: { rootCause: boolean; counterfactual: boolean };
  /** Schema 4 optional supplemental evidence (Phase 4.1.5); absent means both off. */
  evidence?: { highResolution?: boolean; counterfactualVisuals?: boolean };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Screenshot {
  path: string;
  highlightRect: Rect;
  sha256: string;
}

export type SkipReason = 'display-none' | 'visibility-hidden' | 'zero-size';

export type IdentityKind = 'id' | 'testid' | 'name' | 'aria-label' | 'structural';

export interface IdentityInfo {
  kind: IdentityKind;
  /** False when identity falls back to a structural path that may not survive layout changes. */
  stable: boolean;
  /** True when more than one element in the same viewport shares this key. */
  ambiguous: boolean;
}

// ---------------------------------------------------------------- report v1 (frozen)

interface CheckBase {
  ruleId: string;
  component: 'Input';
  size: 'regular';
  url: string;
  selector: string;
  selectorMatchCount: 1;
  viewport: Viewport;
  property: 'height';
  expected: { value: number; unit: 'px'; tolerance: number; source: 'user-confirmed' };
  elementRect: Rect;
}

interface MeasuredCheck extends CheckBase {
  actual: { value: number; unit: 'px' };
  delta: number;
}

export interface Finding extends MeasuredCheck {
  status: 'fail';
  id: string;
  screenshot: Screenshot;
}

export type Check = Finding | (MeasuredCheck & { status: 'pass' }) |
  (CheckBase & { status: 'skipped'; actual: null; delta: null; reason: SkipReason });

export interface Report {
  schemaVersion: '1';
  run: {
    id: string;
    startedAt: string;
    durationMs: number;
    toolVersion: string;
    nodeVersion: string;
    playwrightVersion: string;
    chromiumVersion: string;
    configSha256: string;
  };
  summary: { checked: number; passed: number; failed: number; skipped: number };
  checks: Check[];
  findings: Finding[];
}

// ---------------------------------------------------------------- report v2 (viewport aware)

export interface CheckV2 {
  viewportId: string;
  ruleId: string;
  component: 'Input';
  size: 'regular';
  url: string;
  selector: string;
  selectorMatchCount: 1;
  elementKey: string;
  identity: IdentityInfo;
  property: 'height';
  expected: { value: number; unit: 'px'; tolerance: number; source: 'user-confirmed' };
  elementRect: Rect;
  status: 'pass' | 'fail' | 'skipped';
  actual: { value: number; unit: 'px' } | null;
  delta: number | null;
  reason?: SkipReason;
  id?: string;
  screenshot?: Screenshot;
}

export interface FindingV2 extends CheckV2 {
  status: 'fail';
  actual: { value: number; unit: 'px' };
  delta: number;
  id: string;
  screenshot: Screenshot;
}

export interface ViewportSnapshot {
  path: string;
  sha256: string;
  documentSize: { width: number; height: number };
}

export interface ViewportReport {
  id: string;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  status: 'ok' | 'error';
  errorCode?: string;
  errorMessage?: string;
  url: string | null;
  snapshot?: ViewportSnapshot;
  checks: CheckV2[];
}

export interface ReportV2 {
  schemaVersion: '2';
  run: {
    id: string;
    startedAt: string;
    durationMs: number;
    complete: boolean;
    toolVersion: string;
    nodeVersion: string;
    playwrightVersion: string;
    chromiumVersion: string;
    configSha256: string;
  };
  summary: {
    viewports: number;
    checked: number;
    passed: number;
    failed: number;
    skipped: number;
    errors: number;
  };
  viewports: ViewportReport[];
  checks: CheckV2[];
  findings: FindingV2[];
}

export type AnyReport = Report | ReportV2 | ReportV3 | ReportV4;

// ---------------------------------------------------------------- report v3 (catalog driven)

export type CheckStatusV3 = 'pass' | 'fail' | 'skipped' | 'unsupported' | 'ambiguous';

export interface CheckV3 {
  viewportId: string;
  componentId: string;
  component: string;
  variant: string;
  size: string;
  elementKey: string;
  identity: IdentityInfo;
  selector: string;
  selectorMatchCount: 1;
  url: string;
  ruleId: string;
  property: string;
  unit: string;
  source: 'rendered' | 'computed';
  expected: { value: number | string; unit: string; tolerance: number; source: 'user-confirmed' };
  actual: { value: number | string; unit: string } | null;
  delta: number | null;
  status: CheckStatusV3;
  reason?: string;
  elementRect: Rect;
  id?: string;
  screenshot?: Screenshot;
  /** Present when root-cause analysis ran for this finding. */
  causeId?: string;
}

export interface FindingV3 extends CheckV3 {
  status: 'fail';
  actual: { value: number | string; unit: string };
  delta: number;
  id: string;
  /** Absent only when evidence capture itself failed; the reason field explains why. */

  screenshot?: Screenshot;
}

export interface ExcludedElement {
  viewportId: string;
  elementKey: string;
  selector: string;
  reason: string;
  matchedComponents: string[];
}

export interface PropertyCoverage {
  property: string;
  ruleId: string;
  inspected: number;
  passed: number;
  failed: number;
  skipped: number;
  unsupported: number;
  ambiguous: number;
}

export interface ComponentCoverage {
  id: string;
  name: string;
  matched: number;
  excluded: number;
  properties: PropertyCoverage[];
  /** Supported properties this component has no confirmed rule for, per viewport. */
  unruled: string[];
}

export interface CoverageV3 {
  statement: string;
  totals: {
    elementsMatched: number;
    elementsInspected: number;
    checks: number;
    failed: number;
    excluded: number;
    unruledProperties: number;
  };
  components: ComponentCoverage[];
  excluded: ExcludedElement[];
}

export interface ViewportReportV3 {
  id: string;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  status: 'ok' | 'error';
  errorCode?: string;
  errorMessage?: string;
  url: string | null;
  snapshot?: ViewportSnapshot;
  matched: number;
  excluded: number;
  checks: CheckV3[];
}

export interface ReportV3 {
  schemaVersion: '3';
  run: {
    id: string;
    startedAt: string;
    durationMs: number;
    complete: boolean;
    toolVersion: string;
    nodeVersion: string;
    playwrightVersion: string;
    chromiumVersion: string;
    configSha256: string;
    catalog: { system: string; sha256: string; confirmedBy: string; confirmedAt: string; version: string };
  };
  summary: {
    viewports: number;
    components: number;
    checked: number;
    passed: number;
    failed: number;
    skipped: number;
    unsupported: number;
    ambiguous: number;
    excluded: number;
    errors: number;
  };
  viewports: ViewportReportV3[];
  coverage: CoverageV3;
  checks: CheckV3[];
  findings: FindingV3[];
}

// ---------------------------------------------------------------- report v4 (root cause)

export type CauseAttribution = 'verified' | 'partial' | 'ambiguous' | 'unsupported' | 'unattributed';

export interface CauseDeclarationV4 {
  text: string;
  property: string;
  value: string;
  resolvedValue: string;
  important: boolean;
  origin: 'author' | 'user-agent' | 'user';
  layer: string | null;
  media: string[];
  selector: string;
  specificity: [number, number, number];
  file: string;
  line: number | null;
  column: number | null;
  rangeKnown: boolean;
  inline: boolean;
  embedded: boolean;
  varChain: string[];
}

export interface CauseCounterfactualV4 {
  attempted: boolean;
  applied: boolean;
  before: string | null;
  after: string | null;
  expected: string | null;
  confirmed: boolean;
  reason?: string;
}

export interface CauseAffectedV4 {
  viewportId: string;
  findingId: string;
  elementKey: string;
  selector: string;
  property: string;
  measured: number | string;
  expected: number | string;
}

export interface CauseV4 {
  id: string;
  kind: string;
  attribution: CauseAttribution;
  property: string;
  explanation: string;
  reason?: string;
  declaration: CauseDeclarationV4 | null;
  competing: (CauseDeclarationV4 & { matches: boolean })[];
  inheritedFrom: { selector: string; depth: number } | null;
  counterfactual: CauseCounterfactualV4 | null;
  affected: CauseAffectedV4[];
  viewports: string[];
  media: string[];
}

export interface ReportV4 extends Omit<ReportV3, 'schemaVersion' | 'summary' | 'run'> {
  schemaVersion: '4';
  run: ReportV3['run'] & {
    analysis: { rootCause: boolean; counterfactual: boolean; durationMs: number };
  };
  summary: ReportV3['summary'] & {
    causes: {
      total: number; verified: number; partial: number; ambiguous: number;
      unsupported: number; unattributed: number; groupedFindings: number;
    };
  };
  causes: CauseV4[];
}
