/**
 * Living Inspection Studio — client.
 *
 * The interface is a PROJECTION of the engine's event log. It never computes a
 * measurement, never advances progress on a timer, and never presents playback as live
 * execution. Everything rendered here can be traced to an event the engine emitted.
 */

const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const STAGE_STEPS = [
  ['load', 'Load'],
  ['match', 'Match'],
  ['measure', 'Measure'],
  ['evaluate', 'Evaluate'],
  ['evidence', 'Evidence'],
  ['complete', 'Complete'],
];

const state = {
  mode: 'idle',              // idle | live | recorded | replay
  fixtures: [],
  runs: [],
  selectedFixture: null,
  runId: null,
  events: [],
  lastSeq: 0,
  index: -1,
  model: null,
  manifest: null,
  problems: [],
  stream: null,
  playing: false,
  timer: null,
  speed: 1,
  focused: null,
  runState: 'idle',          // idle | running | completed | failed | interrupted
  streamEnded: false,
};

const view = { pageWidth: 1280, pageHeight: 800, pageSrc: null, snapshotChecked: false };
const camera = { x: 0, y: 0, z: 1, fit: 1, tx: 0, ty: 0, tz: 1, raf: null };
const nodes = {};

// ------------------------------------------------------------------ bootstrap

async function boot() {
  cacheNodes();
  buildStages();
  await Promise.all([loadFixtures(), loadRuns()]);
  wireInteractions();
  layoutStage();
  window.addEventListener('resize', () => { layoutStage(); applyCamera(true); });
  reducedMotion.addEventListener('change', () => applyCamera(true));
  render();
}

function cacheNodes() {
  for (const id of ['mode-badge', 'btn-replay', 'btn-details', 'fixture-list', 'btn-run', 'fixture-hint',
    'run-list', 'stage', 'stage-id', 'stage-sub', 'page-layer', 'page-image', 'overlay-layer',
    'stage-empty', 'stage-note', 'caption', 'inspector', 'stages', 'progress', 'progress-fill',
    'progress-label', 'rail', 'btn-prev', 'btn-play', 'btn-next', 'speed', 'transport-pos',
    'details-panel', 'details-event', 'details-artifacts', 'btn-details-close']) {
    nodes[id] = $(id);
  }
  nodes.overlayLayer = nodes['overlay-layer'];
  // Annotations live in stage coordinates so their text never scales with the page.
  nodes.annotMeasure = document.createElement('div');
  nodes.annotMeasure.className = 'measure';
  nodes.annotMeasure.innerHTML = `
    <div class="measure__line measure__line--vertical" data-part="line"></div>
    <div class="measure__line measure__line--tick" data-part="tickTop"></div>
    <div class="measure__line measure__line--tick" data-part="tickBottom"></div>
    <div class="measure__label" data-part="label"></div>`;
  nodes.annotExpected = document.createElement('div');
  nodes.annotExpected.className = 'expected-line';
  nodes.annotExpected.innerHTML = '<span class="expected-line__label"></span>';
  nodes.annotDelta = document.createElement('div');
  nodes.annotDelta.className = 'delta-chip';
  nodes.overlayLayer.append(nodes.annotMeasure, nodes.annotExpected, nodes.annotDelta);
  nodes.parts = {
    line: nodes.annotMeasure.querySelector('[data-part="line"]'),
    tickTop: nodes.annotMeasure.querySelector('[data-part="tickTop"]'),
    tickBottom: nodes.annotMeasure.querySelector('[data-part="tickBottom"]'),
    label: nodes.annotMeasure.querySelector('[data-part="label"]'),
    expectedLabel: nodes.annotExpected.querySelector('.expected-line__label'),
  };
  nodes.boxes = new Map();
}

// ------------------------------------------------------------------ data

async function loadFixtures() {
  try {
    const response = await fetch('/api/fixtures');
    const data = await response.json();
    state.fixtures = data.fixtures ?? [];
    state.selectedFixture = state.fixtures[0]?.id ?? null;
    nodes['fixture-hint'].textContent = 'Runs a real headless Chromium audit against the local fixture server.';
  } catch {
    nodes['fixture-hint'].textContent = 'Could not reach the Studio server.';
  }
}

async function loadRuns() {
  try {
    const response = await fetch('/api/runs');
    const data = await response.json();
    state.runs = data.runs ?? [];
  } catch {
    state.runs = [];
  }
}

// ------------------------------------------------------------------ interactions

function wireInteractions() {
  nodes['btn-run'].addEventListener('click', startRun);
  nodes['btn-play'].addEventListener('click', () => (state.playing ? pause() : play()));
  nodes['btn-prev'].addEventListener('click', () => { pause(); seek(state.index - 1); });
  nodes['btn-next'].addEventListener('click', () => { pause(); seek(state.index + 1); });
  nodes['btn-replay'].addEventListener('click', () => { if (state.runId) replayFromStart(); });
  nodes.speed.addEventListener('change', () => { state.speed = Number(nodes.speed.value); });
  nodes['btn-details'].addEventListener('click', () => toggleDetails());
  nodes['btn-details-close'].addEventListener('click', () => toggleDetails(false));

  nodes.rail.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') { event.preventDefault(); pause(); seek(state.index + 1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); pause(); seek(state.index - 1); }
    if (event.key === 'Home') { event.preventDefault(); pause(); seek(0); }
    if (event.key === 'End') { event.preventDefault(); pause(); seek(state.events.length - 1); }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.key === ' ') { event.preventDefault(); state.playing ? pause() : play(); }
  });
}

