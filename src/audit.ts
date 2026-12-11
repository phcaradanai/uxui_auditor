import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Config, Check, Finding, Report } from './contracts.js';
import { difference, measureInputs, openPage } from './browser.js';
import { assertUniqueSelector, uniqueSelector } from './selector.js';
import { capture, sha256 } from './evidence.js';

const require = createRequire(import.meta.url);

export async function audit(config: Config, raw: string, outDir: string): Promise<Report> {
  const started = Date.now();
  const { browser, page } = await openPage(config);
  try {
    const [component] = config.components;
    const [rule] = component.rules;
    const url = new URL(page.url());
    url.hash = '';
    const viewport = config.viewport;
    const measurements = await measureInputs(page, config);
    const verified = [];
    for (const measurement of measurements) {
      const selector = await uniqueSelector(measurement.element);
      const selectorMatchCount = await assertUniqueSelector(measurement.element, selector);
      verified.push({ measurement, selector, selectorMatchCount });
    }

    const checks: Check[] = [];
    const findings: Finding[] = [];
    let passed = 0;
    let skipped = 0;
    for (const { measurement, selector, selectorMatchCount } of verified) {
      const base = {
        ruleId: rule.id, component: component.component, size: component.size,
        url: url.href, selector, selectorMatchCount, viewport, property: rule.property,
        expected: { value: rule.expected, unit: rule.unit, tolerance: rule.tolerance, source: rule.source },
        elementRect: measurement.elementRect,
      };

      if (measurement.status === 'skipped') {
        checks.push({ ...base, status: 'skipped', actual: null, delta: null, reason: measurement.reason });
        skipped++;
        continue;
      }

      const actual = { value: measurement.actual, unit: rule.unit };
      const delta = difference(actual.value, rule.expected);
      if (measurement.status === 'pass') {
        checks.push({ ...base, status: 'pass', actual, delta });
        passed++;
        continue;
      }

      const identity = JSON.stringify([rule.id, url.href, selector,
        [viewport.width, viewport.height, viewport.deviceScaleFactor]]);
      const id = 'f_' + sha256(identity).slice(0, 12);
      await assertUniqueSelector(measurement.element, selector);
      const screenshot = await capture(page, measurement.element, measurement, outDir, id);
      const finding: Finding = { ...base, id, status: 'fail', actual, delta, screenshot };
      checks.push(finding);
      findings.push(finding);
    }

    return {
      schemaVersion: config.schemaVersion,
      run: {
        id: randomUUID(),
        startedAt: new Date(started).toISOString(),
        durationMs: Date.now() - started,
        toolVersion: require('../package.json').version,
        nodeVersion: process.versions.node,
        playwrightVersion: require('playwright/package.json').version,
        chromiumVersion: browser.version(),
        configSha256: sha256(raw),
      },
      summary: { checked: checks.length, passed, failed: findings.length, skipped },
      checks,
      findings,
    };
  } finally {
    await browser.close();
  }
}
