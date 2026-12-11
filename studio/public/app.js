/**
 * Living Inspection Studio — client.
 *
 * The interface is a PROJECTION of the engine's event log. It never computes a
 * measurement, never advances progress on a timer, and never presents playback as live
 * execution. Every value rendered here can be traced to an event the engine emitted.
 *
 * Phase 2 adds viewports: the same element is tracked across widths by a stable element
 * key reported by the engine. Missing or ambiguous correspondence is shown as such.
 */

const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const fmt = (value) => (value === undefined || value === null ? '—' : Number(value).toFixed(2));
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const PRESETS = [
  { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 1 },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024, deviceScaleFactor: 1 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 },
];

const state = {
  mode: 'idle',              // idle | live | recorded | replay | failed
  viewMode: 'focus',         // focus | compare
  runId: null,
  events: [],
  lastSeq: 0,
  index: -1,
  model: null,
  playing: false,
  timer: null,
  speed: 1,
  fixtures: [],
  runs: [],
  selectedFixture: null,
  enabledViewports: new Set(['mobile', 'tablet', 'desktop']),
  activeViewportId: 'desktop',
  selectedKey: null,
  autoFollow: true,
  problems: [],
  manifest: null,
  stream: null,
  runState: 'idle',
  streamEnded: false,
  focusKey: null,
};

const nodes = {};
const devices = new Map();       // deviceKey -> device record
const cameras = new Map();       // deviceKey -> { x, y, z, tx, ty, tz }
let cameraFrame = null;

// ------------------------------------------------------------------ derivations

function emptyModel() {
  return {
    runId: null, plan: null, toolchain: null, summary: null, complete: null,
    viewports: new Map(), viewportOrder: [],
    elements: new Map(), elementOrder: [],
    findings: [],
    error: null, terminal: null, lastEvent: null, pageUrl: null,
  };
}

function derive(events, upto) {
  const model = emptyModel();

  const ensureViewport = (id, seed = {}) => {
    if (!model.viewports.has(id)) {
      model.viewports.set(id, {
        id, label: seed.label ?? id, width: seed.width ?? null, height: seed.height ?? null,
        deviceScaleFactor: seed.deviceScaleFactor ?? 1,
        state: 'pending', snapshot: null, errorCode: null, errorMessage: null,
        matched: 0, total: 0, measured: 0, evaluated: 0, failed: 0, passed: 0, skipped: 0,
      });
      model.viewportOrder.push(id);
    }
    const viewport = model.viewports.get(id);
    if (seed.label && !viewport.label) viewport.label = seed.label;
    if (seed.width && !viewport.width) viewport.width = seed.width;
    if (seed.height && !viewport.height) viewport.height = seed.height;
    return viewport;
  };

  const ensureElement = (key, identity) => {
    if (!model.elements.has(key)) {
      model.elements.set(key, { key, identity: identity ?? { kind: 'structural', stable: false, ambiguous: false }, byViewport: new Map() });
      model.elementOrder.push(key);
    }
    return model.elements.get(key);
  };

  for (let index = 0; index <= upto && index < events.length; index++) {
    const event = events[index];
    model.lastEvent = event;
    const payload = event.payload ?? {};
    const viewportId = event.viewportId ?? payload.viewportId ?? 'default';

    switch (event.type) {
      case 'run.started':
        model.runId = payload.runId;
        model.plan = payload.plan ?? null;
        model.toolchain = payload.toolchain ?? null;
        for (const viewport of payload.plan?.viewports ?? []) {
          ensureViewport(viewport.id, viewport);
        }
        if (!payload.plan?.viewports?.length) ensureViewport('default', { label: 'Default', width: 1280, height: 800 });
        break;
      case 'browser.ready':
        model.toolchain = { ...(model.toolchain ?? {}), chromium: payload.chromium };
        model.pageUrl = payload.url ?? model.pageUrl;
        break;
      case 'viewport.started': {
        const viewport = ensureViewport(payload.viewportId ?? viewportId, payload);
        viewport.state = 'loading';
        break;
      }
      case 'page.started':
        model.pageUrl = payload.url ?? model.pageUrl;
        break;
      case 'page.ready': {
        ensureViewport(viewportId).state = 'ready';
        break;
      }
      case 'page.captured': {
        const viewport = ensureViewport(viewportId);
        viewport.snapshot = {
          path: payload.path, sha256: payload.sha256, documentSize: payload.documentSize,
          url: `/api/runs/RUN/files/${payload.path}`,
        };
        break;
      }
      case 'element.matched': {
        const viewport = ensureViewport(viewportId);
        const key = payload.elementKey ?? `selector:${payload.selector}`;
        const element = ensureElement(key, payload.identity);
        element.byViewport.set(viewportId, {
          viewportId, key, selector: payload.selector, index: payload.index,
          total: payload.total, status: 'pending', measured: false,
        });
        viewport.matched = Math.max(viewport.matched, (payload.index ?? 0) + 1);
        viewport.total = payload.total ?? viewport.total;
        viewport.state = 'inspecting';
        break;
      }
      case 'element.measure.started': {
        const element = byOperation(model, viewportId, payload, event);
        if (element) element.measuring = true;
        break;
      }
      case 'element.measured': {
        const viewport = ensureViewport(viewportId);
        const key = payload.elementKey ?? `selector:${payload.selector}`;
        const element = ensureElement(key, payload.identity).byViewport.get(viewportId)
          ?? elementFor(model, key, viewportId, payload.selector);
        Object.assign(element, {
          measured: true, measuring: false,
          status: payload.status, actual: payload.actual, delta: payload.delta,
          elementRect: payload.elementRect, documentRect: payload.documentRect,
          documentSize: payload.documentSize,
        });
        viewport.measured += 1;
        break;
      }
      case 'element.skipped': {
        const viewport = ensureViewport(viewportId);
        const key = payload.elementKey ?? `selector:${payload.selector}`;
        const element = ensureElement(key, payload.identity).byViewport.get(viewportId)
          ?? elementFor(model, key, viewportId, payload.selector);
        Object.assign(element, {
          measured: true, measuring: false, status: 'skipped',
          reason: payload.reason, documentRect: payload.documentRect, elementRect: payload.elementRect,
        });
        viewport.measured += 1;
        viewport.skipped += 1;
        break;
      }
      case 'check.evaluated': {
        const viewport = ensureViewport(viewportId);
        const element = bySelector(model, viewportId, payload.selector);
        if (element) {
          element.status = payload.status;
          element.expected = payload.expected?.value;
          element.tolerance = payload.expected?.tolerance;
          element.unit = payload.expected?.unit ?? 'px';
          if (payload.delta !== undefined) element.delta = payload.delta;
          element.evaluated = true;
        }
        viewport.evaluated += 1;
        if (payload.status === 'pass') viewport.passed += 1;
        if (payload.status === 'fail') viewport.failed += 1;
        break;
      }
      case 'evidence.capture.started': {
        const element = bySelector(model, viewportId, payload.selector);
        if (element) element.capturing = true;
        break;
      }
      case 'evidence.captured': {
        const element = bySelector(model, viewportId, payload.selector)
          ?? byFindingId(model, payload.findingId);
        if (element) {
          element.capturing = false;
          element.findingId = payload.findingId;
          element.evidence = {
            path: payload.path, sha256: payload.sha256,
            highlightRect: payload.highlightRect, elementRect: payload.elementRect,
          };
        }
        break;
      }
      case 'finding.recorded': {
        const element = bySelector(model, viewportId, payload.selector);
        if (element) {
          element.findingId = payload.id ?? element.findingId;
          model.findings.push({
            key: element.key, viewportId, selector: payload.selector,
            id: payload.id, actual: payload.actual?.value,
            expected: payload.expected, delta: payload.delta,
          });
        }
        break;
      }
      case 'viewport.completed': {
        const viewport = ensureViewport(payload.viewportId ?? viewportId);
        viewport.state = payload.status === 'error' ? 'error' : 'done';
        viewport.errorCode = payload.errorCode ?? null;
        break;
      }
      case 'page.completed': {
        const viewport = ensureViewport(viewportId);
        if (viewport.state !== 'error') viewport.state = 'done';
        break;
      }
      case 'error.raised':
        model.error = { code: payload.code, message: payload.message, viewportId: payload.viewportId ?? null };
        if (payload.viewportId) {
          const viewport = ensureViewport(payload.viewportId);
          viewport.errorCode = payload.code;
        }
        break;
      case 'run.completed':
        model.summary = payload.summary;
        model.complete = payload.complete;
        model.terminal = { type: 'completed', payload };
        break;
      case 'run.failed':
        model.error = { code: payload.code, message: payload.message };
        model.terminal = { type: 'failed', payload };
        break;
      default:
        break;
    }
  }
  return model;
}

