import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type RunStatus = 'completed' | 'failed';

export interface ManifestArtifact {
  role: 'events' | 'report-json' | 'report-html' | 'page-snapshot' | 'screenshot'
    | 'supplemental-manifest' | 'supplemental-page' | 'supplemental-counterfactual' | 'file';
  path: string;
  bytes: number;
  sha256: string;
}

export interface RunManifest {
  schemaVersion: '1';
  runId: string;
  createdAt: string;
  status: RunStatus;
  exitCode: number | null;
  toolchain: Record<string, unknown>;
  configSha256: string;
  target: Record<string, unknown>;
  eventCount: number;
  lastSeq: number;
  artifacts: ManifestArtifact[];
}

export const MANIFEST_FILE = 'manifest.json';

function roleFor(path: string): ManifestArtifact['role'] {
  if (path === 'events.jsonl') return 'events';
  if (path === 'report.json') return 'report-json';
  if (path === 'report.html') return 'report-html';
  if (path === 'target/page.png') return 'page-snapshot';
  if (path.startsWith('screenshots/') && path.endsWith('.png')) return 'screenshot';
  if (path === 'supplemental.json') return 'supplemental-manifest';
  if (path.startsWith('supplemental/pages/') && path.endsWith('.png')) return 'supplemental-page';
  if (path.startsWith('supplemental/counterfactual/') && path.endsWith('.png')) return 'supplemental-counterfactual';
  return 'file';
}

async function walk(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await walk(join(directory, entry.name), path));
    } else if (entry.name !== MANIFEST_FILE) {
      files.push(path);
    }
  }
  return files;
}

