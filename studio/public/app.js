/**
 * Living Inspection Studio — client.
 *
 * The interface is a PROJECTION of the engine's event log. It never computes a
 * measurement, never advances progress on a timer, and never presents playback as live
 * execution. Every value rendered here can be traced to an event the engine emitted.
 *
 * Phase 3: components and properties. Each property has its own visualisation; the same
 * generic box is never used to explain a padding, a border, a radius or a colour.
 */

const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const fmtValue = (value, unit) => {
  if (value === null || value === undefined) return '—';
  if (unit === 'color' || (typeof value === 'string' && value.startsWith('#'))) return String(value);
  return Number(value).toFixed(2);
};

const PRESETS = [
  { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 1 },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024, deviceScaleFactor: 1 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800, deviceScaleFactor: 1 },
];

const VISUAL = {
  width: 'dimension-h', height: 'dimension-v',
  'padding-top': 'region-in', 'padding-right': 'region-in', 'padding-bottom': 'region-in', 'padding-left': 'region-in',
  'margin-top': 'region-out', 'margin-right': 'region-out', 'margin-bottom': 'region-out', 'margin-left': 'region-out',
  'border-top-width': 'edge-top', 'border-right-width': 'edge-right',
  'border-bottom-width': 'edge-bottom', 'border-left-width': 'edge-left',
  'border-top-left-radius': 'corner-tl', 'border-top-right-radius': 'corner-tr',
  'border-bottom-right-radius': 'corner-br', 'border-bottom-left-radius': 'corner-bl',
  'font-size': 'type', 'line-height': 'type', 'font-weight': 'type',
  color: 'colour', 'background-color': 'colour',
};

const state = {
  mode: 'idle', viewMode: 'focus', runId: null,
  events: [], lastSeq: 0, index: -1, model: null,
  playing: false, timer: null, speed: 1,
  fixtures: [], runs: [], selectedFixture: null,
  enabledViewports: new Set(['mobile', 'tablet', 'desktop']),
  activeViewportId: 'desktop',
  selectedKey: null, selectedProperty: null, componentFilter: null,
  autoFollow: true, problems: [], manifest: null,
  stream: null, runState: 'idle', streamEnded: false, focusKey: null, report: null, report: null,
};

const nodes = {};
const devices = new Map();
const cameras = new Map();
let cameraFrame = null;

// ------------------------------------------------------------------ derivation

function emptyModel() {
  return {
    runId: null, plan: null, catalog: null, toolchain: null, url: null,
    viewports: new Map(), viewportOrder: [],
    elements: new Map(), order: [],
    findings: [], excluded: [],
    summary: null, complete: null, error: null, terminal: null, lastEvent: null,
  };
}

function derive(events, upto) {
  const model = emptyModel();

  const viewport = (id, seed = {}) => {
    if (!model.viewports.has(id)) {
      model.viewports.set(id, {
        id, label: seed.label ?? id, width: seed.width ?? null, height: seed.height ?? null,
        deviceScaleFactor: seed.deviceScaleFactor ?? 1, state: 'pending', snapshot: null,
        matched: 0, excluded: 0, failed: 0, passed: 0,
      });
      model.viewportOrder.push(id);
    }
    return model.viewports.get(id);
  };

  const element = (key, seed = {}) => {
    if (!model.elements.has(key)) {
      model.elements.set(key, {
        key, identity: seed.identity ?? { kind: 'structural', stable: false, ambiguous: false },
        componentId: seed.componentId ?? 'unknown', component: seed.component ?? 'Element',
        variant: seed.variant ?? 'default', size: seed.size ?? 'regular',
        byViewport: new Map(),
      });
      model.order.push(key);
    }
    const entry = model.elements.get(key);
    if (seed.componentId) entry.componentId = seed.componentId;
    if (seed.component) entry.component = seed.component;
    if (seed.variant) entry.variant = seed.variant;
    if (seed.size) entry.size = seed.size;
    if (seed.identity) entry.identity = seed.identity;
    return entry;
  };

  const viewOf = (entry, viewportId, selector) => {
    if (!entry.byViewport.has(viewportId)) {
      entry.byViewport.set(viewportId, {
        viewportId, selector, properties: new Map(), evidence: null,
        documentRect: null, elementRect: null, measured: false,
      });
    }
    const view = entry.byViewport.get(viewportId);
    if (selector) view.selector = selector;
    return view;
  };

  const propertyOf = (view, property) => {
    if (!view.properties.has(property)) view.properties.set(property, { property, status: 'pending' });
    return view.properties.get(property);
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
        model.catalog = payload.catalog ?? null;
        model.toolchain = payload.toolchain ?? null;
        for (const entry of payload.plan?.viewports ?? []) viewport(entry.id, entry);
        model.url = payload.plan?.url ?? null;
        break;
      case 'browser.ready':
        model.toolchain = { ...(model.toolchain ?? {}), chromium: payload.chromium };
        break;
      case 'viewport.started':
        viewport(viewportId, payload).state = 'loading';
        break;
      case 'page.started':
        model.url = payload.url ?? model.url;
        break;
      case 'page.ready':
        viewport(viewportId).state = 'ready';
        break;
      case 'page.captured':
        viewport(viewportId).snapshot = {
          path: payload.path, sha256: payload.sha256, documentSize: payload.documentSize,
        };
        break;
      case 'element.matched': {
        const entry = element(payload.elementKey ?? `selector:${payload.selector}`, {
          identity: payload.identity, componentId: payload.componentId,
          component: payload.component, variant: payload.variant, size: payload.size,
        });
        viewOf(entry, viewportId, payload.selector).measuring = true;
        viewport(viewportId).matched += 1;
        break;
      }
      case 'element.excluded':
        viewport(viewportId).excluded += 1;
        model.excluded.push({
          viewportId, selector: payload.selector, elementKey: payload.elementKey,
          componentId: payload.componentId, reason: payload.reason,
        });
        break;
      case 'element.measured': {
        const entry = element(payload.elementKey ?? `selector:${payload.selector}`);
        const view = viewOf(entry, viewportId, payload.selector);
        const property = propertyOf(view, payload.property);
        Object.assign(property, {
          actual: payload.actual, unit: payload.unit, source: payload.source,
          status: payload.status, delta: payload.delta, reason: payload.reason,
        });
        view.documentRect = payload.documentRect ?? view.documentRect;
        view.elementRect = payload.elementRect ?? view.elementRect;
        view.measured = true;
        break;
      }
      case 'element.skipped': {
        const entry = element(payload.elementKey ?? `selector:${payload.selector}`);
        const view = viewOf(entry, viewportId, payload.selector);
        const property = propertyOf(view, payload.property);
        Object.assign(property, { status: 'skipped', reason: payload.reason });
        view.measured = true;
        break;
      }
      case 'check.evaluated': {
        const entry = findBySelector(model, viewportId, payload.selector);
        if (!entry) break;
        const view = viewOf(entry, viewportId, payload.selector);
        const property = propertyOf(view, payload.property ?? 'height');
        Object.assign(property, {
          expected: payload.expected?.value,
          tolerance: payload.expected?.tolerance,
          ruleId: payload.ruleId,
          status: payload.status ?? property.status,
          delta: payload.delta ?? property.delta,
        });
        if (payload.status === 'pass') viewport(viewportId).passed += 1;
        if (payload.status === 'fail') viewport(viewportId).failed += 1;
        break;
      }
      case 'evidence.captured': {
        const entry = findBySelector(model, viewportId, payload.selector);
        if (entry) {
          viewOf(entry, viewportId, payload.selector).evidence = {
            path: payload.path, sha256: payload.sha256, highlightRect: payload.highlightRect,
          };
        }
        break;
      }
      case 'finding.recorded': {
        const entry = findBySelector(model, viewportId, payload.selector);
        if (!entry) break;
        const view = viewOf(entry, viewportId, payload.selector);
        const property = propertyOf(view, payload.property);
        property.findingId = payload.id;
        model.findings.push({
          viewportId, elementKey: entry.key, componentId: payload.componentId ?? entry.componentId,
          component: entry.component, property: payload.property, id: payload.id,
          selector: payload.selector ?? view.selector,
          actual: payload.actual?.value, expected: payload.expected, delta: payload.delta,
          unit: property.unit,
        });
        break;
      }
      case 'viewport.completed': {
        const vp = viewport(payload.viewportId ?? viewportId);
        vp.state = payload.status === 'error' ? 'error' : 'done';
        vp.errorCode = payload.errorCode ?? null;
        break;
      }
      case 'error.raised':
        model.error = { code: payload.code, message: payload.message, viewportId: payload.viewportId ?? null };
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
      default: break;
    }
  }
  return model;
}