function elementFor(model, key, viewportId, selector) {
  const element = model.elements.get(key);
  if (element?.byViewport.has(viewportId)) return element.byViewport.get(viewportId);
  const created = { viewportId, key, selector, status: 'pending', measured: false };
  if (element) element.byViewport.set(viewportId, created);
  else {
    ensureElementSafe(model, key);
    model.elements.get(key).byViewport.set(viewportId, created);
  }
  return created;
}

function ensureElementSafe(model, key) {
  if (!model.elements.has(key)) {
    model.elements.set(key, { key, identity: { kind: 'structural', stable: false, ambiguous: false }, byViewport: new Map() });
    model.elementOrder.push(key);
  }
}

function byOperation(model, viewportId, payload, event) {
  if (payload.selector) return bySelector(model, viewportId, payload.selector);
  return null;
}

function bySelector(model, viewportId, selector) {
  if (!selector) return null;
  for (const element of model.elements.values()) {
    const entry = element.byViewport.get(viewportId);
    if (entry && entry.selector === selector) return entry;
  }
  return null;
}

function byFindingId(model, findingId) {
  if (!findingId) return null;
  for (const element of model.elements.values()) {
    for (const entry of element.byViewport.values()) {
      if (entry.findingId === findingId) return entry;
    }
  }
  return null;
}

// ------------------------------------------------------------------ boot

async function boot() {
  cacheNodes();
  await Promise.all([loadFixtures(), loadRuns()]);
  wireInteractions();
  renderViewportConfig();
  render();
  window.addEventListener('resize', () => { layoutDevices(); applyCameras(true); });
  reducedMotion.addEventListener('change', () => applyCameras(true));
}

function cacheNodes() {
  for (const id of ['mode-badge', 'btn-replay', 'btn-details', 'fixture-list', 'btn-run', 'run-hint',
    'run-list', 'stage', 'stage-id', 'stage-sub', 'devices', 'stage-empty', 'stage-note', 'caption',
    'inspector', 'progress', 'progress-fill', 'progress-label', 'rail', 'btn-prev', 'btn-play',
    'btn-next', 'speed', 'transport-pos', 'details-panel', 'details-event', 'details-artifacts',
    'btn-details-close', 'viewport-config', 'viewport-progress', 'finding-list',
    'view-focus', 'view-compare']) {
    nodes[id] = $(id);
  }
}

async function loadFixtures() {
  try {
    const data = await (await fetch('/api/fixtures')).json();
    state.fixtures = data.fixtures ?? [];
    state.selectedFixture = state.fixtures[0]?.id ?? null;
    nodes['run-hint'].textContent = 'Each viewport is audited in a real Chromium context.';
  } catch {
    nodes['run-hint'].textContent = 'Could not reach the Studio server.';
  }
}

async function loadRuns() {
  try {
    const data = await (await fetch('/api/runs')).json();
    state.runs = data.runs ?? [];
  } catch { state.runs = []; }
}

// ------------------------------------------------------------------ interactions

function wireInteractions() {
  nodes['btn-run'].addEventListener('click', startRun);
  nodes['btn-play'].addEventListener('click', () => (state.playing ? pause() : play()));
  nodes['btn-prev'].addEventListener('click', () => { pause(); seek(state.index - 1); });
  nodes['btn-next'].addEventListener('click', () => { pause(); seek(state.index + 1); });
  nodes['btn-replay'].addEventListener('click', () => { if (state.events.length) replayFromStart(); });
  nodes.speed.addEventListener('change', () => { state.speed = Number(nodes.speed.value); });
  nodes['btn-details'].addEventListener('click', () => toggleDetails());
  nodes['btn-details-close'].addEventListener('click', () => toggleDetails(false));
  nodes['view-focus'].addEventListener('click', () => setViewMode('focus'));
  nodes['view-compare'].addEventListener('click', () => setViewMode('compare'));

  nodes.rail.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); pause(); seek(state.index + 1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); pause(); seek(state.index - 1); }
    if (event.key === 'Home') { event.preventDefault(); pause(); seek(0); }
    if (event.key === 'End') { event.preventDefault(); pause(); seek(state.events.length - 1); }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.key === ' ') { event.preventDefault(); state.playing ? pause() : play(); }
    if (event.key === 'f') setViewMode('focus');
    if (event.key === 'c') setViewMode('compare');
  });

  // Pan with drag inside the stage (focus mode) so cropped content is always reachable.
  let drag = null;
  nodes.stage.addEventListener('pointerdown', (event) => {
    if (state.viewMode !== 'focus') return;
    drag = { x: event.clientX, y: event.clientY, camera: { ...getCamera('focus') }, moved: false };
    nodes.stage.setPointerCapture(event.pointerId);
  });
  nodes.stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    const camera = getCamera('focus');
    camera.x = drag.camera.x + dx;
    camera.y = drag.camera.y + dy;
    camera.tx = camera.x;
    camera.ty = camera.y;
    applyCameras(true);
  });
  nodes.stage.addEventListener('pointerup', (event) => {
    if (drag && !drag.moved) { /* a click, handled by overlays */ }
    drag = null;
    try { nodes.stage.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
  });
}

function setViewMode(mode) {
  if (state.viewMode === mode) return;
  state.viewMode = mode;
  document.body.dataset.view = mode;
  nodes['view-focus'].setAttribute('aria-pressed', String(mode === 'focus'));
  nodes['view-compare'].setAttribute('aria-pressed', String(mode === 'compare'));
  render();
}

// ------------------------------------------------------------------ run

async function startRun() {
  if (!state.selectedFixture) return;
  const viewports = PRESETS.filter(preset => state.enabledViewports.has(preset.id));
  if (!viewports.length) return;
  pause();
  resetForNewRun();
  nodes['btn-run'].disabled = true;
  setMode('live');
  setRunState('running');
  try {
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fixture: state.selectedFixture, viewports }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'could not start the run');
    state.runId = data.runId;
    connectStream(data.runId);
  } catch (error) {
    setMode('idle');
    setRunState('failed');
    showNote(`Could not start the run: ${error.message}`, 'error');
    nodes['btn-run'].disabled = false;
  }
}

function resetForNewRun() {
  state.events = [];
  state.lastSeq = 0;
  state.index = -1;
  state.model = null;
  state.manifest = null;
  state.problems = [];
  state.selectedKey = null;
  state.focusKey = null;
  state.streamEnded = false;
  state.autoFollow = true;
  state.runState = 'running';
  cameras.clear();
  nodes['stage-empty'].hidden = true;
  nodes['stage-note'].hidden = true;
  clearDevices();
  render();
}

