import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { parseConfig } from './config.js';
import { parseCatalog } from './catalog.js';
import { createEventLog, nullEventSink } from './events.js';
import { sha256 } from './evidence.js';
import { writeManifest } from './manifest.js';
import type { Config } from './contracts.js';

const require = createRequire(import.meta.url);

const TOOLCHAIN = {
  node: process.versions.node,
  playwright: require('playwright/package.json').version,
};

const ERROR_CODES: [RegExp, string][] = [
  [/HTTP \d+/, 'load_failed'],
  [/Selector validation failed/, 'selector_ambiguous'],
  [/invalid CSS selector/, 'invalid_selector'],
  [/Evidence changed element geometry/, 'evidence_unstable'],
  [/outside the document bounds/, 'evidence_out_of_bounds'],
];

function errorCode(message: string): string {
  for (const [pattern, code] of ERROR_CODES) if (pattern.test(message)) return code;
  return 'audit_failed';
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: 'config/m1.json' },
      out: { type: 'string', default: 'out' },
      'validate-config': { type: 'boolean' },
      // Studio-facing options. Default behaviour is unchanged when they are absent.
      record: { type: 'boolean' },
      'capture-page': { type: 'boolean' },
      'run-id': { type: 'string' },
      // Phase 4.1.5 supplemental evidence. Off by default: a standard audit pays nothing for it.
      'hi-res-capture': { type: 'boolean' },
      'counterfactual-visuals': { type: 'boolean' },
    },
  });

  const outDir = values.out!;
  let raw: string;
  let config: Config;
  try {
    raw = await readFile(values.config!, 'utf8');
    config = parseConfig(raw);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (values['validate-config']) {
    console.log('Valid config');
    return 0;
  }

  const record = Boolean(values.record);
  const runId = values['run-id'] ?? randomUUID();

  // Supplemental evidence: config block or flags, flags win. Only catalog runs (schema 3/4) have
  // a page snapshot and causes to extend; a legacy v1/v2 config ignores it with a note.
  const configEvidence = config.evidence;
  const requestedEvidence = {
    highResolution: Boolean(values['hi-res-capture'] || configEvidence?.highResolution),
    counterfactualVisuals: Boolean(values['counterfactual-visuals'] || configEvidence?.counterfactualVisuals),
  };
  const catalogRun = config.schemaVersion === '3' || config.schemaVersion === '4';
  if (!catalogRun && (requestedEvidence.highResolution || requestedEvidence.counterfactualVisuals)) {
    console.error('supplemental evidence is available for catalog configurations only (schemaVersion 3 or 4); ignored');
  }
  const evidence = catalogRun && (requestedEvidence.highResolution || requestedEvidence.counterfactualVisuals)
    ? requestedEvidence
    : null;

  // Schema 3 rules live in a confirmed catalog file, pinned by hash when the config says so.
  // This runs before any artifact is created: an unconfirmed catalog must produce nothing.
  let catalog;
  let catalogSha256: string | undefined;
  if (config.schemaVersion === '3' || config.schemaVersion === '4') {
    try {
      const catalogPath = resolve(config.catalog!.path);
      const catalogSource = await readFile(catalogPath, 'utf8');
      catalogSha256 = sha256(catalogSource);
      if (config.catalog!.sha256 && config.catalog!.sha256 !== catalogSha256) {
        throw new Error(`catalog.sha256 does not match ${config.catalog!.path} `
          + `(expected ${config.catalog!.sha256}, got ${catalogSha256})`);
      }
      catalog = parseCatalog(catalogSource);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
  }

  const events = record ? createEventLog(join(outDir, 'events.jsonl'), runId) : nullEventSink();

  let exitCode = 2;
  try {
    const [{ audit }, { writeReport }] = await Promise.all([
      import('./audit.js'), import('./report.js'),
    ]);
    const report = await audit(config, raw, outDir, {
      runId,
      events,
      capturePage: Boolean(values['capture-page']),
      ...(evidence ? { evidence } : {}),
      ...(catalog ? { catalog, catalogSha256 } : {}),
    });
    await writeReport(outDir, report);
    console.log(JSON.stringify(report.summary));
    const complete = report.schemaVersion === '1' ? true : report.run.complete;
    exitCode = complete ? (report.findings.length ? 1 : 0) : 2;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (record) {
      const code = errorCode(message);
      events.emit('error.raised', 'instant', 'op:run', { code, message });
      events.emit('run.failed', 'completed', 'op:run', { code, message });
    }
    console.error(message);
    exitCode = 2;
  } finally {
    events.close();
    if (record) {
      await writeManifest(outDir, {
        runId,
        status: exitCode === 2 ? 'failed' : 'completed',
        exitCode,
        toolchain: TOOLCHAIN,
        configSha256: sha256(raw),
        target: { url: config.target.url, viewports: config.viewports },
        eventCount: events.count,
        lastSeq: events.lastSeq,
      });
    }
  }
  return exitCode;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