function findBySelector(model, viewportId, selector) {
  if (!selector) return null;
  for (const entry of model.elements.values()) {
    const view = entry.byViewport.get(viewportId);
    if (view?.selector === selector) return entry;
  }
  return null;
}

function ruleMeta(model, ruleId) {
  for (const component of model.plan?.components ?? []) {
    for (const rule of component.rules ?? []) if (rule.id === ruleId) return rule;
  }
  return null;
}

function scopeOf(rule) {
  if (!rule) return 'base';
  if (rule.viewports) return 'viewport';
  if (rule.sizes) return 'size';
  if (rule.variants) return 'variant';
  return 'base';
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
    'btn-details-close', 'viewport-config', 'viewport-progress', 'finding-list', 'component-list',
    'coverage-statement', 'view-focus', 'view-compare', 'chapter-list',
    'btn-chapter-prev', 'btn-chapter-next']) {
    nodes[id] = $(id);
  }
}

async function loadFixtures() {
  try {
    const data = await (await fetch('/api/fixtures')).json();
    state.fixtures = data.fixtures ?? [];
    state.selectedFixture = state.fixtures.find(f => f.catalog)?.id ?? state.fixtures[0]?.id ?? null;
    nodes['run-hint'].textContent = 'Each viewport is audited in a real Chromium context.';
  } catch {
    nodes['run-hint'].textContent = 'Could not reach the Studio server.';
  }
}

async function loadRuns() {
  try { state.runs = (await (await fetch('/api/runs')).json()).runs ?? []; } catch { state.runs = []; }
}

// ------------------------------------------------------------------ interactions

function wireInteractions() {
  nodes['btn-run'].addEventListener('click', startRun);
  nodes['btn-play'].addEventListener('click', () => (state.playing ? pause() : play()));
  nodes['btn-prev'].addEventListener('click', () => { pause(); seek(state.index - 1); });
  nodes['btn-next'].addEventListener('click', () => { pause(); seek(state.index + 1); });
  nodes['btn-chapter-prev'].addEventListener('click', () => stepChapter(-1));
  nodes['btn-chapter-next'].addEventListener('click', () => stepChapter(1));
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
    camera.tx = camera.x; camera.ty = camera.y;
    applyCameras(true);
  });
  nodes.stage.addEventListener('pointerup', (event) => {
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

// ------------------------------------------------------------------ run lifecycle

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
      method: 'POST', headers: { 'content-type': 'application/json' },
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
  Object.assign(state, {
    events: [], lastSeq: 0, index: -1, model: null, manifest: null, report: null, problems: [],
    selectedKey: null, selectedProperty: null, componentFilter: null,
    focusKey: null, streamEnded: false, autoFollow: true, runState: 'running',
  });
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
  state.report = await fetch(`/api/runs/${runId}/report`).then(r => r.ok ? r.json() : null).catch(() => null);
  const status = await fetch(`/api/runs/${runId}/status`).then(r => r.ok ? r.json() : null).catch(() => null);
  if (status) {
    state.problems = status.problems ?? [];
    if (status.state !== 'running') setRunState(status.state);
  }
  renderDetails();
  render();
}

function ingest(event) {
  if (!event || typeof event.seq !== 'number') return;
  if (event.seq <= state.lastSeq) return;
  if (event.seq > state.lastSeq + 1) { void recover(event); return; }
  state.events.push(event);
  state.lastSeq = event.seq;
  if (isLive()) { state.index = state.events.length - 1; render(); }
  else if (state.playing) render();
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
    seedPlan(state.model);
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
  if (!state.selectedKey) selectDefault();
  ensureValidSelection();
  renderAll();
  followSelection();
}

function seedPlan(model) {
  model.viewportOrder = PRESETS.filter(preset => state.enabledViewports.has(preset.id)).map(preset => preset.id);
  for (const id of model.viewportOrder) {
    const preset = PRESETS.find(item => item.id === id);
    model.viewports.set(id, {
      id, label: preset.label, width: preset.width, height: preset.height, deviceScaleFactor: 1,
      state: 'pending', snapshot: null, matched: 0, excluded: 0, failed: 0, passed: 0,
    });
  }
}

function selectDefault() {
  const firstFinding = state.model.findings[0];
  if (firstFinding) {
    state.selectedKey = firstFinding.elementKey;
    state.selectedProperty = firstFinding.property;
    return;
  }
  const firstElement = state.model.order[0];
  if (firstElement) {
    state.selectedKey = firstElement;
    const view = state.model.elements.get(firstElement)?.byViewport.get(state.activeViewportId);
    state.selectedProperty = [...(view?.properties.keys() ?? [])][0] ?? null;
  }
}

function ensureValidSelection() {
  const entry = state.selectedKey ? state.model.elements.get(state.selectedKey) : null;
  if (!entry) { state.selectedKey = null; state.selectedProperty = null; return; }
  const view = entry.byViewport.get(state.activeViewportId) ?? [...entry.byViewport.values()][0];
  if (!view) return;
  if (!state.selectedProperty || !view.properties.has(state.selectedProperty)) {
    const failing = [...view.properties.values()].find(property => property.status === 'fail');
    const ambiguous = [...view.properties.values()].find(property => property.status === 'ambiguous');
    state.selectedProperty = (failing ?? ambiguous ?? [...view.properties.values()][0])?.property ?? null;
  }
}

function renderAll() {
  renderMode();
  renderFixtures();
  renderViewportConfig();
  renderComponents();
  renderFindings();
  renderChapters();
  renderRuns();
  renderDevices();
  renderInspector();
  renderTimeline();
  renderViewportProgress();
  renderCoverage();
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
    state.model = derive(state.events, state.events.length - 1);
    const finding = state.model.findings[0];
    if (finding && state.autoFollow) {
      state.activeViewportId = finding.viewportId;
      state.selectedKey = finding.elementKey;
      state.selectedProperty = finding.property;
      state.focusKey = null;
    }
  }
  render();
}