function connectStream(runId) {
  closeStream();
  const source = new EventSource(`/api/runs/${runId}/stream`);
  state.stream = source;
  source.addEventListener('hello', (message) => {
    const data = JSON.parse(message.data);
    if (data.state && data.state !== 'running') setRunState(data.state);
  });
  source.addEventListener('end', (message) => {
    const data = JSON.parse(message.data);
    state.streamEnded = true;
    state.problems = data.problems ?? [];
    setRunState(data.state ?? 'completed');
    void loadManifestAndReport(runId);
    void loadRuns().then(renderRuns);
    nodes['btn-run'].disabled = false;
    closeStream();
  });
  source.onmessage = (message) => ingest(JSON.parse(message.data));
  source.onerror = () => {
    if (source.readyState === EventSource.CLOSED) {
      closeStream();
      if (!state.streamEnded && state.runState === 'running') void resync();
    }
  };
}

function closeStream() {
  if (state.stream) { state.stream.close(); state.stream = null; }
}

async function resync() {
  const response = await fetch(`/api/runs/${state.runId}/events?after=${state.lastSeq}`);
  if (!response.ok) return;
  const data = await response.json();
  (data.events ?? []).forEach(ingest);
  if ((data.events ?? []).length === 0 && state.runState === 'running') {
    const status = await fetch(`/api/runs/${state.runId}/status`).then(r => r.json()).catch(() => null);
    if (status && status.state !== 'running') {
      state.problems = status.problems ?? [];
      setRunState(status.state);
      await loadManifestAndReport(state.runId);
    }
  }
}

async function loadManifestAndReport(runId) {
  state.manifest = await fetch(`/api/runs/${runId}/manifest`).then(r => r.ok ? r.json() : null).catch(() => null);
  const status = await fetch(`/api/runs/${runId}/status`).then(r => r.ok ? r.json() : null).catch(() => null);
  if (status) {
    state.problems = status.problems ?? [];
    if (status.state !== 'running') setRunState(status.state);
  }
  renderDetails();
  render();
}

// ------------------------------------------------------------------ events

function ingest(event) {
  if (!event || typeof event.seq !== 'number') return;
  if (event.seq <= state.lastSeq) return;
  if (event.seq > state.lastSeq + 1) { void recover(event); return; }
  state.events.push(event);
  state.lastSeq = event.seq;
  if (isLive()) {
    state.index = state.events.length - 1;
    render();
  } else if (state.playing) {
    render();
  }
}

async function recover(incoming) {
  const data = await (await fetch(`/api/runs/${state.runId}/events?after=${state.lastSeq}`)).json();
  for (const event of data.events ?? []) {
    if (event.seq <= state.lastSeq) continue;
    state.events.push(event);
    state.lastSeq = event.seq;
  }
  if (incoming.seq === state.lastSeq + 1) ingest(incoming);
  render();
}

const isLive = () => state.mode === 'live';

// ------------------------------------------------------------------ render

function render() {
  if (!state.events.length) {
    state.model = emptyModel();
    seedPlanFromConfig(state.model);
    renderAll();
    return;
  }
  state.index = clamp(state.index, 0, state.events.length - 1);
  state.model = derive(state.events, state.index);

  if (state.autoFollow && isLive() && state.model.lastEvent?.viewportId
      && !['run.started', 'run.completed', 'browser.ready'].includes(state.model.lastEvent.type)) {
    state.activeViewportId = state.model.lastEvent.viewportId;
  }
  if (!state.activeViewportId || !state.model.viewports.has(state.activeViewportId)) {
    state.activeViewportId = state.model.viewportOrder[0] ?? 'desktop';
  }
  if (!state.selectedKey) {
    const firstFinding = state.model.findings[0];
    const lastInspected = [...state.model.elements.values()]
      .flatMap(element => [...element.byViewport.values()])
      .filter(entry => entry.measured).at(-1);
    state.selectedKey = firstFinding?.key ?? lastInspected?.key ?? state.model.elementOrder[0] ?? null;
  }
  renderAll();
  followSelection();
}

function seedPlanFromConfig(model) {
  model.viewportOrder = PRESETS.filter(preset => state.enabledViewports.has(preset.id)).map(preset => preset.id);
  for (const id of model.viewportOrder) {
    const preset = PRESETS.find(item => item.id === id);
    model.viewports.set(id, {
      id, label: preset.label, width: preset.width, height: preset.height, deviceScaleFactor: 1,
      state: 'pending', snapshot: null, matched: 0, total: 0, measured: 0, evaluated: 0,
      failed: 0, passed: 0, skipped: 0,
    });
  }
}

function renderAll() {
  renderMode();
  renderFixtures();
  renderViewportConfig();
  renderFindings();
  renderRuns();
  renderDevices();
  renderInspector();
  renderTimeline();
  renderViewportProgress();
  renderDetails();
  renderCaption();
}

function setMode(mode) {
  state.mode = mode;
  const labels = { idle: 'IDLE', live: 'LIVE', recorded: 'RECORDED', replay: 'REPLAY', failed: 'FAILED' };
  nodes['mode-badge'].dataset.mode = mode;
  nodes['mode-badge'].textContent = labels[mode] ?? mode.toUpperCase();
  document.body.dataset.mode = mode;
  renderMode();
}

function setRunState(runState) {
  state.runState = runState;
  if (runState === 'failed') setMode('failed');
  else if (runState === 'completed' && state.mode === 'live') setMode('recorded');
  else if (runState === 'interrupted') {
    setMode('recorded');
    showNote('This run was interrupted before it completed. The recording ends where the engine stopped.', 'error');
  }
  if (runState === 'completed' || runState === 'failed') {
    // Land on the most interesting viewport rather than an arbitrary one.
    state.model = derive(state.events, state.events.length - 1);
    const finding = state.model.findings[0];
    if (finding && state.autoFollow) {
      state.activeViewportId = finding.viewportId;
      state.selectedKey = finding.key;
      state.focusKey = null;
    }
  }
  render();
}

function renderMode() {
  const hasRun = state.events.length > 0;
  nodes['btn-replay'].disabled = !hasRun;
  nodes['btn-play'].disabled = state.events.length < 2;
  nodes['btn-prev'].disabled = state.index <= 0;
  nodes['btn-next'].disabled = state.index >= state.events.length - 1;
  nodes['btn-play'].textContent = state.playing ? '❚❚' : '▶';
  nodes['btn-play'].classList.toggle('is-playing', state.playing);
  nodes['btn-play'].title = state.playing ? 'Pause playback' : 'Play recorded run';
  nodes['btn-play'].setAttribute('aria-label', nodes['btn-play'].title);
}

function renderFixtures() {
  nodes['fixture-list'].innerHTML = '';
  for (const fixture of state.fixtures) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fixture';
    button.setAttribute('aria-pressed', String(fixture.id === state.selectedFixture));
    button.innerHTML = `<span class="fixture__label">${escapeHtml(fixture.label)}</span>
      <span class="fixture__badge">${escapeHtml(fixture.badge ?? '')}</span>
      <span class="fixture__note">${escapeHtml(fixture.note ?? '')}</span>`;
    button.addEventListener('click', () => { state.selectedFixture = fixture.id; renderFixtures(); });
    item.append(button);
    nodes['fixture-list'].append(item);
  }
  nodes['btn-run'].disabled = state.runState === 'running' || !state.selectedFixture;
}