function buildStages() {
  nodes.stages.innerHTML = '';
  for (const [id, label] of STAGE_STEPS) {
    const element = document.createElement('div');
    element.className = 'stage-seg';
    element.dataset.id = id;
    element.dataset.state = 'pending';
    element.innerHTML = `<span class="stage-seg__name">${label}</span><span class="stage-seg__bar"><i></i></span>`;
    nodes.stages.append(element);
  }
}

// ------------------------------------------------------------------ runs

async function startRun() {
  if (!state.selectedFixture) return;
  pause();
  resetForNewRun();
  nodes['btn-run'].disabled = true;
  setMode('live');
  setRunState('running');
  try {
    const response = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fixture: state.selectedFixture }),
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
  state.focused = null;
  state.streamEnded = false;
  state.focusKey = null;
  view.snapshotChecked = false;
  view.pageSrc = null;
  nodes['page-image'].hidden = true;
  nodes['page-image'].removeAttribute('src');
  nodes['stage-empty'].hidden = true;
  nodes['stage-note'].hidden = true;
  clearBoxes();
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
      if (!state.streamEnded && state.runState === 'running') {
        // The connection is gone but the run may still be running: resync from disk.
        void resync();
      }
    }
  };
}

function closeStream() {
  if (state.stream) {
    state.stream.close();
    state.stream = null;
  }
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
  try {
    const manifest = await fetch(`/api/runs/${runId}/manifest`).then(r => r.ok ? r.json() : null);
    state.manifest = manifest;
  } catch { state.manifest = null; }
  try {
    const status = await fetch(`/api/runs/${runId}/status`).then(r => r.ok ? r.json() : null);
    if (status) {
      state.problems = status.problems ?? [];
      if (status.state !== 'running') setRunState(status.state);
    }
  } catch { /* keep previous */ }
  renderDetails();
  render();
}

// ------------------------------------------------------------------ events

function ingest(event) {
  if (!event || typeof event.seq !== 'number') return;
  if (event.seq <= state.lastSeq) return;            // duplicate or replayed
  if (event.seq > state.lastSeq + 1) {               // gap: recover the missing range
    void recover(event);
    return;
  }
  state.events.push(event);
  state.lastSeq = event.seq;
  if (state.runState === 'running') state.index = state.events.length - 1;
  if (isLive()) {
    state.index = state.events.length - 1;
    render();
  } else if (state.playing) {
    render();
  }
}

async function recover(incoming) {
  const response = await fetch(`/api/runs/${state.runId}/events?after=${state.lastSeq}`);
  const data = await response.json();
  for (const event of data.events ?? []) {
    if (event.seq <= state.lastSeq) continue;
    state.events.push(event);
    state.lastSeq = event.seq;
  }
  if (incoming.seq === state.lastSeq + 1) ingest(incoming);
  render();
}

const isLive = () => state.mode === 'live';

// ------------------------------------------------------------------ derived model

