/**
 * Living Inspection Studio — local server.
 *
 * Responsibilities, deliberately narrow:
 *  - serve the client from `studio/public`
 *  - spawn the real audit engine as a CHILD PROCESS (structural isolation: a slow or
 *    disconnected client can never block an audit)
 *  - tail the run's append-only event log and stream it over SSE
 *  - serve run artifacts read-only
 *
 * It never measures anything and never writes into a run directory after the engine has
 * produced its manifest.
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { open, readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { startFixtureServer, fixtureOrigin } from '../fixtures/server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const PUBLIC = join(HERE, 'public');
const RUNS = process.env.STUDIO_RUNS ? resolve(process.env.STUDIO_RUNS) : join(ROOT, 'runs');
const CLI = join(ROOT, 'dist', 'cli.js');
const TEMPLATE_CONFIG = join(ROOT, 'config', 'm1.json');
/** `canonical` disables the Phase 4.1.5 supplemental capture (standard evidence only). */
const EVIDENCE = process.env.STUDIO_EVIDENCE === 'canonical' ? 'canonical' : 'supplemental';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
};

const FIXTURES = [
  { id: 'input-height', file: 'input-height.html', label: 'Baseline', badge: '38 / 40', note: 'one input is 38 px' },
  { id: 'input-height-40', file: 'input-height-40.html', label: 'Correct', badge: '40 / 40', note: 'both inputs are 40 px' },
  { id: 'input-height-39', file: 'input-height-39.html', label: '39 px', badge: '39 / 40', note: 'one pixel under' },
  { id: 'input-height-41', file: 'input-height-41.html', label: '41 px', badge: '41 / 40', note: 'one pixel over' },
  { id: 'input-height-hidden', file: 'input-height-hidden.html', label: 'Hidden input', badge: 'skip', note: 'display:none is recorded as skipped' },
  { id: 'input-height-compact', file: 'input-height-compact.html', label: 'Compact input', badge: 'subset', note: '32 px input is outside the matcher' },
  { id: 'responsive-checkout', file: 'responsive-checkout.html', label: 'Responsive checkout', badge: 'responsive', note: 'layout and field heights change by width' },
  { id: 'workshop', file: 'workshop.html', label: 'Inspection workshop', badge: '9 components', note: 'multi-component, multi-property catalog', catalog: 'catalog/workshop.json' },
  {
    id: 'counterfactual-negative', file: 'counterfactual-negative.html', label: 'Failed experiment',
    badge: 'not achieved', note: 'a pinned height resists the fix', catalog: 'catalog/counterfactual-negative.json',
    viewportPresets: [{ id: 'mobile', label: 'Mobile', width: 375, height: 812, on: true }],
  },
  {
    id: 'counterfactual-growth', file: 'counterfactual-growth.html', label: 'Geometry growth',
    badge: 'unclipped', note: 'the fix outgrows the capture clip', catalog: 'catalog/counterfactual-growth.json',
    viewportPresets: [{ id: 'mobile', label: 'Mobile', width: 375, height: 812, on: true }],
  },
];

const VIEWPORT_PRESETS = [
  { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 1 },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024, deviceScaleFactor: 1 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 },
];

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};
const PORT = Number(option('port', process.env.STUDIO_PORT ?? 4400));
const OPEN_BROWSER = !args.includes('--no-open');

/** Live runs known to this process. */
const runs = new Map();

const log = (...parts) => console.log('[studio]', ...parts);

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function fail(res, status, message, detail) {
  json(res, status, { error: message, ...(detail ? { detail } : {}) });
}