function renderViewportConfig() {
  nodes['viewport-config'].innerHTML = '';
  for (const preset of PRESETS) {
    const on = state.enabledViewports.has(preset.id);
    const row = document.createElement('div');
    row.className = 'viewport-row';
    row.dataset.on = String(on);
    row.innerHTML = `
      <input type="checkbox" ${on ? 'checked' : ''} aria-label="Audit at ${escapeHtml(preset.label)}">
      <span class="viewport-row__label">${escapeHtml(preset.label)}</span>
      <span class="viewport-row__size">
        <input type="number" value="${preset.width}" min="320" max="1920" aria-label="${escapeHtml(preset.label)} width">
        ×
        <input type="number" value="${preset.height}" min="480" max="1440" aria-label="${escapeHtml(preset.label)} height">
      </span>`;
    const [checkbox] = row.querySelectorAll('input[type="checkbox"]');
    const [widthInput, heightInput] = row.querySelectorAll('input[type="number"]');
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.enabledViewports.add(preset.id);
      else state.enabledViewports.delete(preset.id);
      renderViewportConfig();
      render();
    });
    // The whole row toggles the viewport, so the target is the row rather than a 14 px box.
    row.addEventListener('click', (event) => {
      if (event.target instanceof HTMLInputElement) return;
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change'));
    });
    const apply = () => {
      preset.width = clamp(Number(widthInput.value) || preset.width, 320, 1920);
      preset.height = clamp(Number(heightInput.value) || preset.height, 480, 1440);
      widthInput.value = preset.width;
      heightInput.value = preset.height;
      render();
    };
    widthInput.addEventListener('change', apply);
    heightInput.addEventListener('change', apply);
    nodes['viewport-config'].append(row);
  }
  const count = state.enabledViewports.size;
  nodes['btn-run'].disabled = state.runState === 'running' || count === 0;
  nodes['run-hint'].textContent = count === 0
    ? 'Select at least one viewport.'
    : `Runs ${state.selectedFixture ? 'the selected fixture' : 'a fixture'} at ${count} viewport${count === 1 ? '' : 's'}.`;
}

function renderFindings() {
  const model = state.model;
  const findings = model?.findings ?? [];
  if (!state.events.length) {
    nodes['finding-list'].innerHTML = '<p class="empty">No run yet.</p>';
    return;
  }
  if (!findings.length) {
    nodes['finding-list'].innerHTML = '<p class="empty">No findings so far.</p>';
    return;
  }
  nodes['finding-list'].innerHTML = '';
  for (const finding of findings) {
    const viewport = model.viewports.get(finding.viewportId);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'finding-row';
    row.setAttribute('aria-current', String(finding.key === state.selectedKey && finding.viewportId === state.activeViewportId));
    row.innerHTML = `<span class="finding-row__vp">${escapeHtml(viewport?.label ?? finding.viewportId)}</span>
      <span class="finding-row__sel">${escapeHtml(finding.selector)}</span>
      <span class="finding-row__delta">${finding.delta > 0 ? '+' : ''}${fmt(finding.delta)} px</span>`;
    row.addEventListener('click', () => {
      pause();
      state.selectedKey = finding.key;
      state.activeViewportId = finding.viewportId;
      state.autoFollow = false;
      // A finished run is inspected from its end state, so the cross-viewport comparison
      // is complete. A running one jumps to the moment the finding was recorded.
      if (state.runState === 'completed' || state.runState === 'failed') seek(state.events.length - 1);
      else seekToFinding(finding);
      render();
    });
    nodes['finding-list'].append(row);
  }
}

function seekToFinding(finding) {
  for (let index = 0; index < state.events.length; index++) {
    const event = state.events[index];
    if (event.type === 'finding.recorded' && event.payload?.id === finding.id) {
      seek(index);
      return;
    }
  }
}

function renderRuns() {
  if (!state.runs.length) {
    nodes['run-list'].innerHTML = '<li class="empty">No runs recorded yet</li>';
    return;
  }
  nodes['run-list'].innerHTML = '';
  for (const run of state.runs.slice(0, 10)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'run-item';
    button.setAttribute('aria-current', String(run.runId === state.runId));
    const summary = run.summary
      ? `${run.summary.failed ?? 0} failed · ${run.summary.passed ?? 0} passed${run.summary.errors ? ` · ${run.summary.errors} error` : ''}`
      : 'no report';
    button.innerHTML = `<span class="run-item__top">
        <span class="run-item__id">${run.runId.slice(0, 8)}</span>
        <span class="run-item__state" data-s="${run.status}">${run.status}</span>
      </span>
      <span class="run-item__meta">${escapeHtml(run.fixture ?? 'run')} · ${run.viewports ?? 1} viewport(s) · ${summary}</span>`;
    button.addEventListener('click', () => openRecordedRun(run.runId));
    item.append(button);
    nodes['run-list'].append(item);
  }
}

// ------------------------------------------------------------------ devices

function deviceFor(key, viewport) {
  if (devices.has(key)) return devices.get(key);
  const root = document.createElement('div');
  root.className = 'device';
  root.dataset.viewport = viewport.id;
  root.innerHTML = `
    <div class="device__window">
      <div class="page-layer"><img class="shot" alt=""><img class="shot ghost" alt=""></div>
    </div>
    <div class="overlay-layer"></div>
    <span class="vp-badge"></span>
    <span class="vp-size"></span>`;
  const record = {
    key,
    root,
    window: root.querySelector('.device__window'),
    layer: root.querySelector('.page-layer'),
    shot: root.querySelector('img.shot:not(.ghost)'),
    ghost: root.querySelector('img.ghost'),
    overlay: root.querySelector('.overlay-layer'),
    badge: root.querySelector('.vp-badge'),
    sizeLabel: root.querySelector('.vp-size'),
    boxes: new Map(),
    viewportId: viewport.id,
    snapshotPath: null,
    pageWidth: null,
    pageHeight: null,
    fit: 1,
  };
  root.addEventListener('click', (event) => {
    const box = event.target.closest('.box');
    if (box?.dataset.key) {
      state.selectedKey = box.dataset.key;
      state.activeViewportId = record.viewportId;
      state.autoFollow = false;
      render();
    }
  });
  nodes.devices.append(root);
  devices.set(key, record);
  return record;
}

function clearDevices() {
  for (const record of devices.values()) record.root.remove();
  devices.clear();
  cameras.clear();
}

function renderDevices() {
  const model = state.model;
  const empty = !state.events.length && !state.model?.viewportOrder.length;
  nodes['stage-empty'].hidden = !empty && Boolean(model?.lastEvent || state.events.length);

  if (state.viewMode === 'focus') renderFocusDevice();
  else renderCompareDevices();

  layoutDevices();
  applyCameras(true);
}

function renderFocusDevice() {
  const model = state.model;
  const viewport = model.viewports.get(state.activeViewportId);
  const wanted = new Set(['focus']);
  for (const key of [...devices.keys()]) {
    if (!wanted.has(key)) { devices.get(key).root.remove(); devices.delete(key); }
  }
  if (!viewport) {
    nodes['stage-empty'].hidden = false;
    return;
  }
  const record = deviceFor('focus', viewport);
  record.viewportId = viewport.id;
  record.root.dataset.viewport = viewport.id;
  nodes['stage-empty'].hidden = Boolean(viewport.snapshot);
  updateDevice(record, viewport, true);
}

function renderCompareDevices() {
  const model = state.model;
  const wanted = new Set();
  for (const viewportId of model.viewportOrder) {
    const viewport = model.viewports.get(viewportId);
    if (!viewport) continue;
    wanted.add(viewportId);
    const record = deviceFor(viewportId, viewport);
    record.viewportId = viewport.id;
    updateDevice(record, viewport, false);
  }
  for (const key of [...devices.keys()]) {
    if (!wanted.has(key)) { devices.get(key).root.remove(); devices.delete(key); }
  }
  if (devices.size === 0) nodes['stage-empty'].hidden = false;
  else nodes['stage-empty'].hidden = true;
}