function derive(events, upto) {
  const model = {
    runId: null, plan: null, toolchain: null, summary: null,
    page: null, pageReadyMs: null, pageUrl: null,
    elements: new Map(), order: [],
    matched: 0, total: 0, measured: 0, skipped: 0, evaluated: 0, evidence: 0,
    passed: 0, failed: 0,
    error: null, terminal: null,
    lastEvent: null,
    currentOperation: null,
  };
  const open = new Map();

  for (let index = 0; index <= upto && index < events.length; index++) {
    const event = events[index];
    model.lastEvent = event;
    const payload = event.payload ?? {};

    if (event.phase === 'started') open.set(event.operationId, event);
    else if (event.phase === 'completed' && open.has(event.operationId)) open.delete(event.operationId);
    model.currentOperation = open.size ? [...open.values()].at(-1) : null;

    switch (event.type) {
      case 'run.started':
        model.runId = payload.runId;
        model.plan = payload.plan;
        model.toolchain = payload.toolchain;
        break;
      case 'browser.ready':
        model.toolchain = { ...(model.toolchain ?? {}), chromium: payload.chromium };
        break;
      case 'page.started':
        model.pageUrl = payload.url;
        break;
      case 'page.ready':
        model.pageReadyMs = payload.waitedMs;
        model.pageUrl = payload.url ?? model.pageUrl;
        break;
      case 'page.captured':
        model.page = {
          path: payload.path, sha256: payload.sha256,
          documentSize: payload.documentSize, bytes: payload.bytes,
        };
        break;
      case 'element.matched': {
        const element = ensureElement(model, event.operationId);
        element.selector = payload.selector;
        element.index = payload.index;
        element.total = payload.total;
        model.matched = Math.max(model.matched, (payload.index ?? 0) + 1);
        model.total = payload.total ?? model.total;
        break;
      }
      case 'element.measure.started': {
        const element = ensureElement(model, event.operationId);
        element.measuring = true;
        break;
      }
      case 'element.measured': {
        const element = ensureElement(model, event.operationId);
        element.measuring = false;
        element.measured = true;
        element.actual = payload.actual;
        element.delta = payload.delta;
        element.status = payload.status;
        element.elementRect = payload.elementRect;
        element.documentRect = payload.documentRect;
        element.documentSize = payload.documentSize;
        element.viewport = payload.viewport;
        model.measured += 1;
        break;
      }
      case 'element.skipped': {
        const element = ensureElement(model, event.operationId);
        element.measuring = false;
        element.measured = true;
        element.status = 'skipped';
        element.reason = payload.reason;
        element.elementRect = payload.elementRect;
        element.documentRect = payload.documentRect;
        model.skipped += 1;
        model.measured += 1;
        break;
      }
      case 'check.evaluated': {
        const element = ensureElement(model, event.operationId);
        element.status = payload.status;
        element.expected = payload.expected?.value;
        element.tolerance = payload.expected?.tolerance;
        element.unit = payload.expected?.unit ?? 'px';
        element.delta = payload.delta ?? element.delta;
        element.evaluated = true;
        model.evaluated += 1;
        if (payload.status === 'pass') model.passed += 1;
        if (payload.status === 'fail') model.failed += 1;
        break;
      }
      case 'evidence.capture.started': {
        const element = findByFinding(model, payload.findingId) ?? ensureElement(model, event.operationId.replace('op:evidence:', 'op:element:'));
        if (element) element.capturing = true;
        break;
      }
      case 'evidence.captured': {
        const element = findByFinding(model, payload.findingId)
          ?? ensureElement(model, event.operationId.replace('op:evidence:', 'op:element:'));
        element.capturing = false;
        element.findingId = payload.findingId;
        element.evidence = {
          path: payload.path, sha256: payload.sha256,
          highlightRect: payload.highlightRect, elementRect: payload.elementRect,
        };
        model.evidence += 1;
        break;
      }
      case 'finding.recorded': {
        const element = ensureElement(model, event.operationId);
        element.findingId = payload.id;
        break;
      }
      case 'page.completed':
        break;
      case 'run.completed':
        model.summary = payload.summary;
        model.terminal = { type: 'completed', payload, event };
        break;
      case 'error.raised':
        model.error = { code: payload.code, message: payload.message, event };
        break;
      case 'run.failed':
        model.error = { code: payload.code, message: payload.message, event };
        model.terminal = { type: 'failed', payload, event };
        break;
      default:
        break;
    }
  }
  return model;
}

function ensureElement(model, operationId) {
  if (!model.elements.has(operationId)) {
    model.elements.set(operationId, { opId: operationId });
    model.order.push(operationId);
  }
  return model.elements.get(operationId);
}

function findByFinding(model, findingId) {
  if (!findingId) return null;
  for (const element of model.elements.values()) {
    if (element.findingId === findingId) return element;
  }
  return null;
}

// ------------------------------------------------------------------ stages & progress

function stageStates(model, runState) {
  const states = { load: 'pending', match: 'pending', measure: 'pending', evaluate: 'pending', evidence: 'pending', complete: 'pending' };
  const last = model.lastEvent;
  if (model.pageUrl) states.load = 'active';
  if (model.pageReadyMs !== null) states.load = 'done';
  if (model.matched > 0) states.match = model.total > 0 && model.matched >= model.total ? 'done' : 'active';
  if (model.measured > 0) states.measure = model.total > 0 && model.measured >= model.total ? 'done' : 'active';
  if (model.evaluated > 0) states.evaluate = model.matched > 0 && model.evaluated >= model.matched ? 'done' : 'active';
  if (model.failed > 0) {
    if (model.evidence >= model.failed) states.evidence = 'done';
    else if (model.evidence > 0 || last?.type === 'evidence.capture.started') states.evidence = 'active';
    else states.evidence = 'active';
  } else if (model.evaluated > 0 && model.evaluated >= model.matched) {
    states.evidence = 'skipped';   // nothing to capture: honest "not applicable"
  }
  if (model.terminal) states.complete = model.terminal.type === 'completed' ? 'done' : 'failed';
  else if (model.error) states.complete = 'failed';
  else if (runState === 'running' && model.measured > 0) states.complete = 'active';
  return states;
}

function progressFor(model) {
  if (!model.pageUrl) return { state: 'idle', label: 'idle', ratio: 0 };
  if (model.pageReadyMs === null) return { state: 'indeterminate', label: 'loading page', ratio: 0 };
  if (model.total === 0) return { state: 'indeterminate', label: 'matching elements', ratio: 0 };
  const denominator = 2 + model.total * 3;
  const numerator = 1 + (model.terminal ? 1 : 0) + model.matched + model.measured + model.evaluated;
  return {
    state: 'determinate',
    label: `${Math.min(numerator, denominator)} / ${denominator} steps`,
    ratio: clamp(numerator / denominator, 0, 1),
  };
}

// ------------------------------------------------------------------ rendering