async function readBody(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('request body too large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const runDir = (runId) => join(RUNS, runId);
const eventsFile = (runId) => join(runDir(runId), 'events.jsonl');

function safeRunPath(runId, relativePath) {
  if (!/^[0-9a-f-]{8,}$/i.test(runId)) return null;
  const base = resolve(runDir(runId));
  const target = resolve(base, normalize(relativePath ?? ''));
  if (target !== base && !target.startsWith(base + sep)) return null;
  return target;
}

// ---------------------------------------------------------------- event tailing

/**
 * Reads an append-only JSONL file and broadcasts complete lines.
 * Bytes are read from the last committed offset so no event is delivered twice.
 */
class EventTail {
  constructor(runId, file) {
    this.runId = runId;
    this.file = file;
    this.offset = 0;
    this.buffer = '';
    this.clients = new Set();
    this.timer = null;
    this.closed = false;
  }

  async historyAfter(afterSeq) {
    let contents = '';
    try {
      contents = await readFile(this.file, 'utf8');
    } catch {
      return [];
    }
    const events = [];
    for (const line of contents.split('\n')) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event.seq > afterSeq) events.push(event);
      } catch {
        /* a partial trailing line is handled by the tailer */
      }
    }
    return events;
  }

  start() {
    this.timer = setInterval(() => { void this.pump(); }, 60);
    this.timer.unref?.();
    return this;
  }

  async pump() {
    if (this.closed) return;
    let size;
    try {
      size = (await stat(this.file)).size;
    } catch {
      return;
    }
    if (size <= this.offset) return;
    const handle = await open(this.file, 'r');
    try {
      const length = size - this.offset;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, this.offset);
      this.offset = size;
      this.buffer += buffer.toString('utf8');
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        this.broadcast(event);
      }
    } finally {
      await handle.close();
    }
  }

  broadcast(event) {
    for (const client of [...this.clients]) {
      if (!writeEvent(client, event)) this.clients.delete(client);
    }
  }

  add(res) {
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
  }

  stop() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    for (const client of [...this.clients]) {
      try { client.end(); } catch { /* already gone */ }
    }
    this.clients.clear();
  }
}

