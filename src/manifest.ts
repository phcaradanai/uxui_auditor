import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type RunStatus = 'completed' | 'failed';

export interface ManifestArtifact {
  role: 'events' | 'report-json' | 'report-html' | 'page-snapshot' | 'screenshot' | 'file';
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
  return { manifest, problems };
}