function render() {
  if (!state.events.length) {
    state.model = derive([], -1);
    renderAll();
    return;
  }
  state.index = clamp(state.index, 0, state.events.length - 1);
  state.model = derive(state.events, state.index);
  if (!state.focused) {
    const focus = pickFocus(state.model);
    if (focus) state.focused = focus.opId;
  }
  renderAll();
  followFocus();
}

/**
 * Camera follows the element the engine just finished measuring. This is spatial
 * continuity for a real observation — never a decorative scan.
 */
function followFocus() {
  const element = state.focused ? state.model.elements.get(state.focused) : null;
  if (!element?.documentRect || !element.measured) return;
  if (element.documentRect.width <= 0 || element.documentRect.height <= 0) return;
  const key = `${state.focused}:${element.status ?? 'pending'}`;
  if (key === state.focusKey) return;
  state.focusKey = key;
  focusRect(element.documentRect);
}

function pickFocus(model) {
  const order = model.order.map(id => model.elements.get(id));
  const measured = order.filter(element => element.measured);
  return measured.at(-1) ?? order.at(-1) ?? null;
}

function renderAll() {
  renderMode();
  renderFixtures();
  renderRuns();
  renderStage();
  renderInspector();
  renderTimeline();
  renderStagesAndProgress();
  renderDetails();
  renderCaption();
}

function setMode(mode) {
  state.mode = mode;
  const labels = { idle: 'IDLE', live: 'LIVE', recorded: 'RECORDED', replay: 'REPLAY', failed: 'FAILED' };
  nodes['mode-badge'].dataset.mode = mode;
  nodes['mode-badge'].textContent = labels[mode] ?? mode.toUpperCase();
  renderMode();
}

function setRunState(runState) {
  state.runState = runState;
  if (runState === 'failed') setMode('failed');
  else if (runState === 'completed') {
    if (state.mode === 'live') setMode('recorded');
  } else if (runState === 'interrupted') {
    setMode('recorded');
    showNote('This run was interrupted before it completed. The recording ends where the engine stopped.', 'error');
  }
  renderStagesAndProgress();
  render();
}

function renderMode() {
  nodes['btn-replay'].disabled = !state.events.length;
  nodes['btn-play'].disabled = state.events.length < 2;
  nodes['btn-prev'].disabled = state.index <= 0;
  nodes['btn-next'].disabled = state.index >= state.events.length - 1;
  nodes['btn-play'].textContent = state.playing ? '❚❚' : '▶';
  nodes['btn-play'].classList.toggle('is-playing', state.playing);
  nodes['btn-play'].title = state.playing ? 'Pause playback' : 'Play recorded run';
  nodes['btn-play'].setAttribute('aria-label', nodes['btn-play'].title);
  document.body.dataset.mode = state.mode;
}

function renderFixtures() {
  nodes['fixture-list'].innerHTML = '';
  for (const fixture of state.fixtures) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fixture';
    button.setAttribute('aria-pressed', String(fixture.id === state.selectedFixture));
    button.dataset.fixture = fixture.id;
    button.innerHTML = `<span class="fixture__label">${fixture.label}</span>
      <span class="fixture__badge">${fixture.badge}</span>
      <span class="fixture__note">${fixture.note}</span>`;
    button.addEventListener('click', () => {
      state.selectedFixture = fixture.id;
      renderFixtures();
    });
    item.append(button);
    nodes['fixture-list'].append(item);
  }
  nodes['btn-run'].disabled = state.runState === 'running' || !state.selectedFixture;
}

function renderRuns() {
  if (!state.runs.length) {
    nodes['run-list'].innerHTML = '<li class="empty">No runs recorded yet</li>';
    return;
  }
  nodes['run-list'].innerHTML = '';
  for (const run of state.runs.slice(0, 12)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'run-item';
    button.setAttribute('aria-current', String(run.runId === state.runId));
    const summary = run.summary
      ? `${run.summary.failed} failed · ${run.summary.passed} passed${run.summary.skipped ? ` · ${run.summary.skipped} skipped` : ''}`
      : 'no report';
    button.innerHTML = `<span class="run-item__top">
        <span class="run-item__id">${run.runId.slice(0, 8)}</span>
        <span class="run-item__state" data-s="${run.status}">${run.status}</span>
      </span>
      <span class="run-item__meta">${run.fixture ?? 'run'} · ${summary}</span>`;
    button.addEventListener('click', () => openRecordedRun(run.runId));
    item.append(button);
    nodes['run-list'].append(item);
  }
}

