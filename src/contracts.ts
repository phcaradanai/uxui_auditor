export interface Viewport {
  width: 1280;
  height: 800;
  deviceScaleFactor: 1;
}

export interface Rule {
  id: string;
  property: 'height';
  expected: number;
  unit: 'px';
  tolerance: number;
  source: 'user-confirmed';
}

export interface Config {
  schemaVersion: '1';
  target: { url: string };
  viewport: Viewport;
  components: [{
    id: string;
    component: 'Input';
    size: 'regular';
    match: string;
    rules: [Rule];
  }];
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