function renderMode() {
  nodes['btn-replay'].disabled = state.events.length === 0;
  nodes['btn-play'].disabled = state.events.length < 2;
  nodes['btn-prev'].disabled = state.index <= 0;
  nodes['btn-next'].disabled = state.index >= state.events.length - 1;
  nodes['btn-play'].textContent = state.playing ? '❚❚' : '▶';
  nodes['btn-play'].classList.toggle('is-playing', state.playing);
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
    : `Runs at ${count} viewport${count === 1 ? '' : 's'}.`;
}

function componentStats(model) {
  const stats = new Map();
  for (const component of model.plan?.components ?? []) {
    stats.set(component.id, { id: component.id, name: component.name, elements: 0, failed: 0, ambiguous: 0, excluded: 0 });
  }
  for (const entry of model.elements.values()) {
    const stat = stats.get(entry.componentId);
    if (!stat) continue;
    for (const view of entry.byViewport.values()) {
      stat.elements += 1;
      const values = [...view.properties.values()];
      if (values.some(property => property.status === 'fail')) stat.failed += 1;
      else if (values.some(property => property.status === 'ambiguous')) stat.ambiguous += 1;
    }
  }
  for (const exclusion of model.excluded) {
    const stat = stats.get(exclusion.componentId);
    if (stat) stat.excluded += 1;
  }
  return [...stats.values()];
}

function renderComponents() {
  const model = state.model;
  const list = nodes['component-list'];
  list.innerHTML = '';
  const stats = componentStats(model);
  if (!stats.length) {
    list.innerHTML = '<p class="empty">Run an audit to see components.</p>';
    return;
  }
  for (const stat of stats) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'component-row';
    button.setAttribute('aria-pressed', String(state.componentFilter === stat.id));
    const total = stat.elements || 1;
    button.innerHTML = `<span class="component-row__name">${escapeHtml(stat.name)}</span>
      <span class="component-row__count">${stat.elements} · ${stat.failed} fail</span>
      <span class="component-row__bar">
        <i style="width:${(stat.elements - stat.failed - stat.ambiguous) / total * 100}%;background:var(--pass)"></i>
        <i style="width:${stat.ambiguous / total * 100}%;background:var(--skip)"></i>
        <i style="width:${stat.failed / total * 100}%;background:var(--fail)"></i>
      </span>`;
    button.addEventListener('click', () => {
      state.componentFilter = state.componentFilter === stat.id ? null : stat.id;
      renderComponents();
      renderFindings();
    });
    list.append(button);
  }
  if (model.excluded.length) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `${model.excluded.length} element(s) excluded by the catalog.`;
    list.append(note);
  }
}

function renderFindings() {
  const model = state.model;
  const findings = model.findings.filter(finding =>
    !state.componentFilter || finding.componentId === state.componentFilter);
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
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'finding-row';
    row.setAttribute('aria-current', String(
      finding.elementKey === state.selectedKey && finding.viewportId === state.activeViewportId));
    const viewport = model.viewports.get(finding.viewportId);
    row.innerHTML = `<span class="finding-row__vp">${escapeHtml(viewport?.label ?? finding.viewportId)}</span>
      <span class="finding-row__sel">${escapeHtml(finding.component)} · ${escapeHtml(finding.property)}</span>
      <span class="finding-row__delta">${finding.delta > 0 ? '+' : ''}${fmtValue(finding.delta, finding.unit)}</span>`;
    row.addEventListener('click', () => {
      pause();
      state.selectedKey = finding.elementKey;
      state.selectedProperty = finding.property;
      state.activeViewportId = finding.viewportId;
      state.autoFollow = false;
      state.componentFilter = null;
      if (state.runState === 'completed' || state.runState === 'failed') seek(state.events.length - 1);
      render();
    });
    nodes['finding-list'].append(row);
  }
}


/** Chapters group the raw event stream into Run → Viewport → Component → Element → Finding → Cause. */
function buildChapters() {
  const items = [];
  for (let index = 0; index < state.events.length; index++) {
    const event = state.events[index];
    const payload = event.payload ?? {};
    switch (event.type) {
      case 'viewport.started':
        items.push({ level: 'viewport', label: payload.label ?? payload.viewportId, index });
        break;
      case 'element.matched':
        items.push({ level: 'component', label: payload.component ?? '', index });
        break;
      case 'finding.recorded':
        items.push({
          level: 'finding',
          label: [payload.component, payload.property].filter(Boolean).join(' · ') || 'finding',
          index,
        });
        break;
      case 'cause.attributed':
        items.push({ level: 'cause', label: payload.property ?? 'cause', index });
        break;
      default:
        break;
    }
  }
  return items;
}

function currentChapterIndex(chapters) {
  let current = -1;
  for (let index = 0; index < chapters.length; index++) {
    if (chapters[index].index <= state.index) current = index;
    else break;
  }
  return current;
}

function stepChapter(direction) {
  if (!state.events.length) return;
  const chapters = buildChapters();
  if (!chapters.length) return;
  pause();
  const current = currentChapterIndex(chapters);
  const target = direction > 0
    ? chapters.find((chapter, index) => index > current)
    : [...chapters].reverse().find(chapter => chapter.index < Math.max(state.index, 0) && chapter.index < state.index);
  if (target) seek(target.index);
}

function renderChapters() {
  const container = nodes['chapter-list'];
  if (!container) return;
  if (!state.events.length) {
    container.innerHTML = '<p class="empty">No recording yet.</p>';
    return;
  }
  const chapters = buildChapters();
  const current = currentChapterIndex(chapters);
  const limit = 240;
  const shown = chapters.slice(0, limit);
  container.innerHTML = '';
  shown.forEach((chapter, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chapter';
    button.dataset.level = chapter.level;
    button.setAttribute('aria-current', String(index === current));
    const count = chapters.filter((entry, entryIndex) => entry.level === chapter.level && entryIndex >= index
      && (entryIndex === index || chapters[entryIndex - 1]?.level === chapter.level)).length;
    button.innerHTML = `<span class="chapter__level">${chapter.level}</span>
      <span class="chapter__label">${escapeHtml(chapter.label)}</span>
      <span class="chapter__count">${Math.min(count, 99)}</span>`;
    button.addEventListener('click', () => {
      pause();
      seek(chapter.index);
      if (state.mode === 'live') setMode('recorded');
    });
    container.append(button);
  });
  if (chapters.length > limit) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `${chapters.length - limit} more chapters — scrub the timeline for the rest.`;
    container.append(note);
  }
  nodes['btn-chapter-prev'].disabled = current <= 0;
  nodes['btn-chapter-next'].disabled = current >= chapters.length - 1;
}