function renderStage() {
  const model = state.model;
  const page = model?.page;
  nodes['stage-id'].textContent = 'DESKTOP · 1280 × 800';

  if (page) {
    if (view.pageSrc !== page.path) {
      view.pageSrc = page.path;
      const image = nodes['page-image'];
      image.onload = () => {
        view.pageWidth = image.naturalWidth;
        view.pageHeight = image.naturalHeight;
        nodes['page-layer'].style.height = `${image.naturalHeight}px`;
        layoutStage();
        applyCamera(true);
        overview();
        checkSnapshotConsistency();
      };
      image.src = `/api/runs/${state.runId}/files/${page.path}`;
      image.hidden = false;
      nodes['stage-empty'].hidden = true;
    }
  } else if (!state.events.length) {
    nodes['stage-empty'].hidden = false;
    nodes['page-image'].hidden = true;
    nodes['stage-empty'].querySelector('.stage-empty__title').textContent = 'Nothing inspected yet';
    nodes['stage-empty'].querySelector('.stage-empty__body').textContent =
      'Choose a fixture and run an audit. The Studio drives a real Chromium session and shows you the page it actually rendered.';
  } else {
    // Events are arriving but the first frame has not been recorded yet: say so plainly.
    nodes['stage-empty'].hidden = false;
    nodes['page-image'].hidden = true;
    nodes['stage-empty'].querySelector('.stage-empty__title').textContent =
      state.model?.error ? 'The engine could not load the page' : 'Starting the engine…';
    nodes['stage-empty'].querySelector('.stage-empty__body').textContent =
      state.model?.error?.message ?? 'Launching Chromium and navigating to the fixture. The first frame appears as soon as it is captured.';
  }

  nodes['stage-sub'].textContent = describeSubtitle(model);
  renderOverlays();
}

function describeSubtitle(model) {
  if (!model) return 'No audit has run';
  if (model.error) return `Run failed · ${model.error.code ?? 'error'}`;
  if (model.terminal) return `Completed · ${model.summary?.checked ?? 0} checked`;
  if (model.total) return `${model.matched} of ${model.total} matched · ${model.evaluated} evaluated`;
  if (model.pageUrl) return 'Page loaded';
  return 'Starting engine';
}

function renderOverlays() {
  const model = state.model;
  const layer = nodes.overlayLayer;
  const seen = new Set();
  if (model) {
    for (const operationId of model.order) {
      const element = model.elements.get(operationId);
      if (!element.documentRect || !element.measured) continue;
      if (element.documentRect.width <= 0 || element.documentRect.height <= 0) continue;
      seen.add(operationId);
      let node = nodes.boxes.get(operationId);
      if (!node) {
        node = document.createElement('div');
        node.className = 'box';
        node.innerHTML = '<span class="box__chip"></span>';
        layer.append(node);
        nodes.boxes.set(operationId, node);
        node.addEventListener('click', () => { state.focused = operationId; render(); });
      }
      node.dataset.status = element.status ?? 'pending';
      node.classList.toggle('is-focus', state.focused === operationId);
      node.querySelector('.box__chip').textContent = element.selector ?? '';
      node.style.pointerEvents = 'auto';
      node.style.cursor = 'pointer';
      positionBox(node, element.documentRect);
    }
  }
  for (const [operationId, node] of nodes.boxes) {
    if (!seen.has(operationId)) {
      node.remove();
      nodes.boxes.delete(operationId);
    }
  }
  positionAnnotations();
}

function clearBoxes() {
  for (const node of nodes.boxes.values()) node.remove();
  nodes.boxes.clear();
  if (nodes.parts) {
    nodes.annotMeasure.classList.remove('is-on');
    nodes.annotExpected.classList.remove('is-on');
    nodes.annotDelta.classList.remove('is-on');
  }
}

function project(docRect) {
  const scale = camera.fit * camera.z;
  return {
    left: docRect.x * scale + camera.x,
    top: docRect.y * scale + camera.y,
    width: docRect.width * scale,
    height: docRect.height * scale,
    scale,
  };
}

function positionBox(node, docRect) {
  const rect = project(docRect);
  node.style.left = `${rect.left}px`;
  node.style.top = `${rect.top}px`;
  node.style.width = `${rect.width}px`;
  node.style.height = `${rect.height}px`;
}