function updateDevice(record, viewport, isFocus) {
  record.badge.textContent = viewport.label ?? viewport.id;
  record.sizeLabel.textContent = viewport.width ? `${viewport.width} × ${viewport.height}` : '';
  record.root.dataset.status = viewport.state === 'error' ? 'error' : 'ok';
  record.root.dataset.active = String(isFocus || viewport.id === state.activeViewportId);

  const snapshot = viewport.snapshot;
  if (snapshot && record.snapshotPath !== snapshot.path) {
    const url = `/api/runs/${state.runId}/files/${snapshot.path}`;
    if (record.snapshotPath && record.pageWidth) {
      // Cross-fade between two real captured frames. Interpolation of imagery never happens:
      // both layers are engine-captured PNGs.
      record.ghost.src = record.shot.src;
      record.ghost.style.opacity = '1';
      record.shot.onload = () => {
        record.ghost.style.opacity = '0';
        record.shot.onload = null;
      };
    }
    record.shot.src = url;
    record.snapshotPath = snapshot.path;
    const applySize = () => {
      record.pageWidth = record.shot.naturalWidth;
      record.pageHeight = record.shot.naturalHeight;
      record.layer.style.width = `${record.pageWidth}px`;
      record.layer.style.height = `${record.pageHeight}px`;
      layoutDevices();
      applyCameras(true);
      checkSnapshotConsistency(viewport, record);
    };
    if (record.shot.complete) applySize();
    else record.shot.onload = () => { applySize(); record.shot.onload = null; };
  }

  if (!snapshot) {
    record.root.style.visibility = 'hidden';
    return;
  }
  record.root.style.visibility = 'visible';
  renderDeviceOverlays(record, viewport);
}

function checkSnapshotConsistency(viewport, record) {
  const size = viewport.snapshot?.documentSize;
  if (!size || !record.pageWidth) return;
  if (Math.abs(size.width - record.pageWidth) > 1 || Math.abs(size.height - record.pageHeight) > 1) {
    showNote(`Snapshot and reported geometry disagree for ${viewport.label} `
      + `(${record.pageWidth}×${record.pageHeight} vs ${size.width}×${size.height}).`, 'error');
  }
}

function renderDeviceOverlays(record, viewport) {
  const model = state.model;
  const wanted = new Set();
  const selectedElement = state.selectedKey ? model.elements.get(state.selectedKey) : null;

  for (const element of model.elements.values()) {
    const entry = element.byViewport.get(viewport.id);
    if (!entry?.documentRect) continue;
    if (entry.documentRect.width <= 0 || entry.documentRect.height <= 0) continue;
    wanted.add(element.key);
    let box = record.boxes.get(element.key);
    if (!box) {
      box = document.createElement('div');
      box.className = 'box';
      box.dataset.key = element.key;
      record.overlay.append(box);
      record.boxes.set(element.key, box);
    }
    box.dataset.status = entry.status ?? 'pending';
    box.classList.toggle('is-focus', element.key === state.selectedKey);
    box.style.pointerEvents = 'auto';
    box.style.cursor = 'pointer';
    positionBox(record, box, entry.documentRect);
  }

  // Elements the selected key is missing from are marked, not invented.
  if (selectedElement && !selectedElement.byViewport.has(viewport.id)) {
    const box = record.boxes.get('__missing__') ?? (() => {
      const created = document.createElement('div');
      created.className = 'box';
      created.dataset.status = 'missing';
      record.overlay.append(created);
      record.boxes.set('__missing__', created);
      return created;
    })();
    box.style.left = '12px';
    box.style.top = '36px';
    box.style.width = '120px';
    box.style.height = '22px';
    box.style.pointerEvents = 'none';
    wanted.add('__missing__');
  }

  for (const [key, box] of record.boxes) {
    if (!wanted.has(key) && key !== '__missing__') { box.remove(); record.boxes.delete(key); }
    if (key === '__missing__' && (selectedElement?.byViewport.has(viewport.id))) {
      box.remove();
      record.boxes.delete(key);
    }
  }

  positionAnnotations(record, viewport);
}

function positionBox(record, box, docRect) {
  const camera = getCamera(record.key);
  const scale = record.fit * camera.z;
  box.style.left = `${docRect.x * scale + camera.x}px`;
  box.style.top = `${docRect.y * scale + camera.y}px`;
  box.style.width = `${docRect.width * scale}px`;
  box.style.height = `${docRect.height * scale}px`;
}

function positionAnnotations(record, viewport) {
  const model = state.model;
  const element = state.selectedKey ? model.elements.get(state.selectedKey) : null;
  const entry = element?.byViewport.get(viewport.id);
  if (!record.measure) {
    const measure = document.createElement('div');
    measure.className = 'measure';
    measure.innerHTML = `<div class="measure__line measure__line--vertical" data-part="line"></div>
      <div class="measure__line measure__line--tick" data-part="tickTop"></div>
      <div class="measure__line measure__line--tick" data-part="tickBottom"></div>
      <div class="measure__label" data-part="label"></div>`;
    const expected = document.createElement('div');
    expected.className = 'expected-line';
    expected.innerHTML = '<span class="expected-line__label"></span>';
    const delta = document.createElement('div');
    delta.className = 'delta-chip';
    record.overlay.append(measure, expected, delta);
    record.measure = measure;
    record.expected = expected;
    record.delta = delta;
    record.parts = {
      line: measure.querySelector('[data-part="line"]'),
      tickTop: measure.querySelector('[data-part="tickTop"]'),
      tickBottom: measure.querySelector('[data-part="tickBottom"]'),
      label: measure.querySelector('[data-part="label"]'),
      expectedLabel: expected.querySelector('.expected-line__label'),
    };
  }
  const { measure, expected, delta, parts } = record;
  if (!entry?.documentRect || entry.documentRect.width <= 0 || entry.documentRect.height <= 0) {
    measure.classList.remove('is-on'); expected.classList.remove('is-on'); delta.classList.remove('is-on');
    return;
  }
  const camera = getCamera(record.key);
  const scale = record.fit * camera.z;
  const left = entry.documentRect.x * scale + camera.x;
  const top = entry.documentRect.y * scale + camera.y;
  const width = entry.documentRect.width * scale;
  const height = entry.documentRect.height * scale;
  const status = entry.status ?? 'pending';
  const color = status === 'fail' ? '#f87171' : status === 'pass' ? '#34d399' : status === 'skipped' ? '#fbbf24' : '#7fb0ff';

  parts.line.style.background = color;
  parts.tickTop.style.background = color;
  parts.tickBottom.style.background = color;
  parts.label.style.background = color;
  parts.label.style.borderColor = color;

  parts.line.style.left = `${left + width + 22}px`;
  parts.line.style.top = `${top}px`;
  parts.line.style.height = `${Math.max(height, 1)}px`;
  parts.tickTop.style.left = `${left + width + 16}px`;
  parts.tickTop.style.top = `${top}px`;
  parts.tickBottom.style.left = `${left + width + 16}px`;
  parts.tickBottom.style.top = `${top + height}px`;
  parts.label.textContent = status === 'skipped'
    ? `skipped · ${entry.reason ?? ''}`
    : `${fmt(entry.actual?.value)} px`;
  parts.label.style.top = `${top + height / 2}px`;
  parts.label.style.left = `${left + width + 22}px`;
  measure.classList.add('is-on');

  if (entry.expected !== undefined && status !== 'skipped') {
    expected.style.left = `${left - 12}px`;
    expected.style.width = `${width + 34}px`;
    expected.style.top = `${top + entry.expected * scale}px`;
    parts.expectedLabel.textContent = `expected ${fmt(entry.expected)} px`;
    expected.classList.add('is-on');
  } else {
    expected.classList.remove('is-on');
  }

  if (entry.delta !== undefined && entry.delta !== null && status !== 'skipped') {
    delta.textContent = `${entry.delta > 0 ? '+' : ''}${fmt(entry.delta)} px · ${status.toUpperCase()}`;
    delta.dataset.status = status;
    delta.style.left = `${left}px`;
    delta.style.top = `${top + height + 8}px`;
    delta.classList.add('is-on');
  } else {
    delta.classList.remove('is-on');
  }
}