function renderRuns() {
  if (!state.runs.length) {
    nodes['run-list'].innerHTML = '<li class="empty">No runs recorded yet</li>';
    return;
  }
  nodes['run-list'].innerHTML = '';
  for (const run of state.runs.slice(0, 8)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'run-item';
    button.setAttribute('aria-current', String(run.runId === state.runId));
    const summary = run.summary
      ? `${run.summary.failed ?? 0} failed · ${run.summary.passed ?? 0} passed${run.summary.errors ? ` · ${run.summary.errors} err` : ''}`
      : 'no report';
    button.innerHTML = `<span class="run-item__top">
        <span class="run-item__id">${run.runId.slice(0, 8)}</span>
        <span class="run-item__state" data-s="${run.status}">${run.status}</span>
      </span>
      <span class="run-item__meta">${escapeHtml(run.fixture ?? 'run')} · ${run.viewports ?? 1} vp · ${summary}</span>`;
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
    <div class="overlay-layer"><div class="annotations"></div></div>
    <span class="vp-badge"></span>
    <span class="vp-size"></span>`;
  const record = {
    key, root,
    window: root.querySelector('.device__window'),
    layer: root.querySelector('.page-layer'),
    shot: root.querySelector('img.shot:not(.ghost)'),
    ghost: root.querySelector('img.ghost'),
    annotations: root.querySelector('.annotations'),
    badge: root.querySelector('.vp-badge'),
    sizeLabel: root.querySelector('.vp-size'),
    viewportId: viewport.id, snapshotPath: null, pageWidth: null, pageHeight: null, fit: 1,
  };
  root.addEventListener('click', (event) => {
    const box = event.target.closest('.anno-box');
    if (box?.dataset.key) {
      state.selectedKey = box.dataset.key;
      state.activeViewportId = record.viewportId;
      state.autoFollow = false;
      ensureValidSelection();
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
  if (state.viewMode === 'focus') renderFocusDevice();
  else renderCompareDevices();
  layoutDevices();
  applyCameras(true);
}

function renderFocusDevice() {
  const model = state.model;
  const viewport = model.viewports.get(state.activeViewportId);
  for (const key of [...devices.keys()]) {
    if (key !== 'focus') { devices.get(key).root.remove(); devices.delete(key); }
  }
  if (!viewport) { nodes['stage-empty'].hidden = false; return; }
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
    updateDevice(deviceFor(viewportId, viewport), viewport, false);
  }
  for (const key of [...devices.keys()]) {
    if (!wanted.has(key)) { devices.get(key).root.remove(); devices.delete(key); }
  }
  nodes['stage-empty'].hidden = devices.size > 0;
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
      record.ghost.src = record.shot.src;
      record.ghost.style.opacity = '1';
      record.shot.onload = () => { record.ghost.style.opacity = '0'; record.shot.onload = null; };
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
    };
    if (record.shot.complete) applySize();
    else record.shot.onload = () => { applySize(); record.shot.onload = null; };
  }
  record.root.style.visibility = snapshot ? 'visible' : 'hidden';
  if (snapshot) renderAnnotations(record, viewport);
}

// ------------------------------------------------------------------ property visualisations

function project(record, rect) {
  const camera = getCamera(record.key);
  const scale = record.fit * camera.z;
  return {
    left: rect.x * scale + camera.x,
    top: rect.y * scale + camera.y,
    width: rect.width * scale,
    height: rect.height * scale,
    scale,
  };
}

const statusOf = (view) => {
  const values = [...view.properties.values()];
  if (values.some(property => property.status === 'fail')) return 'fail';
  if (values.some(property => property.status === 'ambiguous')) return 'ambiguous';
  if (values.some(property => property.status === 'unsupported')) return 'unsupported';
  if (values.some(property => property.status === 'skipped')) return 'skipped';
  if (values.length && values.every(property => property.status === 'pass')) return 'pass';
  return 'pending';
};

function renderAnnotations(record, viewport) {
  const layer = record.annotations;
  layer.replaceChildren();
  const model = state.model;

  for (const entry of model.elements.values()) {
    const view = entry.byViewport.get(viewport.id);
    if (!view?.documentRect || view.documentRect.width <= 0 || view.documentRect.height <= 0) continue;
    const box = document.createElement('div');
    box.className = `anno-box${entry.key === state.selectedKey ? ' is-selected' : ''}`;
    box.dataset.status = statusOf(view);
    box.dataset.key = entry.key;
    box.style.pointerEvents = 'auto';
    box.style.cursor = 'pointer';
    const rect = project(record, view.documentRect);
    Object.assign(box.style, {
      left: `${rect.left}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`,
    });
    layer.append(box);
  }

  const entry = state.selectedKey ? model.elements.get(state.selectedKey) : null;
  const view = entry?.byViewport.get(viewport.id);
  if (!entry || !view?.documentRect || view.documentRect.width <= 0) return;
  drawProperty(record, layer, view, state.selectedProperty);
}

function label(layer, text, status, left, top) {
  const node = document.createElement('div');
  node.className = 'anno-label';
  node.dataset.status = status;
  node.textContent = text;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  layer.append(node);
  return node;
}

function drawProperty(record, layer, view, property) {
  const prop = property ? view.properties.get(property) : null;
  if (!prop) return;
  const status = prop.status ?? 'pending';
  const rect = project(record, view.documentRect);
  const unit = prop.unit ?? 'px';
  const measured = fmtValue(prop.actual?.value, unit);
  const expected = fmtValue(prop.expected, unit);
  const text = `${property}: ${measured}${expected !== '—' ? ` (expected ${expected})` : ''}`;
  const kind = VISUAL[property] ?? 'dimension-v';

  if (kind === 'dimension-v') {
    const x = rect.left + rect.width + 18;
    layer.append(bracket(record, x, rect.top, x, rect.top + rect.height, status));
    label(layer, text, status, x + 34, rect.top + rect.height / 2);
    return;
  }
  if (kind === 'dimension-h') {
    const y = rect.top + rect.height + 16;
    layer.append(bracket(record, rect.left, y, rect.left + rect.width, y, status, true));
    label(layer, text, status, rect.left + rect.width / 2, y + 18);
    return;
  }
  if (kind === 'region-in' || kind === 'region-out') {
    const side = property.split('-')[1];
    const value = Number(prop.actual?.value ?? 0);
    const thickness = Math.max(value * rect.scale, 2);
    const region = document.createElement('div');
    region.className = `anno-region${kind === 'region-out' ? ' anno-region--margin' : ''}${status === 'fail' ? ' anno-region--fail' : ''}`;
    Object.assign(region.style, regionRect(rect, side, thickness));
    layer.append(region);
    label(layer, text, status, regionCenter(rect, side, thickness).x, regionCenter(rect, side, thickness).y);
    return;
  }
  if (kind.startsWith('edge-')) {
    const edge = kind.slice(5);
    const value = Number(prop.actual?.value ?? 0);
    const thickness = Math.max(value * rect.scale, 3);
    const bar = document.createElement('div');
    bar.className = `anno-edge${status === 'fail' ? ' anno-edge--fail' : ''}`;
    const vertical = edge === 'top' || edge === 'bottom';
    Object.assign(bar.style, vertical
      ? {
        left: `${rect.left}px`, width: `${rect.width}px`,
        top: `${edge === 'top' ? rect.top : rect.top + rect.height - thickness / 2}px`,
        height: `${thickness}px`,
      }
      : {
        top: `${rect.top}px`, height: `${rect.height}px`,
        left: `${edge === 'left' ? rect.left : rect.left + rect.width - thickness / 2}px`,
        width: `${thickness}px`,
      });
    layer.append(bar);
    label(layer, text, status, rect.left + rect.width / 2, edge === 'top' ? rect.top - 12 : rect.top + rect.height + 12);
    return;
  }
  if (kind.startsWith('corner-')) {
    const size = Math.max(Number(prop.actual?.value ?? 0) * rect.scale, 10);
    const corner = kind.slice(7);
    const arc = document.createElement('div');
    arc.className = `anno-arc${status === 'fail' ? ' anno-arc--fail' : ''}`;
    arc.style.width = `${size * 2}px`;
    arc.style.height = `${size * 2}px`;
    const anchor = {
      tl: [rect.left - size, rect.top - size],
      tr: [rect.left + rect.width - size, rect.top - size],
      br: [rect.left + rect.width - size, rect.top + rect.height - size],
      bl: [rect.left - size, rect.top + rect.height - size],
    }[corner] ?? [rect.left, rect.top];
    arc.style.left = `${anchor[0]}px`;
    arc.style.top = `${anchor[1]}px`;
    layer.append(arc);
    label(layer, text, status, rect.left + rect.width / 2, rect.top - 14);
    return;
  }
  if (kind === 'type') {
    const lineHeight = Number(view.properties.get('line-height')?.actual?.value ?? 0);
    const lines = lineHeight > 0 ? Math.max(1, Math.round(rect.height / (lineHeight * rect.scale))) : 1;
    for (let index = 1; index <= lines; index++) {
      const guide = document.createElement('div');
      guide.className = 'anno-guide';
      guide.style.left = `${rect.left}px`;
      guide.style.width = `${rect.width}px`;
      guide.style.top = `${rect.top + (rect.height / lines) * index}px`;
      layer.append(guide);
    }
    label(layer, text, status, rect.left + rect.width / 2, rect.top - 12);
    return;
  }
  if (kind === 'colour') {
    const swatch = document.createElement('div');
    swatch.className = 'anno-swatch';
    swatch.style.left = `${rect.left}px`;
    swatch.style.top = `${rect.top - 26}px`;
    swatch.innerHTML = `<i style="background:${escapeHtml(String(prop.actual?.value ?? 'transparent'))}"></i>
      <span>${escapeHtml(measured)}</span>
      <i style="background:${escapeHtml(String(prop.expected ?? 'transparent'))}"></i>
      <span>${escapeHtml(expected)}</span>`;
    layer.append(swatch);
    return;
  }
  label(layer, text, status, rect.left + rect.width / 2, rect.top - 12);
}

function bracket(record, x1, y1, x2, y2, status, horizontal = false) {
  const group = document.createElement('div');
  const cls = status === 'fail' ? ' anno-bracket--fail' : status === 'pass' ? ' anno-bracket--pass' : '';
  if (horizontal) {
    group.innerHTML = `<div class="anno-bracket${cls}" style="position:absolute;left:${x1}px;top:${y1}px;width:${Math.max(x2 - x1, 1)}px;height:1.5px"></div>
      <div class="anno-bracket${cls}" style="position:absolute;left:${x1}px;top:${y1 - 5}px;width:1.5px;height:11px"></div>
      <div class="anno-bracket${cls}" style="position:absolute;left:${x2}px;top:${y1 - 5}px;width:1.5px;height:11px"></div>`;
  } else {
    group.innerHTML = `<div class="anno-bracket${cls}" style="position:absolute;left:${x1}px;top:${y1}px;width:1.5px;height:${Math.max(y2 - y1, 1)}px"></div>
      <div class="anno-bracket${cls}" style="position:absolute;left:${x1 - 5}px;top:${y1}px;width:11px;height:1.5px"></div>
      <div class="anno-bracket${cls}" style="position:absolute;left:${x1 - 5}px;top:${y2}px;width:11px;height:1.5px"></div>`;
  }
  return group;
}

function regionRect(rect, side, thickness) {
  if (side === 'top') return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${thickness}px` };
  if (side === 'bottom') return { left: `${rect.left}px`, top: `${rect.top + rect.height - thickness}px`, width: `${rect.width}px`, height: `${thickness}px` };
  if (side === 'left') return { left: `${rect.left}px`, top: `${rect.top}px`, width: `${thickness}px`, height: `${rect.height}px` };
  return { left: `${rect.left + rect.width - thickness}px`, top: `${rect.top}px`, width: `${thickness}px`, height: `${rect.height}px` };
}