function writeEvent(res, event) {
  if (res.writableEnded || res.destroyed) return false;
  // Backpressure guard: a client that cannot keep up is disconnected, never waited for.
  if (res.writableLength > 1_000_000) {
    try { res.destroy(); } catch { /* ignore */ }
    return false;
  }
  try {
    res.write(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function writeControl(res, name, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function verifyRun(runId) {
  try {
    const module = await import(pathToFileURL(join(ROOT, 'dist', 'manifest.js')).href);
    return await module.verifyRun(runDir(runId));
  } catch (error) {
    return { manifest: null, problems: [`verification unavailable: ${error.message}`] };
  }
}

async function runStatus(runId) {
  const live = runs.get(runId);
  if (live && live.state === 'running') {
    return { runId, state: 'running', exitCode: null, problems: [], manifest: null };
  }
  const dir = runDir(runId);
  let manifest = null;
  try {
    manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  } catch {
    manifest = null;
  }
  if (live) {
    return { runId, state: live.state, exitCode: live.exitCode, problems: live.problems ?? [], manifest };
  }
  if (!manifest) {
    return await exists(dir)
      ? { runId, state: 'interrupted', exitCode: null, problems: ['run has no manifest: it was interrupted before completion'], manifest: null }
      : { runId, state: 'unknown', exitCode: null, problems: ['run not found'], manifest: null };
  }
  const { problems } = await verifyRun(runId);
  return { runId, state: manifest.status, exitCode: manifest.exitCode, problems, manifest };
}

// ---------------------------------------------------------------- runs

function listRuns() {
  return readdir(RUNS, { withFileTypes: true })
    .then(entries => entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
    .catch(() => []);
}

async function runSummary(runId) {
  let manifest = null;
  let report = null;
  try {
    manifest = JSON.parse(await readFile(join(runDir(runId), 'manifest.json'), 'utf8'));
  } catch { /* incomplete */ }
  try {
    report = JSON.parse(await readFile(join(runDir(runId), 'report.json'), 'utf8'));
  } catch { /* absent */ }
  const fixture = manifest?.target?.url?.split('/').pop()?.replace('.html', '') ?? null;
  return {
    runId,
    createdAt: manifest?.createdAt ?? null,
    status: manifest?.status ?? (runs.get(runId)?.state ?? 'interrupted'),
    exitCode: manifest?.exitCode ?? null,
    summary: report?.summary ?? null,
    durationMs: report?.run?.durationMs ?? null,
    viewports: report?.summary?.viewports ?? 1,
    errors: report?.summary?.errors ?? 0,
    fixture,
  };
}

/** Validate the viewports requested by the interface; default to the three presets. */
function normaliseViewports(requested) {
  const list = Array.isArray(requested) && requested.length ? requested : VIEWPORT_PRESETS;
  if (list.length > 4) throw Object.assign(new Error('at most 4 viewports per run'), { status: 400 });
  const seen = new Set();
  return list.map((entry, index) => {
    const id = String(entry?.id ?? '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(id)) {
      throw Object.assign(new Error(`viewports[${index}].id must be a lowercase id`), { status: 400 });
    }
    if (seen.has(id)) throw Object.assign(new Error(`duplicate viewport id: ${id}`), { status: 400 });
    seen.add(id);
    const width = Math.round(Number(entry?.width));
    const height = Math.round(Number(entry?.height));
    if (!Number.isFinite(width) || width < 320 || width > 1920) {
      throw Object.assign(new Error(`viewports[${index}].width must be between 320 and 1920`), { status: 400 });
    }
    if (!Number.isFinite(height) || height < 480 || height > 1440) {
      throw Object.assign(new Error(`viewports[${index}].height must be between 480 and 1440`), { status: 400 });
    }
    return {
      id,
      label: String(entry?.label ?? id),
      width,
      height,
      deviceScaleFactor: 1,
    };
  });
}

async function startRun(fixtureId, requestedViewports) {
  const fixture = FIXTURES.find(item => item.id === fixtureId);
  if (!fixture) throw Object.assign(new Error(`unknown fixture: ${fixtureId}`), { status: 400 });
  if (!(await exists(CLI))) throw Object.assign(new Error('dist/cli.js is missing — run `npm run build` first'), { status: 500 });

  const viewports = normaliseViewports(requestedViewports);
  const runId = randomUUID();
  const dir = runDir(runId);
  await mkdir(dir, { recursive: true });

  const template = JSON.parse(await readFile(TEMPLATE_CONFIG, 'utf8'));
  // A fixture backed by a confirmed catalog runs the catalog engine with root-cause analysis;
  // otherwise the Studio uses the schema-2 single-rule configuration it has always used.
  const config = fixture.catalog
    ? {
      schemaVersion: '4',
      target: { url: `${fixtureOrigin}/${fixture.file}` },
      viewports,
      catalog: { path: fixture.catalog },
      analysis: { rootCause: true, counterfactual: true },
    }
    : {
      schemaVersion: '2',
      target: { url: `${fixtureOrigin}/${fixture.file}` },
      viewports,
      components: template.components,
    };
  const configPath = join(dir, 'config.json');
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  const child = spawn(process.execPath, [
    CLI,
    '--config', configPath,
    '--out', dir,
    '--record',
    '--capture-page',
    // Phase 4.1.5: a Studio run records the supplemental high-resolution page captures and the
    // visual counterfactual whenever the confirmed catalog has causes. STUDIO_EVIDENCE=canonical
    // restores the standard capture (canonical evidence only) for cost-sensitive or legacy paths.
    ...(EVIDENCE === 'canonical' ? [] : ['--hi-res-capture', '--counterfactual-visuals']),
    '--run-id', runId,
  ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });

  const record = { runId, child, state: 'running', exitCode: null, problems: [], output: '', tail: new EventTail(runId, eventsFile(runId)).start() };
  runs.set(runId, record);

  const collect = chunk => { record.output = (record.output + chunk.toString()).slice(-8192); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  const onExit = async code => {
    record.state = code === 0 || code === 1 ? 'completed' : 'failed';
    record.exitCode = code;
    // Give the tailer a final pump so the last events reach connected clients.
    await new Promise(resolve => setTimeout(resolve, 120));
    await record.tail.pump();
    const verified = await verifyRun(runId);
    record.problems = verified.problems;
    const tail = record.tail;
    for (const client of [...tail.clients]) {
      writeControl(client, 'end', {
        runId,
        state: record.state,
        exitCode: code,
        problems: record.problems,
      });
      try { client.end(); } catch { /* ignore */ }
    }
    tail.stop();
    log('run', runId.slice(0, 8), record.state, `exit=${code}`, record.problems.length ? `${record.problems.length} problem(s)` : 'verified');
  };

  const exited = new Promise(resolve => child.on('close', resolve));
  exited.then(onExit);

  return { runId, fixture: fixture.id, viewports, url: `${fixtureOrigin}/${fixture.file}` };
}

// ---------------------------------------------------------------- http

async function serveStatic(res, pathname) {
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = resolve(PUBLIC, normalize(relativePath));
  if (!target.startsWith(resolve(PUBLIC) + sep) && target !== resolve(PUBLIC)) {
    res.writeHead(403).end('forbidden');
    return true;
  }
  try {
    const info = await stat(target);
    if (!info.isFile()) return false;
    res.writeHead(200, {
      'Content-Type': MIME[extname(target)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': info.size,
    });
    createReadStream(target).pipe(res);
    return true;
  } catch {
    return false;
  }
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;

  if (req.method === 'GET' && path === '/api/health') {
    const version = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).version;
    return json(res, 200, { ok: true, version, fixtureOrigin, runs: RUNS, evidence: EVIDENCE });
  }

  if (req.method === 'GET' && path === '/api/fixtures') {
    return json(res, 200, {
      fixtures: FIXTURES.map(fixture => ({ ...fixture, url: `${fixtureOrigin}/${fixture.file}` })),
      viewportPresets: VIEWPORT_PRESETS,
      fixtureOrigin,
    });
  }

  if (req.method === 'GET' && path === '/api/runs') {
    const ids = await listRuns();
    const summaries = await Promise.all(ids.map(runSummary));
    summaries.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    return json(res, 200, { runs: summaries });
  }

  if (req.method === 'POST' && path === '/api/runs') {
    let body;
    try {
      body = await readBody(req);
    } catch (error) {
      return fail(res, 400, error.message);
    }
    try {
      const started = await startRun(body.fixture, body.viewports);
      return json(res, 201, started);
    } catch (error) {
      return fail(res, error.status ?? 500, error.message);
    }
  }

  const match = /^\/api\/runs\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (match) {
    const [, runId, rest = ''] = match;

    if (req.method === 'GET' && rest === 'stream') {
      const after = Number(url.searchParams.get('after') ?? req.headers['last-event-id'] ?? 0) || 0;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const record = runs.get(runId);
      const tail = record?.tail ?? new EventTail(runId, eventsFile(runId)).start();
      const status = await runStatus(runId);
      writeControl(res, 'hello', { runId, state: status.state, after });
      for (const event of await tail.historyAfter(after)) {
        if (!writeEvent(res, event)) break;
      }
      if (record && record.state !== 'running') {
        writeControl(res, 'end', {
          runId, state: record.state, exitCode: record.exitCode, problems: record.problems,
        });
        res.end();
        return true;
      }
      tail.add(res);
      const heartbeat = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        res.write(': ping\n\n');
      }, 15_000);
      heartbeat.unref?.();
      res.on('close', () => {
        clearInterval(heartbeat);
        tail.clients.delete(res);
        if (!record) tail.stop();
      });
      return true;
    }

    if (req.method === 'GET' && rest === 'status') {
      return json(res, 200, await runStatus(runId));
    }

    if (req.method === 'GET' && rest === 'events') {
      const after = Number(url.searchParams.get('after') ?? 0) || 0;
      const tail = runs.get(runId)?.tail ?? new EventTail(runId, eventsFile(runId));
      return json(res, 200, { runId, events: await tail.historyAfter(after) });
    }

    if (req.method === 'GET' && rest === 'manifest') {
      try {
        return json(res, 200, JSON.parse(await readFile(join(runDir(runId), 'manifest.json'), 'utf8')));
      } catch {
        return fail(res, 404, 'no manifest for this run');
      }
    }

    // Phase 4.1.5: the supplemental-evidence sidecar. A run without one (an older recording, or a
    // canonical-only run) answers 200 with `supplemental: null` so the Studio can distinguish
    // "optional evidence absent" from a network error without logging a 404 for every old run.
    if (req.method === 'GET' && rest === 'supplemental') {
      try {
        const supplemental = JSON.parse(await readFile(join(runDir(runId), 'supplemental.json'), 'utf8'));
        return json(res, 200, { runId, supplemental });
      } catch {
        return json(res, 200, { runId, supplemental: null });
      }
    }

    if (req.method === 'GET' && rest === 'report') {
      try {
        return json(res, 200, JSON.parse(await readFile(join(runDir(runId), 'report.json'), 'utf8')));
      } catch {
        return fail(res, 404, 'no report for this run');
      }
    }

    if (req.method === 'GET' && rest.startsWith('files/')) {
      const relative = decodeURIComponent(rest.slice('files/'.length));
      const target = safeRunPath(runId, relative);
      if (!target) return fail(res, 400, 'invalid artifact path');
      try {
        const info = await stat(target);
        if (!info.isFile()) return fail(res, 404, 'artifact not found');
        res.writeHead(200, {
          'Content-Type': MIME[extname(target)] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
          'Content-Length': info.size,
        });
        createReadStream(target).pipe(res);
        return true;
      } catch {
        return fail(res, 404, 'artifact not found');
      }
    }

    if (req.method === 'GET' && rest === 'log') {
      const record = runs.get(runId);
      return json(res, 200, { runId, output: record?.output ?? '' });
    }

    return fail(res, 404, `unknown run endpoint: ${rest || '/'}`);
  }

  if (await serveStatic(res, path)) return true;
  // Unknown paths fall back to the app shell so the client controls its own routes.
  if (!path.startsWith('/api/')) {
    if (await serveStatic(res, '/')) return true;
  }
  return fail(res, 404, `not found: ${path}`);
}

async function main() {
  if (!(await exists(join(PUBLIC, 'index.html')))) {
    console.error('[studio] studio/public/index.html is missing');
    process.exitCode = 1;
    return;
  }
  try {
    await startFixtureServer();
    log(`fixture server on ${fixtureOrigin}`);
  } catch (error) {
    console.error(`[studio] cannot start the fixture server on 4173: ${error.message}`);
    console.error('[studio] stop whatever is using port 4173 and try again, or run `npm run studio -- --port 4401`');
    process.exitCode = 1;
    return;
  }
  await mkdir(RUNS, { recursive: true });

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      console.error('[studio] request failed', error);
      if (!res.headersSent) fail(res, 500, error.message);
      else try { res.end(); } catch { /* ignore */ }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', resolve);
  });

  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;
  log(`Living Inspection Studio ready at ${url}`);
  log(`runs are written to ${RUNS}`);

  if (OPEN_BROWSER && !args.includes('--no-open')) {
    const command = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try {
      spawn(command[0], command[1], { detached: true, stdio: 'ignore' }).unref();
    } catch { /* opening is a convenience, never a requirement */ }
  }

  const shutdown = () => {
    for (const record of runs.values()) {
      try { record.child.kill(); } catch { /* ignore */ }
      record.tail.stop();
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(error => {
  console.error('[studio] fatal', error);
  process.exitCode = 1;
});