/** Hash every artifact the run produced. The manifest is the run's integrity record. */
export async function collectArtifacts(outDir: string): Promise<ManifestArtifact[]> {
  const files = await walk(outDir);
  const artifacts: ManifestArtifact[] = [];
  for (const path of files) {
    const bytes = await readFile(join(outDir, ...path.split('/')));
    artifacts.push({
      role: roleFor(path),
      path,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  return artifacts;
}

export interface ManifestInput {
  runId: string;
  status: RunStatus;
  exitCode: number | null;
  toolchain: Record<string, unknown>;
  configSha256: string;
  target: Record<string, unknown>;
  eventCount: number;
  lastSeq: number;
}

export async function writeManifest(outDir: string, input: ManifestInput): Promise<RunManifest> {
  const manifest: RunManifest = {
    schemaVersion: '1',
    runId: input.runId,
    createdAt: new Date().toISOString(),
    status: input.status,
    exitCode: input.exitCode,
    toolchain: input.toolchain,
    configSha256: input.configSha256,
    target: input.target,
    eventCount: input.eventCount,
    lastSeq: input.lastSeq,
    artifacts: await collectArtifacts(outDir),
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

/** Verify a run directory against its own manifest. Returns a list of problems. */
export async function verifyRun(outDir: string): Promise<{ manifest: RunManifest | null; problems: string[] }> {
  const problems: string[] = [];
  let manifest: RunManifest;
  try {
    manifest = JSON.parse(await readFile(join(outDir, MANIFEST_FILE), 'utf8')) as RunManifest;
  } catch {
    return { manifest: null, problems: ['manifest.json is missing or unreadable; the run is incomplete'] };
  }
  if (manifest.schemaVersion !== '1') problems.push(`unsupported manifest schemaVersion: ${manifest.schemaVersion}`);

  const onDisk = await collectArtifacts(outDir);
  const byPath = new Map(onDisk.map(artifact => [artifact.path, artifact]));
  for (const artifact of manifest.artifacts) {
    const actual = byPath.get(artifact.path);
    if (!actual) problems.push(`missing artifact: ${artifact.path}`);
    else if (actual.sha256 !== artifact.sha256) problems.push(`artifact hash mismatch: ${artifact.path}`);
  }
  const declared = new Set(manifest.artifacts.map(artifact => artifact.path));
  for (const artifact of onDisk) {
    if (!declared.has(artifact.path)) problems.push(`undeclared artifact: ${artifact.path}`);
  }

  const events = onDisk.find(artifact => artifact.role === 'events');
  if (manifest.eventCount > 0 && !events) problems.push('event log is missing');
  if (events) {
    const lines = (await readFile(join(outDir, 'events.jsonl'), 'utf8'))
      .split('\n').filter(line => line.trim().length > 0);
    if (lines.length !== manifest.eventCount) {
      problems.push(`event count mismatch: manifest ${manifest.eventCount}, log ${lines.length}`);
    }
    let previous = 0;
    for (const [index, line] of lines.entries()) {
      let event: { seq?: number; id?: string };
      try {
        event = JSON.parse(line);
      } catch {
        problems.push(`event ${index + 1} is not valid JSON`);
        continue;
      }
      if (event.seq !== previous + 1) problems.push(`event sequence gap at line ${index + 1}`);
      previous = event.seq ?? previous;
      if (event.id !== `${manifest.runId}:${event.seq}`) problems.push(`unstable event id at line ${index + 1}`);
    }
    if (previous !== manifest.lastSeq) {
      problems.push(`lastSeq mismatch: manifest ${manifest.lastSeq}, log ${previous}`);
    }
  }

  // Referential integrity: every check, finding and artifact must belong to a declared
  // viewport of this run, and every referenced file must be part of the manifest.
  const reportFile = onDisk.find(artifact => artifact.role === 'report-json');
  if (reportFile) {
    let report: Record<string, any>;
    try {
      report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8'));
    } catch {
      report = {};
      problems.push('report.json is not valid JSON');
    }
    const declared = new Set(manifest.artifacts.map(artifact => artifact.path));
    const viewportIds = new Set<string>((report.viewports ?? []).map((viewport: any) => viewport.id));

    for (const check of report.checks ?? []) {
      if (viewportIds.size && !viewportIds.has(check.viewportId)) {
        problems.push(`check references unknown viewport: ${check.viewportId}`);
      }
    }
    for (const viewport of report.viewports ?? []) {
      for (const check of viewport.checks ?? []) {
        if (check.viewportId !== viewport.id) {
          problems.push(`check ${check.elementKey} is filed under ${viewport.id} but claims ${check.viewportId}`);
        }
      }
      if (viewport.snapshot) {
        if (!declared.has(viewport.snapshot.path)) problems.push(`snapshot not in manifest: ${viewport.snapshot.path}`);
        if (!viewport.snapshot.path.startsWith(`viewports/${viewport.id}/`) && report.schemaVersion === '2') {
          problems.push(`snapshot ${viewport.snapshot.path} does not belong to viewport ${viewport.id}`);
        }
      }
    }
    for (const finding of report.findings ?? []) {
      if (viewportIds.size && !viewportIds.has(finding.viewportId)) {
        problems.push(`finding references unknown viewport: ${finding.viewportId}`);
      }
      if (finding.screenshot && !declared.has(finding.screenshot.path)) {
        problems.push(`evidence not in manifest: ${finding.screenshot.path}`);
      }
      if (finding.screenshot && report.schemaVersion === '2'
        && !finding.screenshot.path.startsWith(`viewports/${finding.viewportId}/`)) {
        problems.push(`evidence ${finding.screenshot.path} does not belong to viewport ${finding.viewportId}`);
      }
    }
    if (report.schemaVersion === '2' && report.run && report.run.complete === false) {
      const errors = report.viewports?.filter((viewport: any) => viewport.status === 'error') ?? [];
      if (!errors.length) problems.push('run is marked incomplete but no viewport reports an error');
    }
  }

  // Supplemental evidence (Phase 4.1.5): optional. When the sidecar exists it must describe this
  // run, every artifact it lists must be in the manifest with the same hash, every supplemental
  // file must be listed by it, and the canonical images it points at must be untouched.
  if (onDisk.some(artifact => artifact.path === 'supplemental.json')) {
    let supplemental: Record<string, any> | null = null;
    try {
      supplemental = JSON.parse(await readFile(join(outDir, 'supplemental.json'), 'utf8'));
    } catch {
      problems.push('supplemental.json is not valid JSON');
    }
    if (supplemental) {
      if (supplemental.schemaVersion !== '1') {
        problems.push(`unsupported supplemental schemaVersion: ${String(supplemental.schemaVersion)}`);
      }
      if (supplemental.kind !== 'supplemental-evidence') {
        problems.push(`unexpected supplemental kind: ${String(supplemental.kind)}`);
      }
      if (supplemental.runId !== manifest.runId) {
        problems.push(`supplemental.json belongs to run ${String(supplemental.runId)}, not ${manifest.runId}`);
      }
      const referenced = new Set<string>();
      const entries = [
        ...(Array.isArray(supplemental.pages) ? supplemental.pages : []),
        ...((Array.isArray(supplemental.counterfactuals) ? supplemental.counterfactuals : [])
          .flatMap((entry: any) => [entry?.images?.before, entry?.images?.after].filter(Boolean))),
      ];
      for (const entry of entries) {
        if (!entry?.path) continue;
        referenced.add(entry.path);
        if (!entry.path.startsWith('supplemental/')) {
          problems.push(`supplemental artifact outside supplemental/: ${entry.path}`);
        }
        const actual = byPath.get(entry.path);
        if (!actual) problems.push(`supplemental artifact not in manifest: ${entry.path}`);
        else if (actual.sha256 !== entry.sha256) {
          problems.push(`supplemental artifact hash mismatch: ${entry.path}`);
        }
      }
      for (const artifact of onDisk) {
        if (artifact.path.startsWith('supplemental/') && !referenced.has(artifact.path)) {
          problems.push(`supplemental artifact not referenced by supplemental.json: ${artifact.path}`);
        }
      }
      for (const page of Array.isArray(supplemental.pages) ? supplemental.pages : []) {
        if (!page?.canonical?.path) continue;
        const canonical = byPath.get(page.canonical.path);
        if (!canonical) problems.push(`supplemental canonical artifact missing: ${page.canonical.path}`);
        else if (canonical.sha256 !== page.canonical.sha256) {
          problems.push(`supplemental canonical artifact changed: ${page.canonical.path}`);
        }
      }
    }
  } else if (onDisk.some(artifact => artifact.path.startsWith('supplemental/'))) {
    problems.push('supplemental artifacts exist without supplemental.json');
  }

  return { manifest, problems };
}