function positionAnnotations() {
  const model = state.model;
  const element = model && state.focused ? model.elements.get(state.focused) : null;
  const parts = nodes.parts;
  if (!element || !element.documentRect || element.documentRect.width <= 0 || element.documentRect.height <= 0) {
    parts && nodes.annotMeasure.classList.remove('is-on');
    parts && nodes.annotExpected.classList.remove('is-on');
    parts && nodes.annotDelta.classList.remove('is-on');
    return;
  }
  const rect = project(element.documentRect);
  const status = element.status ?? 'pending';
  const color = status === 'fail' ? '#f87171' : status === 'pass' ? '#34d399' : status === 'skipped' ? '#fbbf24' : '#7fb0ff';

  parts.line.style.background = color;
  parts.tickTop.style.background = color;
  parts.tickBottom.style.background = color;
  parts.label.style.borderColor = color;
  parts.label.style.color = '#0b1119';
  parts.label.style.background = color;

  const x = rect.left + rect.width;
  const top = rect.top;
  const bottom = rect.top + rect.height;

  parts.line.style.left = `${x + 26}px`;
  parts.line.style.top = `${top}px`;
  parts.line.style.height = `${Math.max(rect.height, 1)}px`;
  parts.tickTop.style.left = `${x + 20}px`;
  parts.tickTop.style.top = `${top}px`;
  parts.tickBottom.style.left = `${x + 20}px`;
  parts.tickBottom.style.top = `${bottom}px`;

  const measured = element.actual?.value;
  parts.label.textContent = element.status === 'skipped'
    ? `skipped · ${element.reason}`
    : `${measured === undefined ? '—' : measured.toFixed(2)} px`;
  parts.label.style.top = `${(top + bottom) / 2}px`;
  parts.label.style.left = `${x + 26}px`;
  nodes.annotMeasure.classList.add('is-on');

  if (element.expected !== undefined && element.status !== 'skipped') {
    const expectedY = rect.top + element.expected * rect.scale;
    nodes.annotExpected.style.left = `${rect.left - 14}px`;
    nodes.annotExpected.style.width = `${rect.width + 40}px`;
    nodes.annotExpected.style.top = `${expectedY}px`;
    parts.expectedLabel.textContent = `expected ${element.expected.toFixed(2)} px`;
    nodes.annotExpected.classList.add('is-on');
    nodes.annotExpected.style.borderColor = 'rgba(52, 211, 153, 0.85)';
  } else {
    nodes.annotExpected.classList.remove('is-on');
  }

  if (element.delta !== undefined && element.delta !== null) {
    const sign = element.delta > 0 ? '+' : '';
    nodes.annotDelta.textContent = `${sign}${element.delta.toFixed(2)} px · ${status.toUpperCase()}`;
    nodes.annotDelta.dataset.status = status;
    nodes.annotDelta.style.left = `${rect.left}px`;
    nodes.annotDelta.style.top = `${bottom + 10}px`;
    nodes.annotDelta.classList.add('is-on');
  } else {
    nodes.annotDelta.classList.remove('is-on');
  }
}

// ------------------------------------------------------------------ camera

function layoutStage() {
  const stage = nodes.stage;
  camera.fit = stage.clientWidth / 1280;
  applyCamera(true);
}

function focusRect(docRect) {
  if (!docRect) return;
  const stage = nodes.stage;
  const stageW = stage.clientWidth;
  const stageH = stage.clientHeight;
  const z = docRect.height * camera.fit < 220 ? 1.6 : 1.25;
  const scale = camera.fit * z;
  const centerX = (docRect.x + docRect.width / 2) * scale;
  const centerY = (docRect.y + docRect.height / 2) * scale;
  let x = stageW / 2 - centerX;
  let y = stageH / 2 - centerY;

  const pageW = view.pageWidth * scale;
  const pageH = view.pageHeight * scale;
  const margin = 28;
  x = pageW + margin * 2 <= stageW ? (stageW - pageW) / 2 : clamp(x, stageW - pageW - margin, margin);
  y = pageH + margin * 2 <= stageH ? (stageH - pageH) / 2 : clamp(y, stageH - pageH - margin, margin);

  animateCamera({ x, y, z });
}

function overview() {
  const stage = nodes.stage;
  const scale = camera.fit;
  const pageW = view.pageWidth * scale;
  const pageH = view.pageHeight * scale;
  const x = pageW + 56 <= stage.clientWidth ? (stage.clientWidth - pageW) / 2 : clamp(0, stage.clientWidth - pageW - 28, 28);
  const y = pageH + 56 <= stage.clientHeight ? (stage.clientHeight - pageH) / 2 : 28;
  animateCamera({ x, y, z: 1 });
}