// ------------------------------------------------------------------ layout & camera

function getCamera(key) {
  if (!cameras.has(key)) cameras.set(key, { x: 0, y: 0, z: 1, tx: 0, ty: 0, tz: 1 });
  return cameras.get(key);
}

function layoutDevices() {
  const stage = nodes.stage.getBoundingClientRect();
  if (!stage.width || !stage.height) return;
  if (state.viewMode === 'focus') {
    const record = devices.get('focus');
    if (!record) return;
    const viewport = state.model.viewports.get(record.viewportId);
    if (!viewport?.width) return;
    const pad = 34;
    const fit = Math.min((stage.width - pad * 2) / viewport.width, (stage.height - pad * 2) / viewport.height);
    const width = viewport.width * fit;
    const height = viewport.height * fit;
    record.fit = fit;
    record.root.style.width = `${width}px`;
    record.root.style.height = `${height}px`;
    record.root.style.left = `${(stage.width - width) / 2}px`;
    record.root.style.top = `${(stage.height - height) / 2}px`;
    record.window.style.borderRadius = '8px';
    return;
  }

  const list = state.model.viewportOrder.filter(id => devices.has(id));
  if (!list.length) return;
  const gap = 18;
  const pad = 22;
  const cellWidth = (stage.width - pad * 2 - gap * (list.length - 1)) / list.length;
  const availableHeight = stage.height - pad * 2;
  list.forEach((id, index) => {
    const record = devices.get(id);
    const viewport = state.model.viewports.get(id);
    if (!viewport?.width) return;
    // Each frame fills its own cell: a narrow mobile frame stays tall, a wide desktop
    // frame stays wide. Scaling every frame to one global factor would shrink all of them.
    const scale = Math.min(cellWidth / viewport.width, availableHeight / viewport.height);
    const width = viewport.width * scale;
    const height = viewport.height * scale;
    record.fit = scale;
    record.root.style.width = `${width}px`;
    record.root.style.height = `${height}px`;
    record.root.style.left = `${pad + index * (cellWidth + gap) + (cellWidth - width) / 2}px`;
    record.root.style.top = `${(stage.height - height) / 2}px`;
  });
}