function regionCenter(rect, side, thickness) {
  if (side === 'top') return { x: rect.left + rect.width - 40, y: rect.top + thickness / 2 };
  if (side === 'bottom') return { x: rect.left + rect.width - 40, y: rect.top + rect.height - thickness / 2 };
  if (side === 'left') return { x: rect.left + thickness / 2, y: rect.top + rect.height / 2 };
  return { x: rect.left + rect.width - thickness / 2, y: rect.top + rect.height / 2 };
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
    Object.assign(record.root.style, {
      width: `${width}px`, height: `${height}px`,
      left: `${(stage.width - width) / 2}px`, top: `${(stage.height - height) / 2}px`,
    });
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
    const scale = Math.min(cellWidth / viewport.width, availableHeight / viewport.height);
    const width = viewport.width * scale;
    const height = viewport.height * scale;
    record.fit = scale;
    Object.assign(record.root.style, {
      width: `${width}px`, height: `${height}px`,
      left: `${pad + index * (cellWidth + gap) + (cellWidth - width) / 2}px`,
      top: `${(stage.height - height) / 2}px`,
    });
  });
}

function applyCameras(instant = false) {
  for (const [key, record] of devices) {
    const camera = getCamera(key);
    if (instant) { camera.x = camera.tx; camera.y = camera.ty; camera.z = camera.tz; }
    record.layer.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${record.fit * camera.z})`;
    const viewport = state.model.viewports.get(record.viewportId);
    if (viewport && record.root.style.visibility !== 'hidden') renderAnnotations(record, viewport);
  }
}

function focusSelection() {
  const model = state.model;
  const entry = state.selectedKey ? model.elements.get(state.selectedKey) : null;
  for (const [key, record] of devices) {
    const view = entry?.byViewport.get(record.viewportId);
    const camera = getCamera(key);
    if (!view?.documentRect || view.documentRect.width <= 0) {
      Object.assign(camera, { tx: 0, ty: 0, tz: 1 });
      continue;
    }
    const windowWidth = record.root.clientWidth;
    const windowHeight = record.root.clientHeight;
    const z = state.viewMode === 'focus' ? (view.documentRect.height * record.fit < 160 ? 1.45 : 1.12) : 1;
    const scale = record.fit * z;
    const cx = view.documentRect.x + view.documentRect.width / 2;
    const cy = view.documentRect.y + view.documentRect.height / 2;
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
  const entry = state.selectedKey ? state.model.elements.get(state.selectedKey) : null;
  const view = entry?.byViewport.get(state.activeViewportId);
  const key = `${state.selectedKey}:${state.activeViewportId}:${state.selectedProperty}:${state.viewMode}:${view?.documentRect ? 'r' : 'n'}`;
  if (key === state.focusKey) return;
  state.focusKey = key;
  focusSelection();
}

function animateCameras() {
  const targets = [...cameras.entries()].filter(([, camera]) =>
    camera.x !== camera.tx || camera.y !== camera.ty || camera.z !== camera.tz);
  if (!targets.length) { applyCameras(); return; }
  if (reducedMotion.matches) { applyCameras(true); return; }
  if (cameraFrame) cancelAnimationFrame(cameraFrame);
  const started = targets.map(([key, camera]) => ({ camera, from: { x: camera.x, y: camera.y, z: camera.z } }));
  const began = performance.now();
  const duration = 540;
  const step = (now) => {
    const t = clamp((now - began) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    for (const { camera, from } of started) {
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


/** Find the engine-reported cause for the selected property at the selected viewport. */
function causeForSelected() {
  const causes = state.report?.causes ?? [];
  if (!state.selectedKey || !state.selectedProperty) return null;
  return causes.find(entry => entry.affected.some(affected =>
    affected.viewportId === state.activeViewportId
    && affected.elementKey === state.selectedKey
    && affected.property === state.selectedProperty)) ?? null;
}

function renderCause(cause) {
  if (!cause) return '';
  const declaration = cause.declaration;
  const where = declaration
    ? (declaration.line === null
      ? `${escapeHtml(declaration.file)} · inline style`
      : `${escapeHtml(declaration.file)}:${declaration.line}:${declaration.column}`)
    : 'no source location';
  const badges = [];
  if (declaration?.layer) badges.push(`<span class="cause__badge" data-tone="layer">layer ${escapeHtml(declaration.layer)}</span>`);
  if (declaration?.important) badges.push('<span class="cause__badge" data-tone="media">!important</span>');
  for (const media of cause.media ?? []) badges.push(`<span class="cause__badge" data-tone="media">${escapeHtml(media)}</span>`);
  if (declaration) {
    badges.push(`<span class="cause__badge">specificity ${declaration.specificity.join('-')}</span>`);
    if (declaration.varChain?.length) {
      badges.push(`<span class="cause__badge">${escapeHtml(declaration.varChain.join(' → '))}</span>`);
    }
  }
  const cf = cause.counterfactual;
  if (cf?.confirmed) {
    badges.push(`<span class="cause__badge" data-tone="cf">counterfactual ✓ ${escapeHtml(String(cf.before))} → ${escapeHtml(String(cf.after))}</span>`);
  } else if (cf?.attempted) {
    badges.push('<span class="cause__badge" data-tone="cf-bad">counterfactual not confirmed</span>');
  }
  const competing = cause.competing ?? [];
  const competingRows = competing.map(entry => `
    <div data-wins="${entry.matches}">
      <span>${escapeHtml(entry.selector)}</span>
      <span>${escapeHtml(entry.text)}</span>
      <span>${entry.line === null ? 'inline' : `:${entry.line}`}</span>
    </div>`).join('');
  const affected = cause.affected.map(entry => `
    <button type="button" data-cfp="${escapeHtml(entry.viewportId)}" data-cfk="${escapeHtml(entry.elementKey)}" data-cfprop="${escapeHtml(entry.property)}">
      <span class="cause__vp">${escapeHtml(state.model.viewports.get(entry.viewportId)?.label ?? entry.viewportId)}</span>
      <span class="cause__sel">${escapeHtml(entry.selector)}</span>
      <span class="cause__val">${escapeHtml(String(entry.measured))}</span>
    </button>`).join('');
  return `<div class="cause">
    <div class="cause__head">
      <span class="cause__kind">${escapeHtml(cause.kind)} · ${escapeHtml(cause.attribution)}</span>
    </div>
    <p class="cause__text">${escapeHtml(cause.explanation)}</p>
    <div class="cause__where"><span class="cause__file">${where}</span>
      <span>${escapeHtml(declaration?.selector ?? '')}</span></div>
    ${declaration ? `<code class="cause__code">${escapeHtml(declaration.text)}</code>` : ''}
    <div class="cause__badges">${badges.join('')}</div>
    ${competing.length > 1 ? `<details><summary>Competing declarations (${competing.length})</summary>
      <div class="cause__competing">${competingRows}</div></details>` : ''}
    <details><summary>Affected findings (${cause.affected.length})</summary>
      <div class="cause__affected">${affected}</div></details>
  </div>`;
}

function renderInspector() {
  const model = state.model;
  const container = nodes.inspector;
  const entry = model && state.selectedKey ? model.elements.get(state.selectedKey) : null;
  if (!entry) {
    container.innerHTML = `<p class="empty">${state.events.length ? 'Waiting for the engine to match an element…' : 'No element selected.'}</p>`;
    return;
  }
  const view = entry.byViewport.get(state.activeViewportId);
  const properties = view ? [...view.properties.values()] : [];
  const rows = properties.map((property) => {
    const rule = ruleMeta(model, property.ruleId);
    const scope = scopeOf(rule);
    const selected = property.property === state.selectedProperty;
    return `<tr data-property="${escapeHtml(property.property)}" aria-selected="${selected}">
      <td class="name">${escapeHtml(property.property)}</td>
      <td class="num">${fmtValue(property.expected, property.unit ?? 'px')}</td>
      <td class="num" data-status="${property.status}">${fmtValue(property.actual?.value, property.unit ?? 'px')}</td>
      <td><span class="pill" data-status="${property.status}">${statusLabel(property.status)}</span>
          ${scope !== 'base' ? `<span class="scope-badge" data-scope="${scope}">${scope}</span>` : ''}</td>
    </tr>`;
  }).join('');

  const failing = properties.filter(property => property.status === 'fail');

  // The same property across every viewport: consistent defect or viewport-specific?
  const selected = state.selectedProperty;
  const across = model.viewportOrder.map((viewportId) => {
    const vp = model.viewports.get(viewportId);
    const view2 = entry.byViewport.get(viewportId);
    const prop = selected ? view2?.properties.get(selected) : null;
    return { viewportId, vp, prop, present: Boolean(view2) };
  });
  const measuredAcross = across.filter(item => item.prop?.status && item.prop.status !== 'pending');
  const failingAcross = across.filter(item => item.prop?.status === 'fail');
  const consistency = !selected ? ''
    : failingAcross.length === 0
      ? (measuredAcross.length ? `Within tolerance in <strong>${measuredAcross.length}</strong> measured viewport${measuredAcross.length === 1 ? '' : 's'}.` : 'Not measured yet.')
      : failingAcross.length === measuredAcross.length
        ? `Fails in <strong>all ${measuredAcross.length}</strong> measured viewport${measuredAcross.length === 1 ? '' : 's'} — a consistent defect.`
        : `Fails in <strong>${failingAcross.map(item => item.vp?.label ?? item.viewportId).join(', ')}</strong> only — viewport-specific.`;
  const acrossRows = across.map((item) => {
    const unit = item.prop?.unit ?? 'px';
    const value = item.prop?.actual
      ? (unit === 'color' ? String(item.prop.actual.value) : `${fmtValue(item.prop.actual.value, unit)} ${unit}`)
      : item.prop?.status === 'skipped' ? (item.prop.reason ?? 'skipped')
        : item.present ? '—' : 'not matched';
    const status = item.prop?.status ?? (item.present ? 'pending' : 'missing');
    return `<tr>
      <td class="vp-name">${escapeHtml(item.vp?.label ?? item.viewportId)}</td>
      <td class="vp-size">${item.vp?.width ?? '?'}×${item.vp?.height ?? '?'}</td>
      <td class="vp-value" data-status="${status}">${escapeHtml(value)}</td>
      <td><span class="pill" data-status="${status}">${statusLabel(status)}</span></td>
    </tr>`;
  }).join('');
  const evidence = view?.evidence
    ? `<div class="evidence">
         <img src="/api/runs/${state.runId}/files/${view.evidence.path}" alt="Evidence for ${escapeHtml(entry.key)}">
         <div class="evidence__row">
           <span>sha256 ${view.evidence.sha256.slice(0, 10)}…</span>
           <a href="/api/runs/${state.runId}/files/${view.evidence.path}" target="_blank" rel="noreferrer">open PNG</a>
         </div>
       </div>`
    : `<div class="evidence"><p class="empty">No evidence for this element at this viewport.</p></div>`;

  const rule = state.selectedProperty ? properties.find(property => property.property === state.selectedProperty) : null;
  const ruleInfo = rule ? ruleMeta(model, rule.ruleId) : null;
  const ruleText = rule
    ? `<div class="why"><strong>${escapeHtml(rule.property)}</strong> ·
         expected <strong>${fmtValue(rule.expected, rule.unit ?? 'px')}</strong>
         (${ruleInfo?.unit ?? 'px'}, tolerance ${rule.tolerance ?? 0}, source user-confirmed)
         ${ruleInfo?.viewports ? `· applies to viewport <strong>${ruleInfo.viewports.join(', ')}</strong>` : ''}
         ${ruleInfo?.variants ? `· variant <strong>${ruleInfo.variants.join(', ')}</strong>` : ''}
         ${ruleInfo?.sizes ? `· size <strong>${ruleInfo.sizes.join(', ')}</strong>` : ''}
       </div>`
    : '';

  const cause = window.__causeLookup ?? null;
  const missing = !view
    ? `<div class="why">This element was not matched at this width. The engine reports absence rather than inventing a correspondence.</div>`
    : '';

  container.innerHTML = `
    <div class="insp-head">
      <div>
        <div class="insp-title">${escapeHtml(entry.component)} · <span style="color:var(--muted-2)">${escapeHtml(entry.variant)}${entry.size !== 'regular' ? ` / ${escapeHtml(entry.size)}` : ''}</span></div>
        <div class="insp-sub">${escapeHtml(entry.key)}</div>
      </div>
      <span class="pill" data-status="${view ? statusOf(view) : 'pending'}">${statusLabel(view ? statusOf(view) : 'pending')}</span>
    </div>
    ${missing}
    <table class="prop-table">
      <thead><tr><th>Property</th><th style="text-align:right">Expected</th><th style="text-align:right">Measured</th><th>Status</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="empty">No properties inspected at this viewport.</td></tr>'}</tbody>
    </table>
    <table class="vp-table">
      <thead><tr><th>${escapeHtml(selected ?? 'Property')}</th><th>Size</th><th style="text-align:right">Measured</th><th></th></tr></thead>
      <tbody>${acrossRows}</tbody>
    </table>
    ${consistency ? `<div class="consistency">${consistency}</div>` : ''}
    ${ruleText}
    ${renderCause(causeForSelected())}
    ${failing.length > 1 ? `<div class="why">${failing.length} properties fail on this element at this viewport.</div>` : ''}
    ${evidence}
    <dl class="meta">
      <dt>Identity</dt><dd>${escapeHtml(entry.identity.kind)}${entry.identity.stable ? '' : ' (unstable)'}${entry.identity.ambiguous ? ' · ambiguous' : ''}</dd>
      <dt>Selector</dt><dd>${escapeHtml(view?.selector ?? '—')}</dd>
    </dl>`;

  for (const button of container.querySelectorAll('.cause__affected button')) {
    button.addEventListener('click', () => {
      state.selectedKey = button.dataset.cfk;
      state.selectedProperty = button.dataset.cfprop;
      state.activeViewportId = button.dataset.cfp;
      state.autoFollow = false;
      state.focusKey = null;
      if (state.runState === 'completed' || state.runState === 'failed') seek(state.events.length - 1);
      else render();
    });
  }
  for (const row of container.querySelectorAll('tr[data-property]')) {
    row.addEventListener('click', () => {
      state.selectedProperty = row.dataset.property;
      render();
    });
  }
}

function statusLabel(status) {
  return status === 'pass' ? 'PASS'
    : status === 'fail' ? 'FAIL'
      : status === 'skipped' ? 'SKIP'
        : status === 'unsupported' ? 'N/A'
          : status === 'ambiguous' ? 'AMBIG'
            : '…';
}

function renderCoverage() {
  const model = state.model;
  const statement = nodes['coverage-statement'];
  if (!model.plan) { statement.textContent = ''; return; }
  // The coverage statement is written by the engine, not by the interface.
  const engine = state.report?.coverage?.statement;
  if (engine) { statement.textContent = engine; return; }
  const rules = (model.plan.components ?? []).reduce((total, component) => total + (component.rules?.length ?? 0), 0);
  const inspected = new Set([...model.elements.values()].flatMap(entry =>
    [...entry.byViewport.keys()].map(viewportId => `${viewportId}:${entry.key}`))).size;
  statement.textContent = `${model.plan.components.length} components · ${rules} confirmed rules · `
    + `${inspected} element/viewport pairs inspected`
    + `${model.excluded.length ? ` · ${model.excluded.length} excluded` : ''}`;
}

// ------------------------------------------------------------------ timeline

function renderTimeline() {
  const rail = nodes.rail;
  // Ticks are appended incrementally: a long recording must not rebuild the rail per event.
  if (rail.dataset.runId !== String(state.runId ?? '')) {
    rail.innerHTML = '';
    rail.dataset.runId = String(state.runId ?? '');
    state.currentTick = null;
  }
  for (let index = rail.children.length; index < state.events.length; index++) {
    rail.append(makeTick(index));
  }
  for (let index = rail.children.length - 1; index >= state.events.length; index--) {
    rail.children[index].remove();
  }
  if (state.currentTick && state.currentTick !== rail.children[state.index]) {
    state.currentTick.dataset.current = 'false';
  }
  const current = rail.children[state.index];
  if (current) {
    current.dataset.current = 'true';
    state.currentTick = current;
    current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  rail.setAttribute('aria-valuemax', String(Math.max(state.events.length - 1, 0)));
  rail.setAttribute('aria-valuenow', String(Math.max(state.index, 0)));
  nodes['transport-pos'].textContent = `${state.events.length ? state.index + 1 : 0} / ${state.events.length}`;
}

function makeTick(index) {
  const event = state.events[index];
  const tick = document.createElement('button');
  tick.type = 'button';
  tick.className = 'tick';
  tick.dataset.kind = kindOf(event);
  if (event.viewportId) tick.dataset.viewport = event.viewportId;
  tick.title = `${event.seq} · ${event.type}${event.viewportId ? ` · ${event.viewportId}` : ''}`;
  tick.setAttribute('aria-label', tick.title);
  tick.addEventListener('click', (clickEvent) => {
    clickEvent.preventDefault();
    pause();
    if (event.viewportId && state.model.viewports.has(event.viewportId)) {
      state.activeViewportId = event.viewportId;
      state.autoFollow = false;
    }
    const selector = event.payload?.selector;
    if (selector && event.viewportId) {
      const entry = findBySelector(state.model, event.viewportId, selector);
      if (entry) {
        state.selectedKey = entry.key;
        if (event.payload?.property) state.selectedProperty = event.payload.property;
        state.focusKey = null;
      }
    }
    seek(index);
    if (state.mode === 'live') setMode('recorded');
  });
  return tick;
}

function kindOf(event) {
  if (event.type?.startsWith('evidence.')) return 'evidence';
  if (event.type === 'error.raised' || event.type === 'run.failed') return 'failed';
  return event.phase;
}

function renderViewportProgress() {
  const model = state.model;
  const container = nodes['viewport-progress'];
  container.innerHTML = '';
  if (!model?.viewportOrder.length) {
    nodes['progress-label'].textContent = 'idle';
    nodes['progress-fill'].style.width = '0%';
    return;
  }
  let done = 0;
  for (const viewportId of model.viewportOrder) {
    const viewport = model.viewports.get(viewportId);
    if (viewport.state === 'done' || viewport.state === 'error') done += 1;
    const total = viewport.matched || 1;
    const fraction = viewport.state === 'done' || viewport.state === 'error' ? 1 : Math.min(1, (viewport.passed + viewport.failed) / (total * 4));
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
        : `${viewport.matched} el · ${viewport.failed} fail`}</span>`;
    chip.addEventListener('click', () => {
      state.activeViewportId = viewportId;
      state.autoFollow = false;
      state.focusKey = null;
      ensureValidSelection();
      render();
    });
    container.append(chip);
  }
  nodes['progress-fill'].style.width = `${Math.round((done / model.viewportOrder.length) * 100)}%`;
  const errors = model.viewportOrder.filter(id => model.viewports.get(id).state === 'error').length;
  nodes['progress-label'].textContent = `${done} / ${model.viewportOrder.length} viewports${errors ? ` · ${errors} error` : ''}`;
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
    ${viewport ? `<span style="color:var(--muted-2)">${escapeHtml(viewport.label)} · ${viewport.width}×${viewport.height}</span>` : ''}`;
}

function describe(event) {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'run.started': return `Run started · ${payload.plan?.viewports?.length ?? 1} viewports · ${payload.plan?.components?.length ?? 0} components`;
    case 'browser.ready': return `Chromium ${payload.chromium} ready`;
    case 'viewport.started': return `Inspecting ${payload.label} at ${payload.width}×${payload.height}`;
    case 'page.started': return `Navigating to ${payload.url}`;
    case 'page.ready': return `Page ready in ${payload.waitedMs} ms`;
    case 'page.captured': return `Snapshot captured (${payload.documentSize?.width}×${payload.documentSize?.height})`;
    case 'element.matched': return `Matched ${payload.component} ${payload.selector}`;
    case 'element.excluded': return `Excluded ${payload.selector} · ${payload.reason}`;
    case 'element.measure.started': return `Measuring ${payload.property} on ${payload.selector}`;
    case 'element.measured': return `${payload.property} = ${payload.actual?.value ?? '—'} (${payload.status})`;
    case 'element.skipped': return `Skipped ${payload.property ?? payload.selector} · ${payload.reason}`;
    case 'check.evaluated': return `Evaluated ${payload.property} · ${payload.status}`;
    case 'evidence.capture.started': return `Capturing evidence for ${payload.selector}`;
    case 'evidence.captured': return `Evidence captured · ${payload.sha256?.slice(0, 12)}…`;
    case 'finding.recorded': return `Finding ${payload.id} · ${payload.component ?? ''} ${payload.property ?? ''}`;
    case 'viewport.completed': return `${payload.viewportId} completed · ${payload.checks} checks`;
    case 'cause.attributed': return `Cause ${payload.causeId ?? ''} · ${payload.attribution ?? ''} · ${payload.property ?? ''}`;
    case 'cause.counterfactual': return `Counterfactual ${payload.confirmed ? 'confirmed' : 'not confirmed'} · ${payload.property ?? ''}`;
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
    nodes['details-artifacts'].innerHTML = '<p class="empty">No manifest yet.</p>';
    return;
  }
  const bad = new Set((state.problems ?? []).map(problem => problem.split(': ').at(-1)));
  nodes['details-artifacts'].innerHTML = artifacts.slice(0, 40).map(artifact => `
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
  ensureValidSelection();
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
  // Pace adapts to the length of the recording: a 20-event run gets slow, deliberate steps;
  // a 1500-event run still completes in a reasonable time without skipping any event.
  const target = state.events.length > 200 ? 45_000 : 18_000;
  const evenPace = target / Math.max(state.events.length, 1);
  const gap = next ? Math.max(24, Math.min(900, new Date(next.at) - new Date(current.at))) : 400;
  state.timer = setTimeout(tickPlayback, Math.max(24, Math.min(gap, evenPace * 4)) / state.speed);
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
  Object.assign(state, {
    runId, events: [], lastSeq: 0, index: 0, selectedKey: null, selectedProperty: null,
    componentFilter: null, focusKey: null, streamEnded: true, autoFollow: true,
  });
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
  const finding = state.model.findings.at(-1);
  state.selectedKey = finding?.elementKey ?? state.model.order.at(-1) ?? null;
  state.selectedProperty = finding?.property ?? null;
  state.focusKey = null;
  render();
}

boot().catch((error) => {
  console.error(error);
  const note = $('stage-note');
  if (note) { note.hidden = false; note.textContent = `Studio failed to start: ${error.message}`; }
});
