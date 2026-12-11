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
  schemaVersion: '1' | '2';
  target: { url: string };
  viewports: ViewportEntry[];
  components: Component[];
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

export type AnyReport = Report | ReportV2;