function applyCameras(instant = false) {
  for (const [key, record] of devices) {
    const camera = getCamera(key);
    if (instant) { camera.x = camera.tx; camera.y = camera.ty; camera.z = camera.tz; }
    record.layer.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${record.fit * camera.z})`;
    const viewport = state.model.viewports.get(record.viewportId);
    if (viewport) {
      for (const [elementKey, box] of record.boxes) {
        if (elementKey === '__missing__') continue;
        const element = state.model.elements.get(elementKey);
        const entry = element?.byViewport.get(viewport.id);
        if (entry?.documentRect) positionBox(record, box, entry.documentRect);
      }
      positionAnnotations(record, viewport);
    }
  }
}

function focusSelection() {
  const model = state.model;
  const element = state.selectedKey ? model.elements.get(state.selectedKey) : null;
  for (const [key, record] of devices) {
    const entry = element?.byViewport.get(record.viewportId);
    const camera = getCamera(key);
    if (!entry?.documentRect || entry.documentRect.width <= 0) {
      Object.assign(camera, { tx: 0, ty: 0, tz: 1 });
      continue;
    }
    const windowWidth = record.root.clientWidth;
    const windowHeight = record.root.clientHeight;
    const z = state.viewMode === 'focus' ? (entry.documentRect.height * record.fit < 160 ? 1.5 : 1.15) : 1;
    const scale = record.fit * z;
    const cx = entry.documentRect.x + entry.documentRect.width / 2;
    const cy = entry.documentRect.y + entry.documentRect.height / 2;
    let x = windowWidth / 2 - cx * scale;
    let y = windowHeight / 2 - cy * scale;
    const pageW = (record.pageWidth ?? windowWidth) * scale;
    const pageH = (record.pageHeight ?? windowHeight) * scale;
    const margin = 24;
    x = pageW + margin * 2 <= windowWidth ? (windowWidth - pageW) / 2 : clamp(x, windowWidth - pageW - margin, margin);
    y = pageH + margin * 2 <= windowHeight ? (windowHeight - pageH) / 2 : clamp(y, windowHeight - pageH - margin, margin);
    Object.assign(camera, { tx: x, ty: y, tz: z });
  }
  animateCameras();
}

function followSelection() {
  const element = state.selectedKey ? state.model.elements.get(state.selectedKey) : null;
  const active = element?.byViewport.get(state.activeViewportId);
  const key = `${state.selectedKey}:${state.activeViewportId}:${active?.status ?? 'pending'}:${state.viewMode}`;
  if (key === state.focusKey) return;
  state.focusKey = key;
  if (state.viewMode === 'focus' && !active?.measured && !state.events.length) return;
  focusSelection();
}

function animateCameras() {
  const targets = [...cameras.entries()].filter(([, camera]) =>
    camera.x !== camera.tx || camera.y !== camera.ty || camera.z !== camera.tz);
  if (!targets.length) { applyCameras(); return; }
  if (reducedMotion.matches) { applyCameras(true); return; }
  if (cameraFrame) cancelAnimationFrame(cameraFrame);
  const start = targets.map(([key, camera]) => ({ key, camera, from: { x: camera.x, y: camera.y, z: camera.z } }));
  const began = performance.now();
  const duration = 560;
  const step = (now) => {
    const t = clamp((now - began) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    for (const { camera, from } of start) {
      camera.x = from.x + (camera.tx - from.x) * eased;
      camera.y = from.y + (camera.ty - from.y) * eased;
      camera.z = from.z + (camera.tz - from.z) * eased;
    }
    applyCameras();
    cameraFrame = t < 1 ? requestAnimationFrame(step) : null;
  };
  cameraFrame = requestAnimationFrame(step);
}

// ------------------------------------------------------------------ inspector

function renderInspector() {
  const model = state.model;
  const element = model && state.selectedKey ? model.elements.get(state.selectedKey) : null;
  const container = nodes.inspector;
  if (!element) {
    container.innerHTML = `<p class="empty">${state.events.length ? 'Waiting for the engine to match an element…' : 'No element selected.'}</p>`;
    return;
  }
  const activeEntry = element.byViewport.get(state.activeViewportId);
  const rows = model.viewportOrder.map((viewportId) => {
    const viewport = model.viewports.get(viewportId);
    const entry = element.byViewport.get(viewportId);
    const status = entry?.status ?? (element.byViewport.size && !entry ? 'missing' : 'pending');
    const value = entry?.status === 'skipped'
      ? (entry.reason ?? 'skipped')
      : entry?.actual
        ? `${fmt(entry.actual.value)} px`
        : status === 'missing' ? 'not matched' : '—';
    return `<tr>
      <td class="vp-name">${escapeHtml(viewport?.label ?? viewportId)}</td>
      <td class="vp-size">${viewport?.width ?? '?'}×${viewport?.height ?? '?'}</td>
      <td class="vp-value" data-status="${status}">${escapeHtml(value)}</td>
      <td><span class="pill" data-status="${status}">${status === 'missing' ? 'N/A' : status === 'pending' ? '…' : status.toUpperCase()}</span></td>
    </tr>`;
  }).join('');

  const failing = model.viewportOrder.filter((viewportId) => element.byViewport.get(viewportId)?.status === 'fail');
  const measured = model.viewportOrder.filter((viewportId) => element.byViewport.get(viewportId)?.measured);
  const consistency = failing.length === 0
    ? (measured.length ? `Within tolerance in <strong>${measured.length}</strong> measured viewport${measured.length === 1 ? '' : 's'}.` : 'Not measured yet.')
    : failing.length === measured.length
      ? `Fails in <strong>all ${measured.length}</strong> measured viewport${measured.length === 1 ? '' : 's'} — a consistent defect.`
      : `Fails in <strong>${failing.map(id => model.viewports.get(id)?.label ?? id).join(', ')}</strong> only — viewport-specific.`;

  const evidence = activeEntry?.evidence
    ? `<div class="evidence">
         <img src="/api/runs/${state.runId}/files/${activeEntry.evidence.path}" alt="Evidence for ${escapeHtml(element.key)} at ${escapeHtml(state.activeViewportId)}">
         <div class="evidence__row">
           <span>sha256 ${activeEntry.evidence.sha256.slice(0, 12)}…</span>
           <a href="/api/runs/${state.runId}/files/${activeEntry.evidence.path}" target="_blank" rel="noreferrer">open PNG</a>
         </div>
       </div>`
    : `<div class="evidence"><p class="empty">${activeEntry?.capturing ? 'Capturing evidence…'
      : activeEntry?.status === 'pass' ? 'No evidence taken — this element passed.'
        : activeEntry?.status === 'skipped' ? 'No evidence taken — nothing was measured.'
          : activeEntry?.status === 'missing' ? 'This element was not matched at this width.'
            : 'No evidence for this element yet.'}</p></div>`;

  const why = activeEntry?.status === 'fail'
    ? `<div class="why">Measured <strong>${fmt(activeEntry.actual?.value)} px</strong> against a confirmed rule of
       <strong>${fmt(activeEntry.expected)} px</strong>${activeEntry.delta !== undefined ? ` · delta <strong>${activeEntry.delta > 0 ? '+' : ''}${fmt(activeEntry.delta)} px</strong>` : ''}.</div>`
    : activeEntry?.status === 'pass'
      ? `<div class="why">Measured <strong>${fmt(activeEntry.actual?.value)} px</strong>, within tolerance of the confirmed rule.</div>`
      : activeEntry?.status === 'skipped'
        ? `<div class="why">Not measured: <strong>${escapeHtml(activeEntry.reason ?? 'skipped')}</strong>. Recorded rather than guessed.</div>`
        : `<div class="why">${activeEntry ? 'Measuring…' : 'This element is absent at this width; the engine reports no correspondence rather than inventing one.'}</div>`;

  container.innerHTML = `
    <div class="insp-head">
      <div>
        <div class="insp-title">Input · height</div>
        <div class="insp-sub">${escapeHtml(element.key)}</div>
      </div>
      <span class="pill" data-status="${activeEntry?.status ?? 'pending'}">${(activeEntry?.status ?? 'pending').toUpperCase()}</span>
    </div>
    <table class="vp-table">
      <thead><tr><th>Viewport</th><th>Size</th><th style="text-align:right">Measured</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="consistency">${consistency}</div>
    ${why}
    ${evidence}
    <dl class="meta">
      <dt>Identity</dt><dd>${escapeHtml(element.identity.kind)}${element.identity.stable ? '' : ' (unstable)'}${element.identity.ambiguous ? ' · ambiguous' : ''}</dd>
      <dt>Selector</dt><dd>${escapeHtml(activeEntry?.selector ?? [...element.byViewport.values()][0]?.selector ?? '—')}</dd>
      <dt>Finding</dt><dd>${escapeHtml(activeEntry?.findingId ?? '—')}</dd>
    </dl>`;
}

// ------------------------------------------------------------------ timeline & progress

function renderTimeline() {
  const rail = nodes.rail;
  rail.innerHTML = '';
  for (const [index, event] of state.events.entries()) {
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'tick';
    tick.dataset.kind = kindOf(event);
    if (event.viewportId) tick.dataset.viewport = event.viewportId;
    tick.dataset.current = String(index === state.index);
    tick.title = `${event.seq} · ${event.type}${event.viewportId ? ` · ${event.viewportId}` : ''}`;
    tick.setAttribute('aria-label', tick.title);
    tick.addEventListener('click', (clickEvent) => {
      clickEvent.preventDefault();
      pause();
      const operationViewport = event.viewportId;
      if (operationViewport && state.model.viewports.has(operationViewport)) {
        state.activeViewportId = operationViewport;
        state.autoFollow = false;
      }
      const selector = event.payload?.selector;
      if (selector && operationViewport) {
        const element = bySelector(state.model, operationViewport, selector);
        if (element) { state.selectedKey = element.key; state.focusKey = null; }
      }
      seek(index);
      if (state.mode === 'live') setMode('recorded');
    });
    rail.append(tick);
  }
  rail.setAttribute('aria-valuemax', String(Math.max(state.events.length - 1, 0)));
  rail.setAttribute('aria-valuenow', String(Math.max(state.index, 0)));
  nodes['transport-pos'].textContent = `${state.events.length ? state.index + 1 : 0} / ${state.events.length}`;
  const active = rail.querySelector('[data-current="true"]');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function kindOf(event) {
  if (event.type?.startsWith('evidence.')) return 'evidence';
  if (event.type === 'error.raised' || event.type === 'run.failed') return 'error';
  return event.phase;
}

function renderViewportProgress() {
  const model = state.model;
  const container = nodes['viewport-progress'];
  container.innerHTML = '';
  if (!model?.viewportOrder.length) {
    nodes['progress'].dataset.state = 'idle';
    nodes['progress-fill'].style.width = '0%';
    nodes['progress-label'].textContent = 'idle';
    return;
  }

  let completed = 0;
  for (const viewportId of model.viewportOrder) {
    const viewport = model.viewports.get(viewportId);
    const fraction = viewport.total > 0 ? viewport.evaluated / viewport.total : (viewport.state === 'done' ? 1 : 0);
    if (viewport.state === 'done' || viewport.state === 'error') completed += 1;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'vp-chip';
    chip.dataset.state = viewport.state;
    chip.dataset.active = String(viewportId === state.activeViewportId);
    chip.setAttribute('aria-pressed', String(viewportId === state.activeViewportId));
    chip.innerHTML = `
      <span class="vp-chip__name">${escapeHtml(viewport.label ?? viewportId)}</span>
      <span class="vp-chip__size">${viewport.width ?? '?'}×${viewport.height ?? '?'}</span>
      <span class="vp-chip__bar"><i style="width:${Math.round(clamp(fraction, 0, 1) * 100)}%"></i></span>
      <span class="vp-chip__counts">${viewport.state === 'error' ? escapeHtml(viewport.errorCode ?? 'error')
        : viewport.total ? `${viewport.evaluated}/${viewport.total} checks${viewport.failed ? ` · ${viewport.failed} fail` : ''}`
          : viewport.state === 'loading' ? 'loading' : viewport.state === 'pending' ? 'queued' : 'ready'}</span>`;
    chip.addEventListener('click', () => {
      state.activeViewportId = viewportId;
      state.autoFollow = false;
      state.focusKey = null;
      render();
    });
    container.append(chip);
  }

  const total = model.viewportOrder.length;
  nodes['progress'].dataset.state = completed < total ? 'determinate' : 'done';
  nodes['progress-fill'].style.width = `${Math.round((completed / total) * 100)}%`;
  const errors = model.viewportOrder.filter(id => model.viewports.get(id).state === 'error').length;
  nodes['progress-label'].textContent = `${completed} / ${total} viewports${errors ? ` · ${errors} error` : ''}`;
}

function renderCaption() {
  const model = state.model;
  if (!model?.lastEvent) {
    nodes.caption.innerHTML = '<span>Choose a fixture and viewports, then run an audit.</span>';
    return;
  }
  const event = model.lastEvent;
  const viewport = model.viewports.get(event.viewportId ?? '');
  nodes.caption.innerHTML = `<span><b>${event.seq}</b> ${escapeHtml(describe(event))}</span>
    ${viewport ? `<span style="color:var(--muted-2)">${escapeHtml(viewport.label)} · ${viewport.width}×${viewport.height}</span>` : ''}
    <span style="color:var(--muted-2)">${new Date(event.at).toLocaleTimeString()}</span>`;
}

function describe(event) {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'run.started': return `Run started · plan: ${payload.plan?.viewports?.length ?? 1} viewport(s)`;
    case 'browser.ready': return `Chromium ${payload.chromium} ready`;
    case 'viewport.started': return `Inspecting ${payload.label} at ${payload.width}×${payload.height}`;
    case 'page.started': return `Navigating to ${payload.url}`;
    case 'page.ready': return `Page ready in ${payload.waitedMs} ms`;
    case 'page.captured': return `Snapshot captured (${payload.documentSize?.width}×${payload.documentSize?.height})`;
    case 'element.matched': return `Matched ${payload.selector} (${payload.index + 1}/${payload.total})`;
    case 'element.measure.started': return `Measuring ${payload.selector}`;
    case 'element.measured': return `Measured ${payload.selector} · ${payload.actual?.value} px`;
    case 'element.skipped': return `Skipped ${payload.selector} · ${payload.reason}`;
    case 'check.evaluated': return `Evaluated ${payload.selector} · ${payload.status}`;
    case 'evidence.capture.started': return `Capturing evidence for ${payload.selector}`;
    case 'evidence.captured': return `Evidence captured · ${payload.sha256?.slice(0, 12)}…`;
    case 'finding.recorded': return `Finding ${payload.id} recorded`;
    case 'viewport.completed': return `${payload.viewportId} completed · ${payload.checks} checks`;
    case 'page.completed': return `Page completed · ${payload.checks} checks`;
    case 'run.completed': return `Run completed${payload.complete === false ? ' (incomplete)' : ''}`;
    case 'error.raised': return `Error ${payload.code}: ${payload.message}`;
    case 'run.failed': return `Run failed · ${payload.code}`;
    default: return event.type;
  }
}

function showNote(message, kind = 'warn') {
  const note = nodes['stage-note'];
  note.hidden = false;
  note.dataset.kind = kind;
  note.textContent = message;
}

// ------------------------------------------------------------------ details

function toggleDetails(force) {
  const open = force ?? nodes['details-panel'].hidden;
  nodes['details-panel'].hidden = !open;
  nodes['btn-details'].setAttribute('aria-expanded', String(open));
  if (open) renderDetails();
}

function renderDetails() {
  if (nodes['details-panel'].hidden) return;
  const event = state.model?.lastEvent;
  nodes['details-event'].textContent = event ? JSON.stringify(event, null, 2) : '—';
  const artifacts = state.manifest?.artifacts ?? [];
  if (!artifacts.length) {
    nodes['details-artifacts'].innerHTML = '<p class="empty">No manifest yet. It is written when the engine finishes.</p>';
    return;
  }
  const bad = new Set((state.problems ?? []).map(problem => problem.split(': ').at(-1)));
  nodes['details-artifacts'].innerHTML = artifacts.map(artifact => `
    <div class="artifact" data-bad="${String(bad.has(artifact.path))}">
      <span class="artifact__role">${escapeHtml(artifact.role)}</span>
      <span class="artifact__path" title="${escapeHtml(artifact.path)}">${escapeHtml(artifact.path)}</span>
      <span class="artifact__size">${artifact.bytes} B</span>
    </div>`).join('');
  if ((state.problems ?? []).length) {
    nodes['details-artifacts'].insertAdjacentHTML('beforeend',
      `<ul class="problems">${state.problems.map(problem => `<li>${escapeHtml(problem)}</li>`).join('')}</ul>`);
  }
}

// ------------------------------------------------------------------ playback

function seek(index) {
  if (!state.events.length) return;
  state.index = clamp(index, 0, state.events.length - 1);
  state.model = derive(state.events, state.index);
  if (state.autoFollow) {
    const viewportId = state.model.lastEvent?.viewportId;
    if (viewportId && state.model.viewports.has(viewportId)) state.activeViewportId = viewportId;
  }
  if (state.mode === 'live' && state.runState !== 'running') setMode('recorded');
  render();
}

function play() {
  if (state.events.length < 2) return;
  if (state.mode === 'live' && state.runState === 'running') return;
  state.playing = true;
  if (state.mode !== 'replay') setMode('replay');
  if (state.index >= state.events.length - 1) state.index = -1;
  state.model = derive(state.events, state.index);
  render();
  tickPlayback();
}

function pause() {
  state.playing = false;
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  if (state.mode === 'replay' && state.runState !== 'running') setMode('recorded');
  renderMode();
}

function tickPlayback() {
  if (!state.playing) return;
  if (state.timer) clearTimeout(state.timer);
  if (state.index >= state.events.length - 1) {
    state.playing = false;
    setMode('recorded');
    render();
    return;
  }
  const current = state.events[state.index];
  const next = state.events[state.index + 1];
  seek(state.index + 1);
  const gap = next ? Math.max(320, Math.min(1300, new Date(next.at) - new Date(current.at))) : 700;
  state.timer = setTimeout(tickPlayback, gap / state.speed);
}

function replayFromStart() {
  if (!state.events.length) return;
  pause();
  state.autoFollow = true;
  state.index = 0;
  setMode('replay');
  play();
}

async function openRecordedRun(runId) {
  pause();
  closeStream();
  state.runId = runId;
  state.events = [];
  state.lastSeq = 0;
  state.index = 0;
  state.selectedKey = null;
  state.focusKey = null;
  state.streamEnded = true;
  state.autoFollow = true;
  clearDevices();
  nodes['stage-empty'].hidden = true;
  nodes['stage-note'].hidden = true;

  const [eventsResponse, statusResponse] = await Promise.all([
    fetch(`/api/runs/${runId}/events`).then(r => r.ok ? r.json() : { events: [] }),
    fetch(`/api/runs/${runId}/status`).then(r => r.ok ? r.json() : null),
  ]);
  state.events = eventsResponse.events ?? [];
  state.lastSeq = state.events.at(-1)?.seq ?? 0;
  state.index = Math.max(state.events.length - 1, 0);
  state.problems = statusResponse?.problems ?? [];
  setRunState(statusResponse?.state ?? 'completed');
  setMode('recorded');
  await loadManifestAndReport(runId);
  state.model = derive(state.events, state.index);
  state.activeViewportId = state.model.viewportOrder.at(-1) ?? 'desktop';
  const lastFinding = state.model.findings.at(-1);
  state.selectedKey = lastFinding?.key ?? state.model.elementOrder.at(-1) ?? null;
  state.focusKey = null;
  render();
}

// ------------------------------------------------------------------ start

boot().catch((error) => {
  console.error(error);
  const note = $('stage-note');
  if (note) { note.hidden = false; note.textContent = `Studio failed to start: ${error.message}`; }
});