function animateCamera(target) {
  camera.tx = target.x;
  camera.ty = target.y;
  camera.tz = target.z;
  if (reducedMotion.matches) {
    camera.x = camera.tx;
    camera.y = camera.ty;
    camera.z = camera.tz;
    applyCamera(true);
    return;
  }
  if (camera.raf) cancelAnimationFrame(camera.raf);
  const start = { x: camera.x, y: camera.y, z: camera.z };
  const duration = 620;
  const began = performance.now();
  const step = (now) => {
    const t = clamp((now - began) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    camera.x = start.x + (camera.tx - start.x) * eased;
    camera.y = start.y + (camera.ty - start.y) * eased;
    camera.z = start.z + (camera.tz - start.z) * eased;
    applyCamera();
    camera.raf = t < 1 ? requestAnimationFrame(step) : null;
  };
  camera.raf = requestAnimationFrame(step);
}

function applyCamera(instant = false) {
  const layer = nodes['page-layer'];
  layer.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.fit * camera.z})`;
  if (instant) layer.style.transition = 'none';
  const model = state.model;
  if (!model) return;
  for (const operationId of model.order) {
    const element = model.elements.get(operationId);
    const node = nodes.boxes.get(operationId);
    if (node && element.documentRect) positionBox(node, element.documentRect);
  }
  positionAnnotations();
}

function checkSnapshotConsistency() {
  if (view.snapshotChecked) return;
  const page = state.model?.page;
  if (!page?.documentSize) return;
  view.snapshotChecked = true;
  const dw = Math.abs(page.documentSize.width - view.pageWidth);
  const dh = Math.abs(page.documentSize.height - view.pageHeight);
  if (dw > 1 || dh > 1) {
    showNote(`Snapshot and reported geometry disagree (${view.pageWidth}×${view.pageHeight} vs ${page.documentSize.width}×${page.documentSize.height}). Overlays may be offset.`, 'error');
  }
}

// ------------------------------------------------------------------ inspector

function renderInspector() {
  const model = state.model;
  const element = model && state.focused ? model.elements.get(state.focused) : null;
  const container = nodes.inspector;
  if (!element || !element.measured) {
    container.innerHTML = `<p class="empty">${state.events.length ? 'Waiting for the engine to measure an element…' : 'No element selected.'}</p>`;
    return;
  }
  const status = element.status ?? 'pending';
  const unit = element.unit ?? 'px';
  const actual = element.actual?.value;
  const delta = element.delta;
  const sign = delta !== undefined && delta !== null && delta > 0 ? '+' : '';

  const evidence = element.evidence
    ? `<div class="evidence">
         <img src="/api/runs/${state.runId}/files/${element.evidence.path}" alt="Evidence capture for ${escapeHtml(element.selector ?? '')}">
         <div class="evidence__row">
           <span>sha256 ${element.evidence.sha256.slice(0, 12)}…</span>
           <a href="/api/runs/${state.runId}/files/${element.evidence.path}" target="_blank" rel="noreferrer">open PNG</a>
         </div>
       </div>`
    : `<div class="evidence"><p class="empty">${element.capturing ? 'Capturing evidence…'
      : status === 'pass' ? 'No evidence taken — this element passed.'
        : status === 'skipped' ? 'No evidence taken — nothing was measured.'
          : 'No evidence for this element yet.'}</p></div>`;

  const why = status === 'fail'
    ? `<div class="why">Measured <strong>${fmt(actual)} ${unit}</strong> against a confirmed rule of
        <strong>${fmt(element.expected)} ${unit}</strong> (tolerance ${fmt(element.tolerance)}).</div>`
    : status === 'pass'
      ? `<div class="why">Measured <strong>${fmt(actual)} ${unit}</strong>, within tolerance of the confirmed rule.</div>`
      : `<div class="why">Not measured: <strong>${escapeHtml(element.reason ?? 'skipped')}</strong>. The engine records this rather than guessing.</div>`;

  container.innerHTML = `
    <div class="insp-head">
      <div>
        <div class="insp-title">Input · height</div>
        <div class="insp-sub">${escapeHtml(element.selector ?? '')}</div>
      </div>
      <span class="pill" data-status="${status}">${status === 'pending' ? 'MEASURING' : status.toUpperCase()}</span>
    </div>
    <div class="values">
      <div class="value value--expected">
        <div class="value__label">Expected</div>
        <div class="value__num">${fmt(element.expected)}<small>${unit}</small></div>
      </div>
      <div class="value value--measured">
        <div class="value__label">Measured</div>
        <div class="value__num" data-status="${status}">${status === 'skipped' ? '—' : fmt(actual)}<small>${unit}</small></div>
      </div>
    </div>
    ${status === 'pending' ? '' : `<div class="delta"><span class="pill" data-status="${status}">${status === 'skipped' ? 'SKIPPED' : `${sign}${fmt(delta)} ${unit}`}</span></div>`}
    ${why}
    ${evidence}
    <dl class="meta">
      <dt>Element</dt><dd>${element.documentRect ? `${round(element.documentRect.width)} × ${round(element.documentRect.height)} at ${round(element.documentRect.x)}, ${round(element.documentRect.y)}` : '—'}</dd>
      <dt>Viewport</dt><dd>${element.viewport ? `${element.viewport.width} × ${element.viewport.height} @${element.viewport.deviceScaleFactor}×` : '1280 × 800 @1×'}</dd>
      <dt>Finding</dt><dd>${element.findingId ?? '—'}</dd>
      <dt>Rule</dt><dd>input.regular.height · user-confirmed</dd>
    </dl>`;
}

const fmt = (value) => (value === undefined || value === null ? '—' : Number(value).toFixed(2));
const round = (value) => Math.round(value);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

// ------------------------------------------------------------------ timeline

function renderTimeline() {
  const rail = nodes.rail;
  rail.innerHTML = '';
  for (const [index, event] of state.events.entries()) {
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'tick';
    tick.dataset.kind = kindOf(event);
    tick.dataset.applied = String(index <= state.index);
    tick.dataset.current = String(index === state.index);
    tick.title = `${event.seq} · ${event.type}`;
    tick.setAttribute('aria-label', `Event ${event.seq}: ${event.type}`);
    tick.addEventListener('click', (clickEvent) => {
      clickEvent.preventDefault();
      pause();
      // Seeking to an event focuses what that event is about: the interface stays connected
      // to the observation instead of just moving a playhead.
      const operationId = event.operationId?.replace('op:evidence:', 'op:element:');
      if (operationId && state.model?.elements.has(operationId)) {
        state.focused = operationId;
        state.focusKey = null;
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
  renderMode();
}

function kindOf(event) {
  if (event.type === 'evidence.captured' || event.type === 'evidence.capture.started') return 'evidence';
  if (event.type === 'error.raised' || event.type === 'run.failed') return 'error';
  return event.phase;
}

function renderStagesAndProgress() {
  const model = state.model ?? derive([], -1);
  const states = stageStates(model, state.runState);
  for (const segment of nodes.stages.children) {
    segment.dataset.state = states[segment.dataset.id] ?? 'pending';
  }
  const progress = progressFor(model);
  nodes.progress.dataset.state = progress.state;
  nodes['progress-fill'].style.width = `${progress.ratio * 100}%`;
  nodes['progress-label'].textContent = progress.label;
}

function renderCaption() {
  const model = state.model;
  const caption = nodes.caption;
  if (!model || !model.lastEvent) {
    caption.innerHTML = '<span>Run an audit to start.</span>';
    return;
  }
  const event = model.lastEvent;
  caption.innerHTML = `<span><b>${event.seq}</b> ${escapeHtml(describe(event))}</span>
    <span style="color:var(--muted-2)">${new Date(event.at).toLocaleTimeString()}</span>`;
}

function describe(event) {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'run.started': return `Run started · plan: ${payload.plan?.pages?.length ?? 1} page × ${payload.plan?.viewports?.length ?? 1} viewport`;
    case 'browser.ready': return `Chromium ${payload.chromium} ready`;
    case 'page.started': return `Navigating to ${payload.url}`;
    case 'page.ready': return `Page ready in ${payload.waitedMs} ms`;
    case 'page.captured': return `Page snapshot captured (${payload.documentSize?.width}×${payload.documentSize?.height})`;
    case 'element.matched': return `Matched ${payload.selector} (${payload.index + 1}/${payload.total})`;
    case 'element.measure.started': return `Measuring ${payload.selector}`;
    case 'element.measured': return `Measured ${payload.selector} · ${payload.actual?.value} ${payload.actual?.unit}`;
    case 'element.skipped': return `Skipped ${payload.selector} · ${payload.reason}`;
    case 'check.evaluated': return `Evaluated ${payload.selector} · ${payload.status}`;
    case 'evidence.capture.started': return `Capturing evidence for ${payload.selector}`;
    case 'evidence.captured': return `Evidence captured · ${payload.sha256?.slice(0, 12)}…`;
    case 'finding.recorded': return `Finding ${payload.id} recorded`;
    case 'page.completed': return `Page completed · ${payload.checks} checks`;
    case 'run.completed': return `Run completed · ${payload.summary?.failed} failed, ${payload.summary?.passed} passed`;
    case 'error.raised': return `Error ${payload.code}: ${payload.message}`;
    case 'run.failed': return `Run failed · ${payload.code}`;
    default: return event.type;
  }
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
      <span class="artifact__role">${artifact.role}</span>
      <span class="artifact__path" title="${escapeHtml(artifact.path)}">${escapeHtml(artifact.path)}</span>
      <span class="artifact__size">${artifact.bytes} B</span>
    </div>`).join('');
  if ((state.problems ?? []).length) {
    nodes['details-artifacts'].insertAdjacentHTML('beforeend',
      `<ul class="problems">${state.problems.map(problem => `<li>${escapeHtml(problem)}</li>`).join('')}</ul>`);
  }
}

function showNote(message, kind = 'warn') {
  const note = nodes['stage-note'];
  note.hidden = false;
  note.dataset.kind = kind;
  note.textContent = message;
}

// ------------------------------------------------------------------ playback

function seek(index) {
  if (!state.events.length) return;
  state.index = clamp(index, 0, state.events.length - 1);
  state.model = derive(state.events, state.index);
  if (state.mode === 'live' && state.runState !== 'running') setMode('recorded');
  render();
}

function play() {
  if (state.events.length < 2) return;
  if (state.mode === 'live' && state.runState === 'running') return;   // live is not replayable mid-run
  state.playing = true;
  if (state.mode !== 'replay') setMode('replay');
  if (state.index >= state.events.length - 1) state.index = -1;
  render();
  tickPlayback();
}

function pause() {
  state.playing = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.mode === 'replay' && state.runState !== 'running') setMode('recorded');
  renderMode();
  renderTimeline();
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
  const gap = next ? Math.max(360, Math.min(1400, new Date(next.at) - new Date(current.at))) : 700;
  state.timer = setTimeout(tickPlayback, gap / state.speed);
}

function replayFromStart() {
  if (!state.events.length) return;
  pause();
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
  state.focused = null;
  state.streamEnded = true;
  view.snapshotChecked = false;
  view.pageSrc = null;
  nodes['page-image'].hidden = true;
  nodes['page-image'].removeAttribute('src');
  nodes['stage-empty'].hidden = true;
  nodes['stage-note'].hidden = true;
  clearBoxes();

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
  const lastMeasured = [...state.model.elements.values()].filter(element => element.measured).at(-1);
  if (lastMeasured) state.focused = lastMeasured.opId;
  render();
  focusCurrent();
}

function focusCurrent() {
  const element = state.model && state.focused ? state.model.elements.get(state.focused) : null;
  if (element?.documentRect) focusRect(element.documentRect);
  else if (view.pageSrc) overview();
}

// ------------------------------------------------------------------ start

boot().catch((error) => {
  console.error(error);
  const note = $('stage-note');
  if (note) { note.hidden = false; note.textContent = `Studio failed to start: ${error.message}`; }
});
