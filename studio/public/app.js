/**
 * Living Inspection Studio — client.
 *
 * The inspected page is the subject. This file owns the presentation: a camera that maps the
 * captured page into the stage, overlays that sit on the evidence they describe, and a director
 * that sequences the recorded audit into inspection steps.
 *
 * Rule: presentation never invents evidence. Every number, colour, rule and source location on
 * screen comes from the run's events or its report.
 */
import { InspectionCamera } from './lib/camera.js';
import { buildSteps, buildChapters, stepIndexAt, STEP_KINDS, buildBeats } from './lib/inspection.js';

const state = {
  fixtures: [],
  presets: [],
  viewports: [],
  fixturesById: new Map(),
  runs: [],
  runId: null,
  runState: 'idle',
  mode: 'idle',
  events: [],
  report: null,
  manifest: null,
  index: 0,
  playing: false,
  speed: 1,
  timer: null,
  selectedKey: null,
  selectedProperty: null,
  /** { id, viewportId } of the recorded finding this inspection session is about. */
  activeFinding: null,
  /** Optional presentation surfaces that failed, by name. Never silently swallowed. */
  surfaceErrors: {},
  activeViewportId: null,
  focusKey: null,
  view: 'focus',
  presentation: 'viewport',
  stepFocus: false,
  beats: null,
  beat: -1,
  token: 0,
  showOverlay: true,
  history: [],
  journeyViewportId: null,
  /** The recorded finding the current guided session is about; a different one ends it. */
  journeyFindingId: null,
  tab: 'run',
  detailsOpen: false,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  model: { viewports: new Map(), order: [] },
  steps: [],
  step: -1,
  stream: null,
  autoFollow: true,
  problem: null,
};

const nodes = {};
for (const id of [
  'fixture-list', 'viewport-config', 'btn-run', 'run-hint', 'finding-list', 'component-list',
  'chapter-list', 'run-list', 'devices', 'stage-empty', 'stage-note', 'stage', 'caption',
  'viewport-progress', 'inspector', 'rail', 'transport-pos', 'btn-prev', 'btn-next', 'btn-play',
  'btn-chapter-prev', 'btn-chapter-next', 'btn-replay', 'btn-details', 'btn-details-close',
  'details-panel', 'details-event', 'details-artifacts', 'mode-badge', 'progress',
  'progress-fill', 'progress-label', 'speed', 'view-focus', 'view-compare',
  'coverage-statement', 'stage-id', 'stage-sub', 'step-rail', 'btn-fit', 'btn-zoom-in',
  'btn-zoom-out', 'btn-focus-element', 'btn-reset-view', 'btn-drawer', 'left-rail', 'btn-rail',
  'diagnosis', 'inspection-lens', 'beat-banner',
  'context', 'context-step', 'context-subject', 'context-body', 'lens-slot',
  'drawer-surface',
]) {
  nodes[id] = document.getElementById(id);
}
for (const node of document.querySelectorAll('.rail__tabs button')) {
  node.addEventListener('click', () => selectTab(node.dataset.tab));
}

/** viewportId -> camera rig: { camera, device, window, layer, image, ghost, annotations } */
const rigs = new Map();
const cameras = new Map();

// ------------------------------------------------------------------ api

async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) throw new Error(`${path} -> ${response.status}`);
  return response.json();
}

// ------------------------------------------------------------------ model

function emptyModel() {
  return { viewports: new Map(), order: [] };
}

function ensureViewport(model, viewportId, patch = {}) {
  if (!model.viewports.has(viewportId)) {
    const entry = {
      id: viewportId,
      label: viewportId,
      width: 0,
      height: 0,
      status: 'pending',
      elements: new Map(),
      checks: new Map(),
      screenshots: new Map(),
      excluded: [],
      reason: null,
      pageSize: null,
      ...patch,
    };
    model.viewports.set(viewportId, entry);
    model.order.push(viewportId);
  }
  return model.viewports.get(viewportId);
}

function ingest(event, model) {
  const payload = event.payload ?? {};
  const viewportId = payload.viewportId ?? event.viewportId;

  switch (event.type) {
    case 'run.started': {
      const schema = payload.configSchema ? String(payload.configSchema) : null;
      model.configSchema = schema;
      break;
    }
    case 'viewport.started': {
      const entry = ensureViewport(model, viewportId);
      entry.status = 'running';
      entry.label = payload.label ?? entry.label;
      entry.width = payload.width ?? entry.width;
      entry.height = payload.height ?? entry.height;
      break;
    }
    case 'page.ready': {
      const entry = ensureViewport(model, viewportId);
      if (payload.url) entry.url = payload.url;
      break;
    }
    case 'page.captured': {
      const entry = ensureViewport(model, viewportId);
      if (payload.path) entry.screenshots.set('viewport', payload.path);
      if (payload.documentSize) entry.pageSize = payload.documentSize;
      break;
    }
    case 'element.matched': {
      const entry = ensureViewport(model, viewportId);
      entry.elements.set(payload.selector, {
        selector: payload.selector,
        key: payload.elementKey,
        component: payload.component,
        componentId: payload.componentId,
        variant: payload.variant,
        size: payload.size,
        identity: payload.identity,
        classification: null,
        rect: null,
        index: payload.index ?? entry.elements.size,
      });
      break;
    }
    case 'element.measured': {
      const entry = ensureViewport(model, viewportId);
      const element = entry.elements.get(payload.selector) ?? {
        selector: payload.selector,
        key: payload.elementKey,
        component: payload.component ?? payload.componentId,
        componentId: payload.componentId,
        variant: payload.variant,
        size: payload.size,
        identity: null,
        classification: null,
        rect: null,
        index: entry.elements.size,
      };
      if (!element.rect && (payload.documentRect ?? payload.elementRect)) {
        element.rect = payload.documentRect ?? payload.elementRect;
      }
      if (!element.key && payload.elementKey) element.key = payload.elementKey;
      // The schema-2 check.evaluated event omits the property; remember the last one measured.
      element.lastProperty = payload.property;
      if (payload.documentSize) entry.pageSize = payload.documentSize;
      entry.elements.set(payload.selector, element);
      const key = `${payload.selector}::${payload.property}`;
      entry.checks.set(key, {
        ...(entry.checks.get(key) ?? {}),
        selector: payload.selector,
        elementKey: payload.elementKey ?? element.key,
        property: payload.property,
        status: payload.status,
        actual: payload.actual,
        delta: payload.delta,
        unit: payload.unit,
        source: payload.source,
        expected: payload.expected ?? entry.checks.get(key)?.expected ?? null,
        ruleId: payload.ruleId ?? entry.checks.get(key)?.ruleId ?? null,
      });
      break;
    }
    case 'check.evaluated': {
      const entry = ensureViewport(model, viewportId);
      // Schema 2 omits the property here; the preceding measurement carries it.
      const property = payload.property
        ?? entry.elements.get(payload.selector)?.lastProperty
        ?? String(payload.ruleId ?? '').split('.').pop();
      const key = `${payload.selector}::${property}`;
      const existing = entry.checks.get(key) ?? {
        selector: payload.selector,
        elementKey: null,
        property,
        status: payload.status,
        actual: null,
        delta: payload.delta,
        unit: payload.expected?.unit,
        source: 'rendered',
      };
      entry.checks.set(key, {
        ...existing,
        selector: payload.selector,
        property,
        status: payload.status,
        expected: payload.expected ?? existing.expected,
        delta: payload.delta ?? existing.delta,
        ruleId: payload.ruleId ?? existing.ruleId,
        componentId: payload.componentId,
        scope: payload.scope ?? null,
        unit: payload.expected?.unit ?? existing.unit,
        reason: payload.reason ?? existing.reason,
      });
      break;
    }
    case 'finding.recorded': {
      const entry = ensureViewport(model, viewportId);
      const element = entry.elements.get(payload.selector);
      // Schema 2 findings omit the property; the measurement that produced them carries it.
      const property = payload.property
        ?? element?.lastProperty
        ?? String(payload.ruleId ?? '').split('.').pop();
      entry.findings = entry.findings ?? [];
      entry.findings.push({ ...payload, property });
      if (element && !element.rect && payload.highlightRect) element.rect = payload.highlightRect;
      break;
    }
    case 'element.excluded': {
      const entry = ensureViewport(model, viewportId);
      entry.excluded.push(payload);
      break;
    }
    case 'evidence.captured': {
      const entry = ensureViewport(model, viewportId);
      if (payload.path && payload.selector) entry.screenshots.set(payload.selector, payload.path);
      const element = entry.elements.get(payload.selector);
      if (element && payload.highlightRect && !element.rect) element.rect = payload.highlightRect;
      break;
    }
    case 'viewport.completed': {
      const entry = ensureViewport(model, viewportId);
      entry.status = 'done';
      break;
    }
    default:
      break;
  }
}

/** Record the event index of every finding, for chronological availability checks. */
function annotateFindingIndices(model) {
  state.events.forEach((event, index) => {
    if (event.type !== 'finding.recorded') return;
    const payload = event.payload ?? {};
    const viewportId = event.viewportId ?? payload.viewportId;
    const viewport = model.viewports.get(viewportId);
    const finding = viewport?.findings?.find(entry => entry.id === payload.id);
    if (finding) finding.eventIndex = index;
  });
}

function rebuildModel() {
  const model = emptyModel();
  for (const event of state.events) ingest(event, model);
  annotateFindingIndices(model);
  state.model = model;
  state.steps = buildSteps(state.events);
  const active = state.activeViewportId;
  if (!active || !model.viewports.has(active)) {
    const firstDone = model.order.find(id => model.viewports.get(id).screenshots.size);
    state.activeViewportId = firstDone ?? model.order[0] ?? null;
  }
}

// ------------------------------------------------------------------ helpers

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function formatValue(value, unit = '') {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') return `${value}${unit === 'px' ? 'px' : ''}`;
  return String(value);
}

const unitSuffix = (unit) => (unit === 'px' ? 'px' : '');

/** Recorded formatting for comparison cells: 38.00 px. */
function formatCell(value, unit) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    return unit === 'px' ? `${value.toFixed(2)} px` : `${Number.isInteger(value) ? value : value.toFixed(2)}${unit ? ` ${unit}` : ''}`;
  }
  return String(value);
}

function deltaText(check) {
  if (check.delta === null || check.delta === undefined) return '';
  const sign = check.delta > 0 ? '+' : '−';
  const magnitude = Math.abs(check.delta);
  const rounded = Number.isInteger(magnitude) ? magnitude : magnitude.toFixed(2);
  return `${sign}${rounded}${unitSuffix(check.unit)}`;
}

function activeViewport() {
  return state.model.viewports.get(state.activeViewportId) ?? null;
}

function elementOf(viewport, selector) {
  return viewport?.elements.get(selector) ?? null;
}

function selectorForElementKey(viewport, elementKey) {
  if (!viewport) return null;
  for (const element of viewport.elements.values()) {
    if (element.key === elementKey) return element.selector;
  }
  return null;
}

function checkOf(viewport, selector, property) {
  return viewport?.checks.get(`${selector}::${property}`) ?? null;
}

function propertiesFor(viewport, selector) {
  if (!viewport) return [];
  return [...viewport.checks.values()].filter(check => check.selector === selector);
}

function screenshotUrl(path) {
  if (!path || !state.runId) return null;
  return `/api/runs/${state.runId}/files/${path}`;
}

function eventKind(event) {
  if (event.type.endsWith('.error')) return 'error';
  if (event.phase === 'started') return 'started';
  if (event.phase === 'completed') return 'completed';
  if (event.type.startsWith('evidence.')) return 'evidence';
  return 'instant';
}

function describe(event) {
  const payload = event.payload ?? {};
  switch (event.type) {
    case 'run.started': return 'Run started';
    case 'viewport.started': return `Viewport ${payload.viewportId ?? event.viewportId} — ${payload.width}×${payload.height}`;
    case 'page.ready': return 'Page ready';
    case 'element.matched': return `Matched ${payload.component} · ${payload.selector}`;
    case 'element.measured': return `Measured ${payload.property} on ${payload.elementKey}`;
    case 'check.evaluated': return `${payload.status?.toUpperCase() ?? ''} ${payload.property} on ${payload.elementKey}`;
    case 'finding.recorded': return `Finding · ${payload.component ?? ''} · ${payload.property ?? ''}`;
    case 'element.excluded':
      return `Excluded ${payload.selector}`;
    case 'evidence.captured': return `Evidence · ${payload.kind ?? payload.evidenceId ?? 'capture'}`;
    case 'viewport.completed': return `Viewport ${payload.viewportId ?? event.viewportId} complete`;
    case 'cause.attributed': return `Cause ${payload.causeId ?? ''} · ${payload.attribution ?? ''} · ${payload.property ?? ''}`;
    case 'cause.counterfactual':
      return `Counterfactual ${payload.confirmed ? 'confirmed' : 'not confirmed'} · ${payload.property ?? ''}`;
    case 'run.completed': return `Run completed${payload.complete === false ? ' (incomplete)' : ''}`;
    default: return event.type;
  }
}

// ------------------------------------------------------------------ playback

function playhead() {
  return state.events.length ? Math.min(state.index, state.events.length - 1) : -1;
}

function currentEvent() {
  const index = playhead();
  return index >= 0 ? state.events[index] : null;
}

function seek(index) {
  // A seek invalidates any pending beat: presentation must never outrun the playhead.
  state.token += 1;
  if (state.beat >= 0) stopJourney();
  state.showOverlay = true;
  const clamped = Math.max(0, Math.min(index, state.events.length - 1));
  state.index = clamped;
  applyPlayheadEvent();
  renderPlayhead();
  renderStage();
  ensureStageHeight();
  renderInspector();
}

/** Reconstruct selection + focus from the event at the playhead. */
function applyPlayheadEvent() {
  const event = currentEvent();
  if (!event) return;
  const payload = event.payload ?? {};
  if (event.type === 'finding.recorded') {
    state.selectedKey = payload.selector ?? state.selectedKey;
    state.selectedProperty = payload.property ?? state.selectedProperty;
    state.activeViewportId = event.viewportId ?? state.activeViewportId;
    state.focusKey = payload.selector ?? state.focusKey;
    state.autoFollow = false;
  }
  if (event.type === 'element.matched') {
    state.focusKey = payload.selector;
    state.activeViewportId = event.viewportId ?? state.activeViewportId;
    if (!state.selectedKey) {
      state.selectedKey = payload.selector;
      state.activeViewportId = event.viewportId ?? state.activeViewportId;
    }
  }
  if (event.type === 'viewport.started') {
    state.activeViewportId = payload.viewportId ?? event.viewportId ?? state.activeViewportId;
  }
}

/**
 * Pause playback without tearing the beat down.
 *
 * A paused beat is a *reading state*: what is on screen keeps matching the beat it describes, so
 * the banner, the step rail, the contextual panel and the overlays stay exactly as they were.
 * Ending the journey (`stopJourney`) is a separate, deliberate act — and so is changing the
 * inspection target, which `reconcileJourney()` turns into the end of the session.
 */
function pause() {
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  state.token += 1;                 // invalidate any pending beat callback
  state.playing = false;
  nodes['btn-play'].classList.remove('is-playing');
  nodes['btn-play'].textContent = '▶';
  nodes['btn-play'].setAttribute('title', 'Play the inspection journey');
  renderMode();
}

function play() {
  if (state.events.length === 0) return;
  if (startJourney()) return;
  // No finding to choreograph: fall back to chronological playback of the recording.
  if (state.mode === 'live') setMode('recorded');
  if (state.index >= state.events.length - 1) seek(0);
  state.playing = true;
  nodes['btn-play'].classList.add('is-playing');
  nodes['btn-play'].textContent = '⏸';
  renderMode();
  tick();
}

function tick() {
  if (!state.playing) return;
  if (state.index >= state.events.length - 1) {
    pause();
    if (state.mode === 'replay') setMode('recorded');
    return;
  }
  const total = state.events.length;
  const pace = (total > 200 ? 45_000 : 18_000) / total;
  const delay = Math.max(40, pace / state.speed);
  state.timer = setTimeout(() => {
    state.timer = null;
    seek(state.index + 1);
    tick();
  }, delay);
}

// ---------------------------------------------------------------- presentation beats

/** The recorded finding that matches the current selection, with its element and cause. */
function currentFinding() {
  // Identity is explicit (state.activeFinding), so changing the camera, the beat, the
  // presentation mode or the inspector layout cannot invalidate the finding.
  const active = state.activeFinding;
  if (!active?.id) return null;
  const viewport = state.model.viewports.get(active.viewportId) ?? activeViewport();
  const finding = viewport?.findings?.find(entry => entry.id === active.id) ?? null;
  if (!finding) return null;
  // Chronological availability: before its recorded event, nothing may be claimed.
  if (typeof finding.eventIndex === 'number' && finding.eventIndex > playhead()) return null;
  const element = viewport.elements.get(finding.selector) ?? null;
  return { ...finding, viewportId: viewport.id, element };
}

/** Bind the session to a recorded finding. */
function activateFinding(finding, viewportId) {
  if (!finding?.id) return false;
  state.activeFinding = { id: finding.id, viewportId: viewportId ?? state.activeViewportId };
  return true;
}

/** Build the beats for a finding from recorded evidence only. */
function beatsFor(finding) {
  const viewport = activeViewport();
  if (!viewport || !finding) return null;
  const element = viewport.elements.get(finding.selector);
  const cause = causeForSelected();
  return buildBeats({
    finding: { ...finding, component: element?.component ?? finding.componentId },
    element,
    cause,
    viewportLabel: viewport.label ?? viewport.id,
  });
}

function stopJourney({ keepBeats = true } = {}) {
  state.token += 1;
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
  state.playing = false;
  state.beat = -1;
  if (!keepBeats) { state.beats = null; state.journeyFindingId = null; }
  nodes['btn-play'].classList.remove('is-playing');
  nodes['btn-play'].textContent = '▶';
  nodes['btn-play'].setAttribute('title', 'Play the inspection journey');
  renderMode();
  // A stopped journey must not leave any of its presentation behind: the banner, the step rail and
  // the contextual panel all read from `state.beat`, so they are re-rendered together.
  safeSurface('banner', renderBanner);
  renderStepRail();
  renderInspector();
  renderLens();
}

/** Start (or restart) the seven-beat journey for the selected finding. */
function startJourney() {
  // A guided session is always about a recorded finding; bind one if the selection did not.
  if (!currentFinding() && state.selectedKey) {
    const viewport = activeViewport();
    const candidate = viewport?.findings?.find(entry => entry.selector === state.selectedKey);
    if (candidate) activateFinding(candidate, viewport.id);
  }
  const finding = currentFinding();
  if (!finding) return false;
  const beats = beatsFor(finding);
  if (!beats || !beats.length) return false;
  stopJourney();
  state.beats = beats;
  state.journeyViewportId = state.activeViewportId;
  state.journeyFindingId = finding.id;
  state.playing = true;
  state.beat = -1;
  nodes['btn-play'].classList.add('is-playing');
  nodes['btn-play'].textContent = '⏸';
  nodes['btn-play'].setAttribute('title', 'Pause the inspection journey');
  renderMode();
  runBeat();
  return true;
}

function runBeat() {
  const beats = state.beats;
  if (!beats) return;
  const token = state.token;
  const next = state.beat + 1;
  if (next >= beats.length) { finishJourney(); return; }
  const beat = beats[next];
  state.beat = next;
  applyBeat(beat);
  const dwell = Math.max(320, (beat.duration ?? 1600) / state.speed);
  state.timer = setTimeout(() => {
    if (state.token !== token) return;   // a seek, a pause or a new target invalidated us
    state.timer = null;
    runBeat();
  }, dwell);
}

/** Apply one beat: presentation only, never evidence. */
/** Apply one beat: presentation only, never evidence. */
function applyBeat(beat) {
  switch (beat.kind) {
    case 'observe': {
      state.showOverlay = false;
      state.presentation = 'viewport';
      syncPresentation();
      closeDrawer();
      layoutDevices();
      for (const [id, rig] of rigs) {
        if (rig.device.hidden) continue;
        const entry = state.model.viewports.get(id);
        if (!entry) continue;
        cameraFor(id).animateTo(cameraTarget(entry), () => applyCamera(id));
        settleOverlays(id);
      }
      break;
    }
    case 'acquire': {
      state.showOverlay = false;
      state.presentation = 'focus';
      syncPresentation();
      closeDrawer();
      layoutDevices();
      focusSelection({ maxScale: GUIDED_MAX_SCALE });
      break;
    }
    case 'measure':
    case 'compare': {
      // The contextual inspector carries the measurement and the Lens, so it opens here — and
      // the camera frames the target inside the band that leaves the panel free.
      state.showOverlay = true;
      state.presentation = 'focus';
      syncPresentation();
      openDrawer();
      layoutDevices();
      focusSelection({ maxScale: GUIDED_MAX_SCALE });
      break;
    }
    case 'diagnose':
    case 'verify':
    case 'continue': {
      state.showOverlay = true;
      state.presentation = 'focus';
      syncPresentation();
      openDrawer();
      layoutDevices();
      focusSelection({ maxScale: GUIDED_MAX_SCALE });
      break;
    }
    default:
      break;
  }
  // The summary beat announces the completed inspection, so the history is committed with it.
  if (beat.kind === 'continue') commitToHistory();
  renderAll();
  renderStepRail();
}

function closeDrawer() {
  document.body.dataset.drawer = 'closed';
  syncDrawerState();
}

/**
 * Record a completed inspection exactly once.
 *
 * The `continue` beat says "added to the inspection history", so it is added when that beat is
 * presented — not after it has already been narrated.
 */
function commitToHistory() {
  const finding = currentFinding();
  if (!finding) return;
  if (state.history.some(entry => entry.id === finding.id)) return;
  state.history.push({
    id: finding.id,
    component: finding.component ?? finding.componentId,
    selector: finding.selector,
    property: finding.property,
    status: finding.status ?? 'fail',
  });
}

function finishJourney() {
  commitToHistory();
  stopJourney();
  state.showOverlay = true;
  // A journey started from Replay returns to the recorded state when it ends.
  if (state.mode === 'replay') setMode('recorded');
  renderAll();
}

/** Jump straight to a beat by index — deterministic reconstruction. */
function goToBeat(index) {
  const beats = state.beats;
  if (!beats || index < 0 || index >= beats.length) return;
  const token = state.token;
  state.token += 1;
  state.playToken = token;
  state.beats = beats;
  state.beat = index;
  state.playing = false;
  nodes['btn-play'].classList.remove('is-playing');
  nodes['btn-play'].textContent = '▶';
  applyBeat(beats[index]);
  renderStepRail();
}


// ------------------------------------------------------------------ steps (director)

function currentStepIndex() {
  if (!state.steps.length) return -1;
  return stepIndexAt(state.steps, playhead());
}

function gotoStep(direction) {
  const current = currentStepIndex();
  const next = direction > 0 ? current + 1 : current - 1;
  if (next < 0 || next >= state.steps.length) return;
  pause();
  const step = state.steps[next];
  state.autoFollow = true;
  seek(step.index);
  state.step = next;
  applyStep(step);
  renderStepRail();
}

/** Apply a step's presentation intent: camera + disclosure. Never changes evidence. */
function applyStep(step) {
  if (!step) return;
  state.stepFocus = true;
  if (step.selector) {
    state.selectedKey = step.selector;
    state.selectedProperty = step.property ?? state.selectedProperty;
    state.focusKey = step.kind === 'focus' || step.kind === 'measure' ? step.selector : state.focusKey;
    state.activeViewportId = step.viewportId ?? state.activeViewportId;
  }
  if (step.viewportId && step.kind === 'observe') {
    state.activeViewportId = step.viewportId;
  }
  if (step.kind === 'focus') focusSelection({ zoom: 1.2 });
  if (step.kind === 'measure' || step.kind === 'compare') focusSelection({ zoom: 1.35 });
  if (step.kind === 'observe') fitAll();
  renderAll();
}

// ------------------------------------------------------------------ camera

function rigFor(viewportId) {
  return rigs.get(viewportId) ?? null;
}

function cameraFor(viewportId) {
  if (!cameras.has(viewportId)) {
    cameras.set(viewportId, new InspectionCamera({ reducedMotion: state.reducedMotion }));
  }
  return cameras.get(viewportId);
}

/** Lay out the devices for the current view and size, then update every camera context. */
function layoutDevices() {
  const stage = nodes.stage.getBoundingClientRect();
  if (!stage.width || !stage.height) return;
  const visible = visibleViewports();
  if (!visible.length) return;

  const padding = 18;
  const gap = 14;
  const count = visible.length;
  const columns = count > 1 ? Math.min(count, 3) : 1;
  const rows = Math.ceil(count / columns);
  const cellWidth = (stage.width - padding * 2 - gap * (columns - 1)) / columns;
  const cellHeight = (stage.height - padding * 2 - gap * (rows - 1)) / rows;

  const overlays = chromeInsets(stage);
  const mode = state.presentation;

  visible.forEach((entry, index) => {
    const rig = rigFor(entry.id);
    if (!rig) return;
    const column = index % columns;
    const row = Math.floor(index / columns);
    const viewportWidth = entry.width || 1280;
    const viewportHeight = entry.height || 800;
    const pageWidth = entry.pageSize?.width || viewportWidth;
    const pageHeight = entry.pageSize?.height || viewportHeight;

    // Overview and Focus use the whole cell; Viewport keeps the recorded viewport's aspect
    // ratio, so a phone capture reads as a phone rather than a strip.
    let windowWidth = cellWidth;
    let windowHeight = cellHeight;
    // Compare is about the devices themselves, so it always frames the recorded viewport.
    if (mode === 'viewport' || state.view === 'compare') {
      const fit = Math.min(cellWidth / viewportWidth, cellHeight / viewportHeight);
      windowWidth = Math.max(80, viewportWidth * fit);
      windowHeight = Math.max(80, viewportHeight * fit);
    }
    const left = padding + column * (cellWidth + gap) + (cellWidth - windowWidth) / 2;
    const top = padding + row * (cellHeight + gap) + (cellHeight - windowHeight) / 2;

    Object.assign(rig.device.style, {
      left: `${left}px`, top: `${top}px`, width: `${windowWidth}px`, height: `${windowHeight}px`,
    });
    rig.device.dataset.active = String(entry.id === state.activeViewportId);
    rig.device.dataset.mode = mode;
    rig.device.dataset.viewportId = entry.id;

    // The page layer is laid out at real page size; the camera scales it exactly once.
    rig.layer.style.width = `${pageWidth}px`;
    rig.layer.style.height = `${pageHeight}px`;

    // Safe area: subtract the chrome that floats over the stage, in window coordinates.
    const windowLeft = padding + column * (cellWidth + gap) + (cellWidth - windowWidth) / 2;
    const windowRight = windowLeft + windowWidth;
    const safe = {
      left: Math.max(0, overlays.left - windowLeft),
      right: Math.max(0, windowRight - overlays.right),
      top: 0,
      bottom: 0,
    };

    const camera = cameraFor(entry.id);
    camera.setContext({
      windowWidth, windowHeight, pageWidth, pageHeight,
      viewportWidth, viewportHeight, safe, mode,
    });

    const signature = `${mode}|${Math.round(windowWidth)}x${Math.round(windowHeight)}|${safe.left}|${safe.right}`;
    if (!rig.cameraReady || rig.lastSignature !== signature) {
      rig.cameraReady = true;
      rig.lastSignature = signature;
      camera.snapTo(cameraTarget(entry, { fresh: true }));
      applyCamera(entry.id);
      return;
    }
    applyCamera(entry.id);
  });
}

/** Stage-space bounds of the chrome that floats over the inspection area. */
function chromeInsets(stage) {
  // offsetLeft/offsetWidth are the layout box: they do not animate with the panel's
  // transform, so the safe area is correct during the opening transition too.
  const railOpen = document.body.dataset.rail !== 'closed';
  const drawerOpen = document.body.dataset.drawer !== 'closed';
  const rail = railOpen ? nodes['left-rail'] : null;
  const drawer = drawerOpen ? nodes['diagnosis'] : null;
  const stageLeft = stage.left;
  const railRight = rail ? rail.offsetLeft + rail.offsetWidth + 12 : 0;
  const drawerLeft = drawer ? drawer.offsetLeft - 12 : Number.MAX_SAFE_INTEGER;
  return {
    left: rail ? Math.min(stage.width, Math.max(0, railRight)) : 0,
    right: drawer ? Math.max(0, Math.min(stage.width, drawerLeft)) : stage.width,
  };
}

/** The camera target for the current presentation mode and selection. */
/**
 * Guard against a collapsed stage.
 *
 * The 4.1.3 release-blocking defect was exactly this: the stage resolved to a few pixels and
 * the evidence was painted 19 px wide while every DOM assertion still passed. Whatever a
 * future layout change does, the stage must never silently collapse again.
 */
function ensureStageHeight() {
  // Sticky: the inspection area is reserved once and never released, so the evidence can never
  // collapse back to a few pixels while the shell still looks healthy (the HF01 regression).
  const head = document.querySelector('.stage-head')?.getBoundingClientRect().height ?? 54;
  const banner = nodes['beat-banner'] && !nodes['beat-banner'].hidden ? 30 : 0;
  const fallback = Math.max(320, window.innerHeight - 52 - 96 - head - banner - 32);
  const target = `${fallback}px`;
  if (nodes.stage.style.minHeight !== target) nodes.stage.style.minHeight = target;
}

function cameraTarget(entry, { fresh = false } = {}) {
  const camera = cameraFor(entry.id);
  const mode = state.presentation;
  if (mode === 'overview') return camera.overviewTarget();
  if (mode === 'viewport') {
    const target = camera.viewportTarget();
    // Keep the selected element on screen when switching to the viewport view.
    const element = entry.id === state.activeViewportId
      ? entry.elements.get(state.focusKey ?? state.selectedKey) : null;
    if (element?.rect) {
      const z = target.z;
      const safe = camera.safeBox;
      const centreY = safe.top + safe.height / 2;
      return camera.clampToPage({
        z,
        x: (camera.windowWidth - camera.pageWidth * z) / 2,
        y: fresh ? Math.min(0, centreY - (element.rect.y + element.rect.height / 2) * z) : target.y,
      });
    }
    return target;
  }
  const element = entry.id === state.activeViewportId
    ? entry.elements.get(state.focusKey ?? state.selectedKey) : null;
  if (!element?.rect) {
    const other = [...entry.elements.values()].find(candidate => candidate.rect);
    if (!other) return camera.viewportTarget();
    return camera.focusTarget(other.rect, { maxScale: guidedMaxScale() });
  }
  return camera.focusTarget(element.rect, {
    fraction: fractionFor(element),
    maxScale: guidedMaxScale(),
  });
}

/** How much of the safe box the element should occupy, by component kind. */
function fractionFor(element) {
  const container = ['card', 'form', 'prose'].includes(element.componentId);
  const control = ['input', 'select', 'checkbox', 'radio', 'button', 'link'].includes(element.componentId);
  if (container) return 0.55;   // a card needs its surroundings to be understood
  if (control) return 0.7;      // a control is the defect: show it large
  return 0.6;
}



function applyCamera(viewportId) {
  const rig = rigFor(viewportId);
  const entry = state.model.viewports.get(viewportId);
  if (!rig || !entry) return;
  const camera = cameraFor(viewportId);
  rig.layer.style.transform = camera.transform;
  renderOverlays(viewportId);
}

function animateCamera(viewportId, target, onDone) {
  const camera = cameraFor(viewportId);
  camera.animateTo(target, () => applyCamera(viewportId));
  if (onDone) onDone();
}

/**
 * Re-project overlays once the camera has settled. Annotation geometry is derived from the
 * camera every frame, so the final frame must be guaranteed even when an animation is
 * interrupted, cancelled, or resolves before it starts.
 */
function settleOverlays(viewportId) {
  const camera = cameraFor(viewportId);
  setTimeout(() => {
    if (!camera.isMoving()) { applyCamera(viewportId); renderLens(); }
  }, camera.duration + 60);
}

function fitViewport(viewportId) {
  const entry = state.model.viewports.get(viewportId);
  if (!entry) return;
  const camera = cameraFor(viewportId);
  camera.animateTo(cameraTarget(entry), () => applyCamera(viewportId));
}

function fitAll() {
  for (const [id, rig] of rigs) {
    if (rig.device.hidden) continue;
    fitViewport(id);
  }
}

function focusSelection({ zoom = null, maxScale = null } = {}) {
  const viewport = activeViewport();
  if (!viewport) return;
  const element = viewport.elements.get(state.focusKey ?? state.selectedKey);
  if (!element?.rect) {
    state.presentation = 'viewport';
    syncPresentation();
    fitAll();
    return;
  }
  state.presentation = 'focus';
  syncPresentation();
  layoutDevices();
  const camera = cameraFor(viewport.id);
  // Every guided re-frame inherits the magnification ceiling; an explicit `zoom` still wins.
  const cap = maxScale ?? guidedMaxScale();
  const target = zoom
    ? camera.focusTarget(element.rect, { zoom, fraction: fractionFor(element), maxScale: cap })
    : camera.focusTarget(element.rect, { fraction: fractionFor(element), maxScale: cap });
  camera.animateTo(target, () => applyCamera(viewport.id));
  settleOverlays(viewport.id);

  if (state.view === 'compare') {
    for (const [id, rig] of rigs) {
      if (id === viewport.id || rig.device.hidden) continue;
      const other = state.model.viewports.get(id)?.elements.get(element.selector);
      if (!other?.rect) continue;
      const otherCamera = cameraFor(id);
      otherCamera.animateTo(
        otherCamera.focusTarget(other.rect, { fraction: fractionFor(other) }),
        () => applyCamera(id),
      );
    }
  }
}

function zoomBy(factor, point) {
  const viewport = activeViewport();
  if (!viewport) return;
  const rig = rigFor(viewport.id);
  if (!rig) return;
  const camera = cameraFor(viewport.id);
  const rect = rig.window.getBoundingClientRect();
  const centre = point ?? { x: rect.width / 2, y: rect.height / 2 };
  camera.animateTo(camera.zoomAround(camera.scale * factor, centre), () => applyCamera(viewport.id));
}

// ------------------------------------------------------------------ stage

function buildDevices() {
  const visible = visibleViewports();
  for (const [id, rig] of rigs) {
    if (!visible.some(entry => entry.id === id)) {
      rig.device.remove();
      rigs.delete(id);
    }
  }
  for (const entry of visible) {
    if (rigs.has(entry.id)) continue;
    const device = document.createElement('div');
    device.className = 'device';
    device.dataset.viewport = entry.id;
    device.innerHTML = `
      <div class="device__window">
        <div class="page-layer"><img class="shot" alt="${escapeHtml(entry.label)} snapshot" draggable="false"></div>
        <div class="annotations"></div>
        <span class="vp-badge">${escapeHtml(entry.label)}</span>
        <span class="vp-size">${entry.width}×${entry.height}</span>
      </div>`;
    nodes.devices.append(device);
    const rig = {
      device,
      window: device.querySelector('.device__window'),
      layer: device.querySelector('.page-layer'),
      image: device.querySelector('img.shot'),
      annotations: device.querySelector('.annotations'),
      cameraReady: false,
    };
    rig.image.src = screenshotUrl(entry.screenshots.get('viewport'));
    rig.image.addEventListener('click', (event) => onDeviceClick(entry.id, event));
    rig.window.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey && event.deltaMode !== 0) return;
      event.preventDefault();
      const rect = rig.window.getBoundingClientRect();
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    }, { passive: false });
    attachPan(rig, entry.id);
    rigs.set(entry.id, rig);
  }
}

/** Viewports that should be on the stage right now. */
function visibleViewports() {
  const captured = state.model.order
    .map(id => state.model.viewports.get(id))
    .filter(entry => entry && entry.screenshots.has('viewport'));
  if (state.view === 'compare') return captured;
  const active = captured.find(entry => entry.id === state.activeViewportId);
  return active ? [active] : captured.slice(0, 1);
}

function attachPan(rig, viewportId) {
  let dragging = null;
  rig.window.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.anno-box')) return;
    dragging = { x: event.clientX, y: event.clientY, moved: false };
    rig.window.setPointerCapture(event.pointerId);
  });
  rig.window.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
    if (!dragging.moved) return;
    dragging.x = event.clientX;
    dragging.y = event.clientY;
    const camera = cameraFor(viewportId);
    camera.snapTo(camera.moveBy(dx, dy));
    applyCamera(viewportId);
  });
  rig.window.addEventListener('pointerup', (event) => {
    if (dragging && !dragging.moved && event.target === rig.image) {
      selectFromImageClick(viewportId, event);
    }
    dragging = null;
  });
  rig.window.addEventListener('pointercancel', () => { dragging = null; });
}

function onDeviceClick(viewportId, event) {
  selectFromImageClick(viewportId, event);
}

function selectFromImageClick(viewportId, event) {
  const viewport = state.model.viewports.get(viewportId);
  const rig = rigFor(viewportId);
  if (!viewport || !rig) return;
  const rect = rig.window.getBoundingClientRect();
  const camera = cameraFor(viewportId);
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  const page = { x: (point.x - camera.x) / camera.z, y: (point.y - camera.y) / camera.z };
  let best = null;
  let bestArea = Infinity;
  for (const element of viewport.elements.values()) {
    const box = element.rect;
    if (!box) continue;
    if (page.x < box.x || page.y < box.y || page.x > box.x + box.width || page.y > box.y + box.height) continue;
    const area = box.width * box.height;
    if (area < bestArea) { best = element; bestArea = area; }
  }
  if (!best) return;
  const failing = propertiesFor(viewport, best.selector).find(check => check.status === 'fail');
  state.selectedKey = best.selector;
  state.selectedProperty = failing?.property ?? state.selectedProperty
    ?? propertiesFor(viewport, best.selector)[0]?.property ?? null;
  state.focusKey = best.selector;
  state.activeViewportId = viewportId;
  state.autoFollow = false;
  pause();
  openDrawer();
  renderAll();
  focusSelection({ zoom: 1.25 });
}

function openDrawer() {
  document.body.dataset.drawer = 'open';
  syncDrawerState();
}

/**
 * Publish the drawer's open/closed state to assistive technology.
 *
 * A panel that is only moved off-screen is still in the accessibility tree and still in the
 * tab order, which would expose the cause and the counterfactual before their beats. `inert`
 * and `aria-hidden` close that hole for the rail and the inspector alike.
 */
function syncDrawerState() {
  const open = document.body.dataset.drawer !== 'closed';
  const drawer = nodes.diagnosis;
  if (drawer) {
    drawer.inert = !open;
    drawer.setAttribute('aria-hidden', String(!open));
  }
  nodes['btn-drawer']?.setAttribute('aria-pressed', String(open));
  const railOpen = document.body.dataset.rail !== 'closed';
  if (nodes['left-rail']) {
    nodes['left-rail'].inert = !railOpen;
    nodes['left-rail'].setAttribute('aria-hidden', String(!railOpen));
  }
  nodes['btn-rail']?.setAttribute('aria-pressed', String(railOpen));
}

function toggleDrawer() {
  const closed = document.body.dataset.drawer === 'closed';
  document.body.dataset.drawer = closed ? 'open' : 'closed';
  syncDrawerState();
  // Re-frame inside the new safe area so the target is never left under the panel.
  setTimeout(() => {
    layoutDevices();
    if (state.presentation === 'focus' && state.selectedKey) focusSelection();
    else for (const [id, rig] of rigs) { if (!rig.device.hidden) applyCamera(id); }
    renderLens();
  }, 260);
}

function syncPresentation() {
  for (const button of document.querySelectorAll('[data-mode]')) {
    if (!['overview', 'viewport', 'focus'].includes(button.dataset.mode)) continue;
    button.setAttribute('aria-pressed', String(button.dataset.mode === state.presentation));
  }
}

function setPresentation(mode, { animate = true } = {}) {
  state.presentation = mode;
  syncPresentation();
  layoutDevices();
  if (!animate) return;
  for (const [id, rig] of rigs) {
    if (rig.device.hidden) continue;
    const entry = state.model.viewports.get(id);
    if (!entry) continue;
    const camera = cameraFor(id);
    camera.animateTo(cameraTarget(entry), () => applyCamera(id));
    settleOverlays(id);
  }
}

/**
 * The contextual inspector.
 *
 * One reserved region, one surface per beat — this is the composition contract:
 *
 *   measure   the measured value and the Lens
 *   compare   actual, expected, deviation, and the Lens
 *   diagnose  the recorded CSS cause
 *   verify    the recorded counterfactual and its scope
 *   continue  the completed inspection summary
 *
 * The region is a layout region, not a floating card: `chromeInsets()` subtracts it from the
 * camera's safe box *before* framing is computed, so the target can never end up underneath it.
 * That is why there is no placement heuristic left to get wrong.
 */
const CONTEXT_SURFACE = {
  measure: 'Measurement',
  compare: 'Comparison',
  diagnose: 'Cause',
  verify: 'Counterfactual',
  continue: 'Complete',
};

/** The guided beat whose contextual surface is on screen, or null in manual inspection. */
function contextBeat() {
  const beat = state.beats?.[state.beat];
  return beat && CONTEXT_SURFACE[beat.kind] ? beat : null;
}

/** Whether a guided journey currently owns the presentation (any beat, including observe). */
function inJourney() {
  return Boolean(state.beats?.[state.beat]);
}

/**
 * A guided session belongs to one recorded finding.
 *
 * If the selection moves to another finding, or the selected finding stops resolving (a new run,
 * a seek before its recorded event), the beats of the old finding must not keep driving the
 * banner and the panel — they no longer describe what is on screen.
 */
function reconcileJourney() {
  if (!state.beats) return;
  const bound = state.journeyFindingId;
  const finding = currentFinding();
  if (!bound) { state.beats = null; state.beat = -1; return; }
  if (!finding || finding.id !== bound) {
    state.token += 1;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    state.beats = null;
    state.beat = -1;
    state.journeyFindingId = null;
    state.playing = false;
  }
}

/**
 * The magnification ceiling for whatever framing happens right now.
 *
 * Every path that re-frames during a journey — a beat, a panel toggle, a window resize, a fresh
 * camera snapshot — goes through here, so the "guided beats never upscale a DPR-1 capture" rule
 * cannot be bypassed by a re-layout.
 */
function guidedMaxScale() {
  return inJourney() ? GUIDED_MAX_SCALE : null;
}

function selectedCheck() {
  const viewport = activeViewport();
  if (!viewport || !state.selectedKey || !state.selectedProperty) return null;
  return checkOf(viewport, state.selectedKey, state.selectedProperty);
}

/** The header of the contextual region: which beat this is, and what it is about. */
function renderContextHead(beat) {
  const finding = currentFinding();
  const element = finding ? activeViewport()?.elements.get(finding.selector) : null;
  nodes['context-step'].textContent = `${state.beat + 1} / ${state.beats.length}`;
  nodes.context.dataset.beat = beat.kind;
  nodes['drawer-surface'].textContent = CONTEXT_SURFACE[beat.kind];
  nodes['context-subject'].innerHTML = finding
    ? `<b>${escapeHtml(element?.component ?? finding.component ?? finding.componentId ?? 'Element')}</b>
       <span class="context__selector">${escapeHtml(finding.selector)}</span>
       <span class="context__property">${escapeHtml(finding.property)}</span>`
    : '<span class="empty">No recorded finding is bound to this session.</span>';
}

/** The body of the contextual region — exactly one surface, chosen by the beat. */
function renderContextBody(beat) {
  const host = nodes['context-body'];
  // A surface that failed once must be able to come back: the guard hides the host, and nothing
  // else would ever unhide it.
  host.hidden = false;
  if (state.surfaceErrors?.context) {
    const { context, ...rest } = state.surfaceErrors;
    state.surfaceErrors = rest;
  }
  switch (beat.kind) {
    case 'measure':
    case 'compare':
      // The Lens is the measurement surface for a property it can illustrate; every other
      // property still gets its numbers, in the same region, with the same status.
      host.innerHTML = lensApplies(currentFinding()) ? '' : renderReadout(beat.kind);
      return;
    case 'diagnose': {
      const cause = causeForSelected();
      // The proof belongs to the verify beat; showing it here would reveal it early.
      host.innerHTML = renderCause(cause, selectedCheck(), { proof: false });
      return;
    }
    case 'verify': {
      host.innerHTML = renderVerification(causeForSelected());
      return;
    }
    case 'continue':
      host.innerHTML = renderCompletion();
      return;
    default:
      host.innerHTML = '';
  }
}

/** Whether the recorded property has a geometry the Lens can illustrate. */
function lensApplies(finding) {
  if (!finding) return false;
  const viewport = activeViewport();
  return String(finding.property).includes('radius') && Boolean(viewport?.elements.get(finding.selector)?.rect);
}

/**
 * The measurement readout: the values, the deviation and the state.
 *
 * For a radius finding the Lens carries the same numbers beside its illustration, so this is only
 * rendered when there is no Lens — exactly one primary readout per beat either way.
 */
function renderReadout(kind) {
  const finding = currentFinding();
  if (!finding) return '<p class="context__empty">No recorded finding is bound to this session.</p>';
  const measured = finding.actual?.value ?? finding.actual;
  const expected = finding.expected?.value ?? finding.expected;
  const unit = finding.actual?.unit === 'px' ? ' px' : '';
  const delta = typeof finding.delta === 'number' ? finding.delta : null;
  const compare = kind === 'compare';
  const status = compare
    ? (delta === 0 ? 'matches the rule' : 'mismatch')
    : 'measured — rule not compared yet';
  return `<div class="context__readout" data-status="${compare ? (delta === 0 ? 'ok' : 'mismatch') : 'measured'}">
    <div class="context__verdict">
      <span class="context__value">${escapeHtml(String(measured))}${escapeHtml(unit)}</span>
      <span class="context__label">measured</span>
      ${compare ? `<span class="context__value" data-tone="expected">${escapeHtml(String(expected))}${escapeHtml(unit)}</span>
        <span class="context__label">expected</span>` : ''}
      ${compare && delta !== null ? `<span class="context__delta">${delta > 0 ? '+' : '−'}${Math.abs(delta)}${escapeHtml(unit)}</span>` : ''}
    </div>
    <span class="lens__status" data-status="${compare ? (delta === 0 ? 'ok' : 'mismatch') : 'measured'}">${escapeHtml(status)}</span>
  </div>`;
}

/** verify — the recorded counterfactual and its scope, nothing else. */
function renderVerification(cause) {
  const counterfactual = cause?.counterfactual;
  if (!counterfactual?.attempted) {
    return `<p class="context__empty">No counterfactual was attempted for this cause in this run, so nothing is verified.</p>`;
  }
  const grouped = (cause.affected?.length ?? 0) > 1;
  const declaration = cause.declaration;
  const where = declaration
    ? (declaration.line === null
      ? `${escapeHtml(declaration.file)} · inline style`
      : `${escapeHtml(declaration.file)}:${declaration.line}:${declaration.column}`)
    : '';
  return `${renderProof(cause, grouped)}
    ${declaration ? `<p class="context__decl"><code>${escapeHtml(declaration.text)}</code><span>${where}${declaration.selector ? ` · ${escapeHtml(declaration.selector)}` : ''}</span></p>` : ''}`;
}

/** continue — the completed inspection summary. */
function renderCompletion() {
  const finding = currentFinding();
  if (!finding) return `<p class="context__empty">No recorded finding to summarise.</p>`;
  const measured = finding.actual?.value ?? finding.actual;
  const expected = finding.expected?.value ?? finding.expected;
  const unit = finding.actual?.unit === 'px' ? ' px' : '';
  const delta = typeof finding.delta === 'number' ? finding.delta : null;
  const history = state.history.length
    ? `<ul class="context__history">${state.history.map(entry => `
        <li data-status="${escapeHtml(entry.status)}">${escapeHtml(entry.component ?? '')} · ${escapeHtml(entry.property)}</li>`).join('')}</ul>`
    : '';
  return `<div class="context__verdict">
      <span class="context__value">${escapeHtml(String(measured))}${escapeHtml(unit)}</span>
      <span class="context__label">measured</span>
      <span class="context__value" data-tone="expected">${escapeHtml(String(expected))}${escapeHtml(unit)}</span>
      <span class="context__label">expected</span>
      ${delta === null ? '' : `<span class="context__delta">${delta > 0 ? '+' : '−'}${Math.abs(delta)}${escapeHtml(unit)}</span>`}
    </div>
    <p class="context__note">Added to the inspection history. The cause is recorded against this
      finding, not inferred from the cascade.</p>
    ${history}`;
}

/**
 * Inspection Lens.
 *
 * The measurement surface of a guided beat: it states the recorded value(s) and draws the
 * corner curve derived from them. It is mounted in the contextual inspector (`#lens-slot`),
 * never over the stage — the reserved region is subtracted from the camera frame before framing,
 * so the Lens cannot cover the element it describes, and a placement heuristic cannot be wrong.
 *
 * It never replaces the screenshot: it is a *derived illustration*, drawn at a scale shared by
 * both curves, and the caption says so.
 *
 * Two states, deliberately different:
 *   measure — the measured curve only, the measured value only.
 *   compare — measured curve vs expected curve at one shared scale, both values, the signed
 *             deviation, and an explicit mismatch/success status.
 */
const LENS_BOX = 120;            // viewBox edge, square
const LENS_INSET = 10;          // frame margin so a 2.5px stroke is never clipped
const LENS_SCALE_MAX = 10;      // ceiling, so a sub-pixel radius is not magnified absurdly

/**
 * Guided beats never magnify the capture beyond 1 screen px per captured CSS px.
 *
 * The evidence is recorded at DPR 1, so drawing it at ~2× (the 4.1.2 behaviour) interpolates
 * pixels and adds softness without adding information. The Lens is the surface allowed to
 * magnify, and it is labelled as a derived illustration.
 */
const GUIDED_MAX_SCALE = 1;

/**
 * One scale for every curve in this Lens, so two radii are actually comparable.
 *
 * The scale is chosen so the largest curve drawn here just fills the frame: the illustration is
 * centred in its box instead of pinned into a corner of mostly empty space, and the two curves
 * of a comparison keep their true ratio to each other.
 */
function lensScale(radii) {
  const largest = Math.max(...radii.map(Number).filter(value => Number.isFinite(value) && value > 0), 0);
  const room = LENS_BOX - LENS_INSET * 2;
  if (!(largest > 0)) return LENS_SCALE_MAX;
  return Math.min(LENS_SCALE_MAX, room / largest);
}

/** A corner arc, inset from the frame and anchored on the corner point. */
function cornerArc(radius, scale) {
  const corner = LENS_BOX - LENS_INSET;
  const room = corner - LENS_INSET;
  const r = Math.max(1, Math.min(room, Math.abs(Number(radius) || 0) * scale));
  return {
    radius: r,
    path: `M ${corner} ${corner - r} A ${r} ${r} 0 0 0 ${corner - r} ${corner}`,
  };
}

function lensSvg(measuredArc, expectedArc) {
  const corner = LENS_BOX - LENS_INSET;
  const axes = `<line class="lens__axis" x1="${LENS_INSET}" y1="${corner}" x2="${LENS_BOX}" y2="${corner}"/>
    <line class="lens__axis" x1="${corner}" y1="${LENS_INSET}" x2="${corner}" y2="${LENS_BOX}"/>`;
  const label = expectedArc
    ? 'Measured and expected corner curves at one shared scale'
    : 'Measured corner curve, drawn to scale';
  return `<svg class="lens__art" viewBox="0 0 ${LENS_BOX} ${LENS_BOX}" role="img"
      aria-label="${label}">
    ${axes}
    ${expectedArc ? `<path class="lens__arc lens__arc--expected" d="${expectedArc.path}"/>` : ''}
    <path class="lens__arc lens__arc--measured" d="${measuredArc.path}"/>
  </svg>`;
}

function renderLens() {
  const host = nodes['inspection-lens'];
  if (!host) return;
  const finding = currentFinding();
  const beat = contextBeat();
  const kind = beat?.kind ?? null;
  const lensKinds = ['measure', 'compare'];
  if (!finding || !lensKinds.includes(kind) || !lensApplies(finding)) {
    host.hidden = true;
    // A hidden surface must not keep stale evidence in the DOM.
    host.replaceChildren();
    delete host.dataset.state;
    delete host.dataset.status;
    if (nodes['lens-slot']) nodes['lens-slot'].hidden = true;
    return;
  }
  const viewport = activeViewport();
  const element = viewport?.elements.get(finding.selector);
  if (!element?.rect) {
    host.hidden = true;
    host.replaceChildren();
    delete host.dataset.state;
    delete host.dataset.status;
    if (nodes['lens-slot']) nodes['lens-slot'].hidden = true;
    return;
  }
  if (nodes['lens-slot']) nodes['lens-slot'].hidden = false;

  const measured = Number(finding.actual?.value);
  const expected = Number(finding.expected?.value ?? finding.expected);
  const unit = finding.actual?.unit ?? 'px';
  const delta = Number.isFinite(measured) && Number.isFinite(expected) ? measured - expected : null;
  const showCompare = kind === 'compare';

  // Both curves are drawn on the same scale, chosen once for this Lens.
  const scale = lensScale(showCompare ? [measured, expected] : [measured]);
  const measuredArc = cornerArc(Number.isFinite(measured) ? measured : 0, scale);
  const expectedArc = showCompare && Number.isFinite(expected) ? cornerArc(expected, scale) : null;

  const values = `
    <div class="lens__row"><span>measured</span><b data-tone="measured">${escapeHtml(String(measured))} ${escapeHtml(unit)}</b></div>
    ${showCompare ? `<div class="lens__row"><span>expected</span><b data-tone="expected">${escapeHtml(String(expected))} ${escapeHtml(unit)}</b></div>` : ''}`;

  const status = showCompare && delta !== null
    ? `<span class="lens__status" data-status="${delta === 0 ? 'ok' : 'mismatch'}">${
      delta === 0 ? 'matches the rule' : `mismatch ${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${escapeHtml(unit)}`}</span>`
    : `<span class="lens__status" data-status="measured">measured — rule not compared yet</span>`;

  const caption = showCompare
    ? 'Illustration derived from the CSS values — not a screenshot of a corrected page.'
    : 'Measured corner, drawn to scale from the recorded value.';

  host.hidden = false;
  host.dataset.state = kind;
  host.dataset.status = delta !== null && delta !== 0 ? 'mismatch' : 'ok';
  // The verdict leads, the illustration supports it, the caption says what the drawing is. The
  // measured value is neutral until the rule has actually been compared against it.
  host.innerHTML = `
    <div class="lens__head">
      <span class="lens__title">Inspection Lens</span>
      ${status}
    </div>
    <div class="lens__body">
      ${lensSvg(measuredArc, expectedArc)}
      <div class="lens__values" data-state="${showCompare ? 'compared' : 'uncompared'}">${values}</div>
    </div>
    <p class="lens__caption">${escapeHtml(caption)}</p>`;
}

function renderStage() {
  buildDevices();
  layoutDevices();
  const hasPage = [...state.model.viewports.values()].some(entry => entry.screenshots.has('viewport'));
  nodes['stage-empty'].hidden = hasPage;
  renderStageHead();
  renderCaption();
  renderNote();
}

function renderStageHead() {
  const viewport = activeViewport();
  if (!viewport) {
    nodes['stage-id'].textContent = 'NO AUDIT';
    nodes['stage-sub'].textContent = 'Nothing has been inspected yet';
    return;
  }
  nodes['stage-id'].textContent = `${viewport.label} · ${viewport.width}×${viewport.height}`;
  const shots = viewport.screenshots.size;
  nodes['stage-sub'].textContent = shots
    ? `${viewport.elements.size} elements · ${viewport.checks.size} checks · ${shots} capture${shots === 1 ? '' : 's'}`
    : 'capturing…';
}

function renderCaption() {
  const viewport = activeViewport();
  const key = state.selectedKey;
  const element = elementOf(viewport, key);
  if (!viewport || !element) {
    nodes.caption.innerHTML = state.model.order.length
      ? '<span>Click an element on the page to inspect it.</span>'
      : '';
    return;
  }
  const check = state.selectedProperty ? checkOf(viewport, key, state.selectedProperty) : null;
  const parts = [
    `<span><b>${escapeHtml(element.component ?? 'element')}</b> ${escapeHtml(element.selector)}</span>`,
  ];
  // During a guided beat the contextual inspector owns the numbers, so the stage caption names
  // only the subject — unless the panel is not rendered at all (a narrow window hides it), in
  // which case the stage is the only place the measurement can be stated. One readout, wherever
  // it fits, and never a value a later beat is supposed to reveal first.
  if (check && (!inJourney() || !inspectorRendered())) {
    const kind = state.beats?.[state.beat]?.kind ?? null;
    const compared = !kind || ['compare', 'diagnose', 'verify', 'continue'].includes(kind);
    parts.push(`<span>measured <b>${escapeHtml(formatValue(check.actual?.value, check.unit))}</b></span>`);
    if (compared) {
      parts.push(`<span>${escapeHtml(check.property)} expected <b>${escapeHtml(formatValue(check.expected?.value ?? check.expected, check.unit))}</b></span>`);
    }
  }
  nodes.caption.innerHTML = parts.join('<span>·</span>');
}

/** Whether the contextual inspector is actually laid out (it is display:none below 860 px). */
function inspectorRendered() {
  const drawer = nodes.diagnosis;
  if (!drawer) return false;
  return getComputedStyle(drawer).display !== 'none';
}

function renderNote() {
  if (state.problem) {
    nodes['stage-note'].hidden = false;
    nodes['stage-note'].dataset.kind = 'error';
    nodes['stage-note'].textContent = state.problem;
  } else {
    nodes['stage-note'].hidden = true;
  }
}

// ------------------------------------------------------------------ overlays

/** Draw every annotation in window coordinates, so they cannot drift from the evidence. */
function renderOverlays(viewportId) {
  const rig = rigFor(viewportId);
  const entry = state.model.viewports.get(viewportId);
  if (!rig || !entry) return;
  const camera = cameraFor(viewportId);
  const layer = rig.annotations;
  layer.innerHTML = '';

  // observe and acquire are defined as overlay-free: the page is the only thing on screen.
  if (!state.showOverlay) return;

  // One element is the subject. Everything else is context the user can reveal.
  const selectedKey = state.activeViewportId === viewportId ? state.selectedKey : null;
  const element = selectedKey ? entry.elements.get(selectedKey) : null;
  if (!element?.rect) return;

  const check = state.selectedProperty ? checkOf(entry, selectedKey, state.selectedProperty) : null;
  const box = camera.projectRect(element.rect);

  const node = document.createElement('div');
  node.className = 'anno-box is-selected';
  node.dataset.key = element.selector;
  node.dataset.status = check?.status ?? 'pending';
  node.dataset.kind = 'bounds';
  Object.assign(node.style, {
    left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
  });
  node.addEventListener('pointerdown', (event) => event.stopPropagation());
  layer.append(node);

  if (!check) return;

  const showExpected = disclosingExpected();

  // Expected geometry, drawn apart from the measured element and labelled as an expectation.
  // Withheld until the compare beat: a size or a colour is as much a rule as a radius is.
  const expectedBox = showExpected ? expectedRect(element, check) : null;
  if (expectedBox) {
    const ghost = camera.projectRect(expectedBox);
    const expected = document.createElement('div');
    expected.className = 'anno-expected';
    Object.assign(expected.style, {
      left: `${ghost.left}px`, top: `${ghost.top}px`,
      width: `${ghost.width}px`, height: `${ghost.height}px`,
    });
    layer.append(expected);
  }

  drawPropertyVisualisation(layer, camera, element, check, { showExpected });
}

/**
 * Whether the expected value may be drawn on the evidence yet.
 *
 * The rule is not revealed before the compare beat. In manual inspection (`state.beats` is
 * null) there is no beat sequence to protect, so the expectation is shown with the selection.
 */
function disclosingExpected() {
  // Manual inspection — including the state left behind after a seek or a stopped journey — shows
  // the rule with the selection. Only a live guided beat has a disclosure order to protect.
  if (!inJourney()) return true;
  const kind = state.beats[state.beat]?.kind ?? null;
  return ['compare', 'diagnose', 'verify', 'continue'].includes(kind);
}

function expectedRect(element, check) {
  const value = check.expected?.value ?? check.expected;
  if (typeof value !== 'number') return null;
  const rect = { ...element.rect };
  const source = check.source ?? 'rendered';
  if (source !== 'rendered') return null;
  if (check.property === 'height') rect.height = value;
  else if (check.property === 'width') rect.width = value;
  else if (check.property === 'padding-top') rect.height += value - (check.actual?.value ?? value);
  else return null;
  return rect;
}

/** Draw a dashed leader from a label to the geometry it describes. */
function leaderLine(layer, from, to, status) {
  let svg = layer.querySelector('svg.anno-leaders');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'anno-leaders');
    layer.prepend(svg);
  }
  svg.dataset.status = status ?? 'pending';
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line.setAttribute('x1', String(Math.round(from.x)));
  line.setAttribute('y1', String(Math.round(from.y)));
  line.setAttribute('x2', String(Math.round(to.x)));
  line.setAttribute('y2', String(Math.round(to.y)));
  svg.append(line);
}

function addLabel(layer, point, text, status, anchor = point) {
  const label = document.createElement('div');
  label.className = 'anno-label';
  label.dataset.status = status ?? 'pending';
  label.textContent = text;
  label.style.left = `${point.x}px`;
  label.style.top = `${point.y}px`;
  label.style.visibility = 'hidden';
  layer.append(label);

  // Clamp inside the window using layer-local units. (getBoundingClientRect would mix the
  // viewport coordinate space with the layer's own — the bug that flung labels off target.)
  const hostWidth = layer.clientWidth || layer.offsetWidth;
  const hostHeight = layer.clientHeight || layer.offsetHeight;
  const margin = 6;
  const halfWidth = label.offsetWidth / 2;
  const halfHeight = label.offsetHeight / 2;
  const left = Math.max(margin + halfWidth, Math.min(hostWidth - margin - halfWidth, point.x));
  const top = Math.max(margin + halfHeight, Math.min(hostHeight - margin - halfHeight, point.y));
  label.style.left = `${left}px`;
  label.style.top = `${top}px`;
  label.style.visibility = '';
  if (Math.hypot(left - point.x, top - point.y) > 18 || Math.hypot(left - anchor.x, top - anchor.y) > 64) {
    leaderLine(layer, { x: left, y: top }, anchor, status);
  }
  return label;
}

function drawPropertyVisualisation(layer, camera, element, check, { showExpected = true } = {}) {
  const rect = element.rect;
  const box = camera.projectRect(rect);
  const status = check.status;
  const value = formatValue(check.actual?.value, check.unit);
  const property = check.property;

  if (property === 'width' || property === 'height') {
    const horizontal = property === 'width';
    const bracket = document.createElement('div');
    bracket.className = `anno-bracket${status === 'fail' ? ' anno-bracket--fail' : status === 'pass' ? ' anno-bracket--pass' : ''}`;
    Object.assign(bracket.style, horizontal
      ? { left: `${box.left}px`, top: `${box.top + box.height + 12}px`, width: `${box.width}px`, height: '1.5px' }
      : { left: `${box.left + box.width + 12}px`, top: `${box.top}px`, width: '1.5px', height: `${box.height}px` });
    layer.append(bracket);
    addLabel(layer,
      horizontal ? { x: box.left + box.width / 2, y: box.top + box.height + 30 }
        : { x: box.left + box.width + 36, y: box.top + box.height / 2 },
      `${property} ${value}`, status);
    return;
  }

  if (property.startsWith('padding')) {
    const side = property.split('-')[1];
    const region = document.createElement('div');
    region.className = `anno-region${status === 'fail' ? ' anno-region--fail' : ''}`;
    const thickness = Math.max(3, Math.min(24, Number(check.actual?.value) || 8));
    const style = {
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    };
    if (side === 'left') Object.assign(style, { width: `${Math.max(2, box.width * (thickness / Math.max(rect.width, 1)))}px` });
    if (side === 'right') Object.assign(style, { left: `${box.left + box.width - Math.max(2, box.width * (thickness / Math.max(rect.width, 1)))}px`, width: `${Math.max(2, box.width * (thickness / Math.max(rect.width, 1)))}px` });
    if (side === 'top') Object.assign(style, { height: `${Math.max(2, box.height * (thickness / Math.max(rect.height, 1)))}px` });
    if (side === 'bottom') Object.assign(style, { top: `${box.top + box.height - Math.max(2, box.height * (thickness / Math.max(rect.height, 1)))}px`, height: `${Math.max(2, box.height * (thickness / Math.max(rect.height, 1)))}px` });
    Object.assign(region.style, style);
    layer.append(region);
    addLabel(layer, { x: box.left + box.width / 2, y: box.top - 12 }, `${property} ${value}`, status);
    return;
  }

  if (property === 'margin-top' || property === 'margin-bottom' || property === 'margin-left' || property === 'margin-right') {
    const side = property.split('-')[1];
    const region = document.createElement('div');
    region.className = 'anno-region anno-region--margin';
    const thickness = Math.max(2, Math.min(20, Number(check.actual?.value) || 0));
    const style = { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` };
    if (side === 'top') Object.assign(style, { height: `${thickness}px`, top: `${box.top - thickness}px` });
    if (side === 'bottom') Object.assign(style, { top: `${box.top + box.height}px`, height: `${thickness}px` });
    if (side === 'left') Object.assign(style, { width: `${thickness}px`, left: `${box.left - thickness}px` });
    if (side === 'right') Object.assign(style, { left: `${box.left + box.width}px`, width: `${thickness}px` });
    Object.assign(region.style, style);
    layer.append(region);
    addLabel(layer, { x: box.left + box.width / 2, y: box.top + box.height + 34 }, `${property} ${value}`, status);
    return;
  }

  if (property.includes('radius')) {
    const radius = Number(check.actual?.value) || 0;
    const expectedRadius = Number(check.expected?.value ?? check.expected) || 0;
    const size = Math.max(12, radius * 2 * camera.scale);
    // The measured corner curve, drawn at the measured radius.
    const arc = document.createElement('div');
    // A measurement is not a verdict: until the comparison has been presented the curve is
    // drawn in the neutral accent, and only then in the failure colour.
    arc.className = status === 'fail' && showExpected ? 'anno-arc anno-arc--fail' : 'anno-arc';
    Object.assign(arc.style, {
      left: `${box.left}px`, top: `${box.top}px`, width: `${size}px`, height: `${size}px`,
    });
    layer.append(arc);
    // The expected curve, drawn as an explicitly labelled illustration — never a screenshot.
    // It is withheld until the compare beat has revealed the rule.
    if (showExpected && status === 'fail' && expectedRadius > 0) {
      const expected = document.createElement('div');
      expected.className = 'anno-arc anno-arc--expected';
      const expectedSize = Math.max(12, expectedRadius * 2 * camera.scale);
      Object.assign(expected.style, {
        left: `${box.left}px`, top: `${box.top}px`,
        width: `${expectedSize}px`, height: `${expectedSize}px`,
      });
      layer.append(expected);
    }
    addLabel(
      layer,
      { x: box.left + size * 0.7, y: box.top - 18 },
      `${value} measured`,
      status,
      { x: box.left, y: box.top },
    );
    return;
  }

  if (property === 'border-top-width' || property === 'border-left-width') {
    const edge = document.createElement('div');
    edge.className = `anno-edge${status === 'fail' ? ' anno-edge--fail' : ''}`;
    Object.assign(edge.style, property === 'border-top-width'
      ? { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: '2px' }
      : { left: `${box.left}px`, top: `${box.top}px`, width: '2px', height: `${box.height}px` });
    layer.append(edge);
    addLabel(layer, { x: box.left + box.width / 2, y: box.top - 14 }, `${property} ${value}`, status);
    return;
  }

  if (property === 'color' || property === 'background-color') {
    const swatch = document.createElement('div');
    swatch.className = 'anno-swatch';
    const measured = String(check.actual?.value ?? 'transparent');
    const expected = String(check.expected?.value ?? check.expected ?? '');
    const disclose = showExpected && status === 'fail';
    swatch.innerHTML = `<i style="background:${escapeHtml(measured)}"></i>
      <span>${escapeHtml(measured)}</span>
      ${disclose ? `<i style="background:${escapeHtml(expected)};opacity:.6"></i><span style="color:#c6f7dd">${escapeHtml(expected)}</span>` : ''}`;
    Object.assign(swatch.style, {
      left: `${Math.max(6, Math.min(camera.windowWidth - 190, box.left))}px`,
      top: `${Math.max(6, Math.min(camera.windowHeight - 40, box.top - 38))}px`,
    });
    layer.append(swatch);
    return;
  }

  if (property === 'font-size' || property === 'line-height' || property === 'font-weight') {
    const guide = document.createElement('div');
    guide.className = 'anno-guide';
    Object.assign(guide.style, {
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
    });
    layer.append(guide);
    addLabel(layer, { x: box.left + 10, y: box.top - 12 }, `${property} ${value}`, status);
    return;
  }

  addLabel(layer, { x: box.left + box.width / 2, y: box.top - 12 }, `${property} ${value}`, status);
}

// ------------------------------------------------------------------ rail

function selectTab(tab) {
  state.tab = tab;
  for (const button of document.querySelectorAll('.rail__tabs button')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  }
  for (const panel of document.querySelectorAll('.rail__panel')) {
    panel.hidden = panel.dataset.panel !== tab;
  }
}

function renderFindings() {
  const viewport = activeViewport();
  const findings = state.model.order.flatMap((id) => {
    const entry = state.model.viewports.get(id);
    return (entry.findings ?? []).map((finding) => {
      const element = entry.elements.get(finding.selector);
      return {
        ...finding,
        component: finding.component ?? element?.component ?? finding.componentId,
        viewportId: id,
        entry,
      };
    });
  });
  if (!findings.length) {
    const hasRun = state.events.some(event => event.type === 'run.started');
    nodes['finding-list'].innerHTML = hasRun
      ? '<p class="empty">No findings — every inspected property matches its confirmed rule.</p>'
      : '<p class="empty">No run yet.</p>';
    return;
  }
  nodes['finding-list'].innerHTML = '';
  for (const finding of findings) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'finding-row';
    button.dataset.vp = finding.viewportId;
    button.dataset.key = finding.selector;
    button.dataset.property = finding.property;
    button.setAttribute('aria-current', String(
      finding.viewportId === viewport?.id && finding.selector === state.selectedKey
      && finding.property === state.selectedProperty,
    ));
    const delta = typeof finding.delta === 'number'
      ? `${finding.delta > 0 ? '+' : '−'}${Math.abs(finding.delta)}`
      : '';
    button.innerHTML = `<span class="finding-row__vp">${escapeHtml(finding.entry.label ?? finding.viewportId)}</span>
      <span class="finding-row__sel">${escapeHtml(finding.component ?? '')} · ${escapeHtml(finding.selector ?? '')} · ${escapeHtml(finding.property ?? '')}</span>
      <span class="finding-row__delta">${escapeHtml(delta)}</span>`;
    button.addEventListener('click', () => {
      state.selectedKey = finding.selector;
      state.selectedProperty = finding.property;
      state.activeViewportId = finding.viewportId;
      state.focusKey = finding.selector;
      activateFinding(finding, finding.viewportId);
      state.autoFollow = false;
      state.stepFocus = false;
      pause();
      openDrawer();
      state.presentation = 'focus';
      seekToFinding(finding.viewportId, finding.selector, finding.property);
      renderAll();
      focusSelection();
    });
    nodes['finding-list'].append(button);
  }
}

function seekToFinding(viewportId, selector, property) {
  for (let index = state.events.length - 1; index >= 0; index--) {
    const event = state.events[index];
    if (event.type !== 'finding.recorded') continue;
    const payload = event.payload ?? {};
    if (payload.selector === selector && payload.property === property
      && (event.viewportId ?? payload.viewportId) === viewportId) {
      state.index = index;
      renderPlayhead();
      return;
    }
  }
}

function renderComponents() {
  const viewport = activeViewport();
  if (!viewport) {
    nodes['component-list'].innerHTML = '<p class="empty">Run an audit to see components.</p>';
    nodes['coverage-statement'].textContent = '';
    return;
  }
  const groups = new Map();
  for (const element of viewport.elements.values()) {
    const key = element.componentId ?? element.component ?? 'unknown';
    if (!groups.has(key)) groups.set(key, { name: element.component, elements: [] });
    groups.get(key).elements.push(element);
  }
  nodes['component-list'].innerHTML = '';
  for (const [id, group] of groups) {
    const checks = group.elements.flatMap(element => propertiesFor(viewport, element.selector));
    const fail = checks.filter(check => check.status === 'fail').length;
    const pass = checks.filter(check => check.status === 'pass').length;
    const other = checks.length - fail - pass;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'component-row';
    button.dataset.component = id;
    button.setAttribute('aria-pressed', String(
      state.selectedKey ? viewport.elements.get(state.selectedKey)?.componentId === id : false,
    ));
    button.innerHTML = `<span class="component-row__name">${escapeHtml(group.name ?? id)}</span>
      <span class="component-row__count">${group.elements.length}${fail ? ` · ${fail} fail` : ''}</span>
      <span class="component-row__bar">
        ${pass ? `<i style="background:var(--pass);flex:${pass}"></i>` : ''}
        ${fail ? `<i style="background:var(--fail);flex:${fail}"></i>` : ''}
        ${other ? `<i style="background:var(--warn);flex:${other}"></i>` : ''}
      </span>`;
    button.addEventListener('click', () => {
      const target = group.elements.find(element => propertiesFor(viewport, element.selector).some(check => check.status === 'fail'))
        ?? group.elements[0];
      if (!target) return;
      const failing = propertiesFor(viewport, target.selector).find(check => check.status === 'fail');
      state.selectedKey = target.selector;
      state.selectedProperty = failing?.property ?? propertiesFor(viewport, target.selector)[0]?.property ?? null;
      state.focusKey = target.selector;
      state.autoFollow = false;
      pause();
      renderAll();
      focusSelection({ zoom: 1.25 });
    });
    nodes['component-list'].append(button);
  }
  nodes['coverage-statement'].textContent = state.report?.coverage?.statement ?? '';
}

function renderChapters() {
  if (!state.events.length) {
    nodes['chapter-list'].innerHTML = '<p class="empty">No recording yet.</p>';
    return;
  }
  const chapters = buildChapters(state.events);
  const current = stepIndexAt(chapters, playhead());
  const limit = 240;
  const shown = chapters.slice(0, limit);
  nodes['chapter-list'].innerHTML = '';
  shown.forEach((chapter, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chapter';
    button.dataset.level = chapter.level;
    button.setAttribute('aria-current', String(index === current));
    button.innerHTML = `<span class="chapter__level">${chapter.level}</span>
      <span class="chapter__label">${escapeHtml(chapter.label)}</span>
      <span class="chapter__count">${chapter.index}</span>`;
    button.addEventListener('click', () => {
      pause();
      seek(chapter.index);
      if (state.mode === 'live') setMode('recorded');
    });
    nodes['chapter-list'].append(button);
  });
  if (chapters.length > limit) {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = `${chapters.length - limit} more chapters — use the timeline for the rest.`;
    nodes['chapter-list'].append(note);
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
  for (const run of state.runs) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'run-item';
    button.dataset.runId = run.runId;
    button.setAttribute('aria-current', String(run.runId === state.runId));
    button.innerHTML = `<span class="run-item__top">
        <span class="run-item__id">${escapeHtml(run.runId.slice(0, 12))}</span>
        <span class="run-item__state" data-s="${escapeHtml(run.state)}">${escapeHtml(run.state)}</span>
      </span>
      <span class="run-item__meta">${escapeHtml(String(run.createdAt ?? '').replace('T', ' ').slice(0, 19))}${
        run.report?.schemaVersion ? ` · report v${escapeHtml(run.report.schemaVersion)}` : ''}</span>`;
    button.addEventListener('click', () => loadRun(run.runId, { recorded: true, openFindings: true }));
    item.append(button);
    nodes['run-list'].append(item);
  }
}

function renderFixtures() {
  nodes['fixture-list'].innerHTML = '';
  for (const fixture of state.fixtures) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fixture';
    button.setAttribute('aria-pressed', String(state.selectedFixture === fixture.id));
    button.innerHTML = `<span class="fixture__label">${escapeHtml(fixture.label)}</span>
      <span class="fixture__badge">${escapeHtml(fixture.catalog ? 'catalog' : 'single rule')}</span>
      <span class="fixture__note">${escapeHtml(fixture.note ?? '')}</span>`;
    button.addEventListener('click', () => {
      state.selectedFixture = fixture.id;
      applyPresets(fixture);
      renderFixtures();
      renderViewportConfig();
    });
    nodes['fixture-list'].append(button);
  }
}

function applyPresets(fixture) {
  const presets = fixture.viewportPresets?.length ? fixture.viewportPresets : state.presets;
  const previous = new Map(state.viewports.map(viewport => [viewport.id, viewport]));
  state.viewports = presets.map((preset) => {
    const prior = previous.get(preset.id);
    return {
      id: preset.id,
      label: preset.label,
      width: prior?.width ?? preset.width,
      height: prior?.height ?? preset.height,
      on: prior ? prior.on : preset.on !== false,
    };
  });
}

function renderViewportConfig() {
  nodes['viewport-config'].innerHTML = '';
  for (const viewport of state.viewports) {
    const row = document.createElement('label');
    row.className = 'viewport-row';
    row.dataset.on = String(viewport.on);
    row.innerHTML = `<input type="checkbox" ${viewport.on ? 'checked' : ''} aria-label="${escapeHtml(viewport.label)}">
      <span class="viewport-row__label">${escapeHtml(viewport.label)}</span>
      <span class="viewport-row__size">
        <input type="number" value="${viewport.width}" min="320" max="2400" aria-label="${escapeHtml(viewport.label)} width">×
        <input type="number" value="${viewport.height}" min="480" max="2400" aria-label="${escapeHtml(viewport.label)} height">
      </span>`;
    const [check, width, height] = row.querySelectorAll('input');
    check.addEventListener('change', () => {
      viewport.on = check.checked;
      row.dataset.on = String(viewport.on);
      renderRunButton();
    });
    width.addEventListener('input', () => { viewport.width = Number(width.value) || viewport.width; });
    height.addEventListener('input', () => { viewport.height = Number(height.value) || viewport.height; });
    nodes['viewport-config'].append(row);
  }
  renderRunButton();
}

function renderRunButton() {
  const chosen = state.viewports.filter(viewport => viewport.on);
  nodes['btn-run'].disabled = !state.selectedFixture || chosen.length === 0 || state.mode === 'live';
  nodes['run-hint'].textContent = chosen.length
    ? `${chosen.length} viewport${chosen.length === 1 ? '' : 's'} · real Chromium rendering`
    : 'Select at least one viewport.';
}

function renderViewportChips() {
  if (!state.model.order.length) { nodes['viewport-progress'].innerHTML = ''; return; }
  nodes['viewport-progress'].innerHTML = '';
  for (const id of state.model.order) {
    const entry = state.model.viewports.get(id);
    const checks = [...entry.checks.values()];
    const fail = checks.filter(check => check.status === 'fail').length;
    const done = entry.status === 'done';
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'vp-chip';
    chip.dataset.viewport = id;
    chip.dataset.state = entry.status === 'running' ? 'loading' : done ? 'done' : entry.status === 'pending' ? 'pending' : entry.status;
    chip.dataset.active = String(id === state.activeViewportId);
    chip.innerHTML = `<span class="vp-chip__name">${escapeHtml(entry.label)}</span>
      <span class="vp-chip__size">${entry.width}×${entry.height}</span>
      <span class="vp-chip__bar"><i style="width:${done ? 100 : entry.screenshots.size ? 60 : 12}%"></i></span>
      <span class="vp-chip__counts">${checks.length} checks${fail ? ` · ${fail} fail` : ''}</span>`;
    chip.addEventListener('click', () => {
      state.activeViewportId = id;
      state.autoFollow = false;
      renderAll();
      if (state.view === 'focus') focusSelection({ zoom: 1.15 });
    });
    nodes['viewport-progress'].append(chip);
  }
}

// ------------------------------------------------------------------ inspector

function causeForSelected() {
  const causes = state.report?.causes ?? [];
  if (!state.selectedKey || !state.selectedProperty) return null;
  const element = elementOf(activeViewport(), state.selectedKey);
  const elementKey = element?.key ?? null;
  return causes.find(cause => cause.affected?.some(affected =>
    affected.viewportId === state.activeViewportId
    && (affected.elementKey === elementKey || affected.selector === state.selectedKey)
    && affected.property === state.selectedProperty)) ?? null;
}

function renderInspector() {
  // A guided beat owns the panel: one contextual surface, and the full report out of the way.
  const beat = contextBeat();
  nodes.context.hidden = !beat;
  nodes.inspector.hidden = Boolean(beat);
  if (beat) {
    // The panel shows one surface at a time. The report is cleared rather than left behind the
    // contextual region: a hidden surface must never hold stale evidence.
    nodes.inspector.dataset.beat = beat.kind;
    renderContextHead(beat);
    safeSurface('context', () => renderContextBody(beat));
    try { nodes.inspector.replaceChildren(); } catch { /* the region is what matters */ }
    return;
  }
  // observe and acquire have no contextual surface — the panel stays closed. If the reader opens
  // it anyway it must not fall back to the full report, which names the expected value and the
  // cause several beats early. It shows the subject and nothing else.
  if (inJourney()) {
    nodes.context.hidden = false;
    nodes.inspector.hidden = true;
    nodes.inspector.dataset.beat = '';
    try { nodes.inspector.replaceChildren(); } catch { /* nothing to keep */ }
    nodes['drawer-surface'].textContent = 'Inspecting';
    nodes['context-step'].textContent = `${state.beat + 1} / ${state.beats.length}`;
    delete nodes.context.dataset.beat;
    const finding = currentFinding();
    const element = finding ? activeViewport()?.elements.get(finding.selector) : null;
    nodes['context-subject'].innerHTML = finding
      ? `<b>${escapeHtml(element?.component ?? finding.component ?? 'Element')}</b>
         <span class="context__selector">${escapeHtml(finding.selector)}</span>`
      : '';
    nodes['context-body'].replaceChildren();
    return;
  }
  nodes['drawer-surface'].textContent = 'Selection';

  const viewport = activeViewport();
  const key = state.selectedKey;
  const element = elementOf(viewport, key);
  if (!viewport || !element) {
    nodes.inspector.innerHTML = '<p class="empty">Select a finding, a component, or an element on the stage.</p>';
    return;
  }
  const checks = propertiesFor(viewport, element.selector);
  const selected = state.selectedProperty
    ? checks.find(check => check.property === state.selectedProperty)
    : checks.find(check => check.status === 'fail') ?? checks[0];
  if (selected && !state.selectedProperty) state.selectedProperty = selected.property;
  const status = selected?.status ?? 'pending';
  const cause = causeForSelected();
  const elementChecks = checks.filter(check => check.status === 'fail');

  // While the director walks the steps, the inspector shows only what that step needs.
  // Manual browsing (clicking a finding) shows the full report, in reading order.
  const step = state.stepFocus ? state.steps[currentStepIndex()] : null;
  const showMeasure = !step || ['measure', 'compare', 'diagnose', 'verify', 'focus'].includes(step.kind);
  const showCompare = !step || step.kind === 'compare';
  const showCause = !step || ['diagnose', 'verify'].includes(step.kind);
  const showEvidence = !step || step.kind === 'verify';

  const propertiesTable = `
    <table class="prop-table">
      <thead><tr><th>Property</th><th style="text-align:right">Expected</th><th style="text-align:right">Measured</th><th>Rule</th></tr></thead>
      <tbody>
        ${checks.map((check) => `
          <tr data-property="${escapeHtml(check.property)}" aria-selected="${String(check === selected)}">
            <td class="name">${escapeHtml(check.property)}</td>
            <td class="num">${escapeHtml(formatValue(check.expected?.value ?? check.expected, check.unit))}</td>
            <td class="num" data-status="${escapeHtml(check.status)}">${escapeHtml(formatValue(check.actual?.value, check.unit))}</td>
            <td><span class="scope-badge" data-scope="${escapeHtml(check.scope ?? 'base')}">${escapeHtml(check.scope ?? 'base')}</span></td>
          </tr>`).join('')}
      </tbody>
    </table>`;

  nodes.inspector.dataset.step = step?.kind ?? '';
  nodes.inspector.dataset.beat = state.beats?.[state.beat]?.kind ?? '';
  nodes.inspector.innerHTML = `
    <div class="insp-head">
      <div>
        <div class="insp-title">${escapeHtml(element.component ?? 'Element')}</div>
        <div class="insp-sub">${escapeHtml(element.selector)}</div>
        <div class="insp-meta">${escapeHtml([element.variant, element.size].filter(Boolean).join(' · '))}</div>
      </div>
      <span class="pill" data-status="${escapeHtml(status)}">${escapeHtml(status)}</span>
    </div>

    ${element.identity?.ambiguous ? '<p class="hint">This element shares its identity with another, so it is reported ambiguous rather than as a defect.</p>' : ''}
    ${element.classification?.ambiguous ? `<p class="hint">Its variant is ambiguous (${escapeHtml(element.classification.reason ?? 'conflicting sources')}): the attribute and the class disagree, so no rule is applied.</p>` : ''}

    ${showMeasure ? propertiesTable : ''}
    ${showCompare ? renderCrossViewport(element, selected) : ''}
    ${showCause ? renderCause(cause, selected) : ''}
    ${showEvidence ? renderEvidence(viewport, element, selected) : ''}
    ${step ? `<details class="insp-more"><summary>Full report for this element</summary>
      <div class="insp-more__body">
        ${propertiesTable}
        ${renderCrossViewport(element, selected)}
        ${renderCause(cause, selected)}
        ${renderEvidence(viewport, element, selected)}
      </div></details>` : ''}
  `;

  for (const row of nodes.inspector.querySelectorAll('tr[data-property]')) {
    row.addEventListener('click', () => {
      state.selectedProperty = row.dataset.property;
      renderAll();
    });
  }
  for (const button of nodes.inspector.querySelectorAll('.cause__affected button')) {
    button.addEventListener('click', () => {
      const targetViewport = state.model.viewports.get(button.dataset.cfp);
      const selector = button.dataset.cfsel
        || selectorForElementKey(targetViewport, button.dataset.cfk);
      state.selectedKey = selector ?? state.selectedKey;
      state.selectedProperty = button.dataset.cfprop;
      state.activeViewportId = button.dataset.cfp;
      state.focusKey = selector ?? state.focusKey;
      state.autoFollow = false;
      pause();
      renderAll();
      focusSelection({ zoom: 1.2 });
    });
  }
}

function renderCrossViewport(element, selected) {
  if (!selected) return '';
  const rows = state.model.order.map((id) => {
    const entry = state.model.viewports.get(id);
    const check = checkOf(entry, element.selector, selected.property);
    return `<tr>
      <td class="vp-name">${escapeHtml(entry.label)}</td>
      <td class="vp-size">${entry.width}×${entry.height}</td>
      <td class="vp-value" data-status="${escapeHtml(check?.status ?? 'missing')}">
        ${check ? escapeHtml(formatCell(check.actual?.value, check.unit)) : '—'}</td>
    </tr>`;
  }).join('');
  const values = state.model.order
    .map(id => checkOf(state.model.viewports.get(id), element.selector, selected.property))
    .filter(Boolean)
    .map(check => check.actual?.value);
  const failing = state.model.order.filter((id) => {
    const check = checkOf(state.model.viewports.get(id), element.selector, selected.property);
    return check?.status === 'fail';
  });
  const failingLabels = failing.map(id => state.model.viewports.get(id)?.label ?? id);
  const measured = state.model.order.length;
  let verdict;
  if (!failing.length) verdict = measured > 1 ? 'Passes in every viewport' : 'Passes';
  else if (failing.length === measured) verdict = measured > 1 ? 'Fails in every viewport' : 'Fails';
  else verdict = `Fails in ${failingLabels.join(' and ')} only`;
  return `
    <table class="vp-table">
      <thead><tr><th>Viewport</th><th>Size</th><th style="text-align:right">${escapeHtml(selected.property)}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="consistency"><strong>${escapeHtml(verdict)}</strong></div>`;
}

function renderCause(cause, check, { proof = true } = {}) {
  if (!cause) {
    if (check?.status === 'fail') {
      return `<div class="cause"><div class="cause__head"><span class="cause__kind">no cause claimed</span></div>
        <p class="cause__text">The engine did not confirm a CSS cause for this finding in this run.</p></div>`;
    }
    return '';
  }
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
  const competing = cause.competing ?? [];
  const competingRows = competing.map(entry => `
    <div data-wins="${entry.matches}">
      <span>${escapeHtml(entry.selector)}</span>
      <span>${escapeHtml(entry.text)}</span>
      <span>${entry.line === null ? 'inline' : `:${entry.line}`}</span>
    </div>`).join('');
  const affected = (cause.affected ?? []).map(entry => `
    <button type="button" data-cfp="${escapeHtml(entry.viewportId)}" data-cfk="${escapeHtml(entry.elementKey)}" data-cfsel="${escapeHtml(selectorForElementKey(state.model.viewports.get(entry.viewportId), entry.elementKey) ?? '')}" data-cfprop="${escapeHtml(entry.property)}" data-cffid="${escapeHtml(entry.findingId)}">
      <span class="cause__vp">${escapeHtml(state.model.viewports.get(entry.viewportId)?.label ?? entry.viewportId)}</span>
      <span class="cause__sel">${escapeHtml(entry.selector)}</span>
      <span class="cause__val">${escapeHtml(String(entry.measured))}</span>
    </button>`).join('');
  const grouped = (cause.affected?.length ?? 0) > 1;

  return `<div class="cause">
    <div class="cause__head">
      <span class="cause__kind">${escapeHtml(cause.kind)} · ${escapeHtml(cause.attribution)}</span>
      ${cause.reason ? `<span class="cause__badge">${escapeHtml(cause.reason)}</span>` : ''}
    </div>
    <p class="cause__text">${escapeHtml(cause.explanation)}</p>
    <div class="cause__where"><span class="cause__file">${where}</span>
      <span>${escapeHtml(declaration?.selector ?? '')}</span></div>
    ${declaration ? `<code class="cause__code">${escapeHtml(declaration.text)}</code>` : ''}
    <div class="cause__badges">${badges.join('')}</div>
    ${proof ? renderProof(cause, grouped) : ''}
    ${competing.length > 1 ? `<details><summary>Competing declarations (${competing.length})</summary>
      <div class="cause__competing">${competingRows}</div></details>` : ''}
    ${grouped ? `<details><summary>Affected findings (${cause.affected.length})</summary>
      <div class="cause__affected">${affected}</div></details>` : ''}
  </div>`;
}

function renderProof(cause, grouped) {
  const cf = cause.counterfactual;
  if (!cf) return '';
  if (!cf.attempted) {
    return `<div class="proof"><p class="proof__note">No counterfactual was attempted for this cause in this run.</p></div>`;
  }
  if (!cf.confirmed) {
    return `<div class="proof"><p class="proof__note">Counterfactual not confirmed${
      cf.reason ? ` (${escapeHtml(cf.reason)})` : ''}: changing the declaration did not move the value to the expectation.</p></div>`;
  }
  const first = cause.affected?.[0];
  const representative = first
    ? `${escapeHtml(first.selector)} at ${escapeHtml(state.model.viewports.get(first.viewportId)?.label ?? first.viewportId)}`
    : 'the tested element';
  return `<div class="proof">
    <div class="proof__flow">
      <span class="proof__value" data-tone="before">${escapeHtml(String(cf.before ?? '—'))}</span>
      <span class="proof__arrow">→</span>
      <span class="proof__value" data-tone="after">${escapeHtml(String(cf.after ?? '—'))}</span>
      <span class="cause__badge" data-tone="cf">verified by counterfactual</span>
    </div>
    <p class="proof__note">The engine replaced the declaration with the confirmed value in an isolated
      context and re-measured ${representative}.${grouped
        ? ` That test proves the declaration controls the value; it was run once for ${cause.affected.length} affected findings, not once per element.`
        : ''}</p>
  </div>`;
}

function renderEvidence(viewport, element, check) {
  const path = viewport.screenshots.get(element.selector) ?? viewport.screenshots.get('viewport');
  if (!path) return '';
  return `<div class="evidence">
    <img src="${escapeHtml(screenshotUrl(path))}" alt="Captured evidence for ${escapeHtml(element.selector)}">
    <div class="evidence__row">
      <span>${escapeHtml(path)}</span>
      <a href="${escapeHtml(screenshotUrl(path))}" target="_blank" rel="noreferrer">open</a>
    </div>
    ${check ? `<div class="evidence__row"><span>${escapeHtml(check.ruleId)}</span><span>${escapeHtml(check.actual?.value ?? '')}${escapeHtml(unitSuffix(check.unit))}</span></div>` : ''}
  </div>`;
}

// ------------------------------------------------------------------ chrome

function setMode(mode) {
  state.mode = mode;
  const badge = nodes['mode-badge'];
  badge.dataset.mode = mode;
  badge.textContent = mode.toUpperCase();
  nodes['btn-replay'].disabled = !state.events.length || mode === 'live';
  renderRunButton();
}

function renderMode() {
  const badge = nodes['mode-badge'];
  if (state.playing && state.mode === 'recorded') {
    badge.dataset.mode = 'replay';
    badge.textContent = 'REPLAY';
  } else {
    badge.dataset.mode = state.mode;
    badge.textContent = state.mode.toUpperCase();
  }
}

function renderProgress() {
  // Execution progress is measured in viewports — that is what the run actually does.
  const viewports = state.model.order.map(id => state.model.viewports.get(id));
  const finished = viewports.filter(entry => entry.status === 'done' || entry.status === 'error').length;
  const total = viewports.length;
  const hasEvents = state.events.length > 0;
  nodes['progress'].dataset.state = state.mode === 'live' ? 'indeterminate' : hasEvents ? 'determinate' : 'idle';
  nodes['progress-fill'].style.width = total ? `${Math.round((finished / total) * 100)}%` : '0%';
  if (!total) {
    nodes['progress-label'].textContent = 'idle';
  } else if (state.mode === 'live' && finished < total) {
    nodes['progress-label'].textContent = `${finished} / ${total} viewports`;
  } else if (total) {
    nodes['progress-label'].textContent = `${finished} / ${total} viewports`;
  }
}

function renderTicks() {
  const rail = nodes.rail;
  rail.innerHTML = '';
  if (!state.events.length) return;
  // A scrubber, not a button grid: enough ticks to show the shape of the run, few enough
  // that the strip stays readable and every marker is reachable.
  const limit = 140;
  const stride = Math.max(1, Math.ceil(state.events.length / limit));
  state.events.forEach((event, index) => {
    if (index % stride !== 0 && index !== state.events.length - 1) return;
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'tick';
    tick.dataset.kind = eventKind(event);
    tick.dataset.current = String(index === playhead());
    tick.title = `${index}: ${describe(event)}`;
    tick.setAttribute('aria-label', `Event ${index}: ${describe(event)}`);
    if (event.type === 'finding.recorded') tick.style.height = '24px';
    if (event.type === 'cause.attributed') { tick.style.height = '24px'; tick.style.background = 'var(--signal)'; }
    tick.addEventListener('click', () => { pause(); seek(index); });
    rail.append(tick);
  });
  rail.setAttribute('aria-valuemax', String(state.events.length - 1));
}

function renderPlayhead() {
  const index = playhead();
  nodes['btn-prev'].disabled = index <= 0;
  nodes['btn-next'].disabled = index >= state.events.length - 1;
  nodes['btn-play'].disabled = !state.events.length;
  nodes.rail.setAttribute('aria-valuenow', String(Math.max(0, index)));
  nodes['transport-pos'].textContent = `${Math.max(0, index + 1)} / ${state.events.length}`;
  for (const tick of nodes.rail.children) {
    tick.dataset.current = String(false);
  }
  const ticks = [...nodes.rail.children];
  const ratio = state.events.length > 1 ? index / (state.events.length - 1) : 0;
  const target = ticks[Math.min(ticks.length - 1, Math.round(ratio * (ticks.length - 1)))];
  if (target) {
    target.dataset.current = 'true';
  }
  renderProgress();
  renderMode();
  renderStepRail();
  const event = currentEvent();
  nodes['details-event'].textContent = event ? JSON.stringify(event, null, 2) : '—';
}

function renderStepRail() {
  const rail = nodes['step-rail'];
  const beats = state.beats;
  if (beats && beats.length) {
    rail.innerHTML = '';
    beats.forEach((beat, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'step';
      button.dataset.state = index === state.beat ? 'current' : index < state.beat ? 'done' : 'pending';
      button.dataset.beat = beat.kind;
      button.title = beat.detail || beat.title;
      const number = String(index + 1).padStart(2, '0');
      button.innerHTML = `<span class="step__name">${escapeHtml(number)} · ${escapeHtml(beat.kind)}</span>
        <span class="step__detail">${escapeHtml(beat.title)}</span>`;
      button.addEventListener('click', () => {
        pause();
        goToBeat(index);
      });
      rail.append(button);
    });
    return;
  }
  const current = currentStepIndex();
  const steps = state.steps;
  if (!steps.length) {
    rail.innerHTML = '<p class="empty" style="font-size:10px">No inspection steps yet.</p>';
    return;
  }
  const start = Math.max(0, Math.min(current, steps.length - STEP_KINDS.length - 1));
  const window = steps.slice(start, start + 6);
  rail.innerHTML = '';
  window.forEach((step, offset) => {
    const index = start + offset;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'step';
    button.dataset.state = index === current ? 'current' : index < current ? 'done' : 'pending';
    button.title = `${step.kind} · ${step.label}`;
    button.innerHTML = `<span class="step__name">${escapeHtml(step.kind)}</span>
      <span class="step__detail">${escapeHtml(step.label)}</span>`;
    button.addEventListener('click', () => {
      pause();
      state.autoFollow = true;
      seek(step.index);
      applyStep(step);
    });
    rail.append(button);
  });
}

/** The current beat, named and explained above the stage. */
function renderBanner() {
  const host = nodes['beat-banner'];
  if (!host) return;
  const beats = state.beats;
  const beat = beats?.[state.beat];
  if (!beat) {
    host.hidden = true;
    host.innerHTML = '';
    document.body.dataset.banner = 'off';
    document.body.style.setProperty('--banner-h', '0px');
    return;
  }
  host.hidden = false;
  host.dataset.beat = beat.kind;
  host.innerHTML = `
    <span class="banner__index">${state.beat + 1} / ${beats.length}</span>
    <span class="banner__kind">${escapeHtml(beat.kind)}</span>
    <span class="banner__title">${escapeHtml(beat.title)}</span>
    <span class="banner__detail">${escapeHtml(beat.detail ?? '')}</span>`;
  // Publish the real, laid-out height: the panels below reserve exactly this much and no more.
  // Measured after the content is in the DOM so wrapped text is included.
  document.body.dataset.banner = 'on';
  document.body.style.setProperty('--banner-h', `${Math.round(host.getBoundingClientRect().height)}px`);
}

function renderDetails() {
  nodes['details-panel'].hidden = !state.detailsOpen;
  nodes['btn-details'].setAttribute('aria-expanded', String(state.detailsOpen));
  if (!state.detailsOpen) return;
  const artifacts = state.manifest?.artifacts ?? [];
  if (!artifacts.length) {
    nodes['details-artifacts'].innerHTML = '<p class="empty">No run loaded.</p>';
    return;
  }
  const problems = state.manifest?.problems ?? [];
  nodes['details-artifacts'].innerHTML = artifacts.map(artifact => `
    <div class="artifact" data-bad="${String(problems.some(problem => String(problem).includes(artifact.path)))}">
      <span class="artifact__role">${escapeHtml((artifact.role ?? artifact.kind ?? 'file').slice(0, 14))}</span>
      <span class="artifact__path">${escapeHtml(artifact.path)}</span>
      <span class="artifact__size">${escapeHtml(String(artifact.bytes ?? ''))}</span>
    </div>`).join('') + (problems.length
      ? `<ul class="problems">${problems.map(problem => `<li>${escapeHtml(String(problem))}</li>`).join('')}</ul>`
      : '');
}

function renderAll() {
  reconcileJourney();
  // Evidence first. The stage and the lists are the product; the optional surfaces
  // (readout, lens, banner, history) must never be able to prevent them from rendering.
  renderStage();
  renderFindings();
  renderComponents();
  renderChapters();
  renderViewportChips();
  if (state.ticksFor !== state.events.length) {
    state.ticksFor = state.events.length;
    renderTicks();
  }
  renderInspector();
  renderPlayhead();
  setMode(state.mode);

  // Optional surfaces: isolated so a defect here degrades the explanation, never the evidence.
  // There is no second readout: the contextual inspector (or the Lens inside it) is the one
  // measurement surface, and the stage stays evidence-only.
  safeSurface('lens', renderLens);
  safeSurface('banner', renderBanner);
}

/**
 * Run an optional presentation surface, recording a failure instead of propagating it.
 *
 * The HF01 regression blanked the stage from a layout defect; the same class of failure one
 * level up is a thrown Lens/readout/banner, which would abort renderAll() before the stage is
 * painted. Optional surfaces therefore cannot throw out of the render loop.
 */
function safeSurface(name, render) {
  try {
    render();
  } catch (error) {
    state.surfaceErrors = { ...(state.surfaceErrors ?? {}), [name]: String(error?.message ?? error) };
    // A failed surface must not keep presenting stale content as if it were current.
    const host = { context: 'context-body', lens: 'inspection-lens', banner: 'beat-banner' }[name];
    const node = host ? document.getElementById(host) : null;
    if (node) {
      // Clearing must not go through the same API that just failed: a renderer whose markup
      // step throws would otherwise leave its previous evidence on screen.
      try { node.hidden = true; } catch { /* keep the panel honest, drop the content */ }
      try { node.replaceChildren(); } catch { /* nothing else can be cleared safely */ }
    }
    if (typeof console !== 'undefined') console.error(`[studio] ${name} surface failed`, error);
  }
}

// ------------------------------------------------------------------ runs

async function loadRun(runId, { recorded = false, openFindings = false } = {}) {
  pause();
  state.runId = runId;
  state.events = [];
  state.report = null;
  state.manifest = null;
  state.index = 0;
  state.selectedKey = null;
  state.selectedProperty = null;
  state.focusKey = null;
  state.activeFinding = null;
  state.runState = 'running';
  state.problem = null;
  for (const [id, rig] of rigs) { rig.device.remove(); rigs.delete(id); cameras.delete(id); }
  rebuildModel();

  const [events, report, manifest] = await Promise.all([
    api(`/api/runs/${runId}/events`).catch(() => ({ events: [] })),
    api(`/api/runs/${runId}/report`).catch(() => null),
    api(`/api/runs/${runId}/manifest`).catch(() => null),
  ]);
  state.events = events.events ?? [];
  state.report = report;
  state.manifest = manifest;
  state.runState = manifest?.status === 'completed' ? 'completed' : manifest?.status === 'failed' ? 'failed' : 'running';
  rebuildModel();
  state.index = Math.max(0, state.events.length - 1);
  if (state.events.length && !recorded) {
    applyPlayheadEvent();
  }
  setMode(recorded ? 'recorded' : state.events.length ? 'recorded' : 'live');
  if (!recorded) attachStream(runId);
  else if (openFindings) selectTab('inspect');
  renderAll();
  renderRuns();
}

function attachStream(runId) {
  if (state.stream) state.stream.close();
  state.runState = 'running';
  setMode('live');
  const stream = new EventSource(`/api/runs/${runId}/stream?after=${state.events.length}`);
  state.stream = stream;
  stream.onmessage = (message) => {
    const event = JSON.parse(message.data);
    // A reconnect can replay the tail; never duplicate evidence.
    if (state.events.length && event.seq <= state.events[state.events.length - 1].seq) return;
    state.events.push(event);
    ingest(event, state.model);
    state.steps = buildSteps(state.events);
    if (state.autoFollow) {
      state.index = state.events.length - 1;
      applyPlayheadEvent();
    }
    renderAll();
  };
  stream.addEventListener('end', async (message) => {
    const payload = JSON.parse(message.data);
    stream.close();
    state.stream = null;
    state.runState = payload.state;
    state.problem = payload.problems?.length ? payload.problems.join('; ') : state.problem;
    await refreshReport(runId);
    setMode('recorded');
    selectTab('inspect');
    renderAll();
    const runs = await api('/api/runs').catch(() => ({ runs: [] }));
    state.runs = runs.runs ?? [];
    renderRuns();
  });
  stream.addEventListener('error', () => {
    if (state.stream) state.stream.close();
    state.stream = null;
    if (state.mode === 'live') {
      setMode('recorded');
      refreshReport(runId);
    }
  });
}

async function refreshReport(runId) {
  const [report, manifest] = await Promise.all([
    api(`/api/runs/${runId}/report`).catch(() => null),
    api(`/api/runs/${runId}/manifest`).catch(() => null),
  ]);
  state.report = report;
  state.manifest = manifest;
  if (manifest?.status) state.runState = manifest.status;
  rebuildModel();
  renderAll();
}

async function startRun() {
  const chosen = state.viewports.filter(viewport => viewport.on);
  if (!chosen.length || !state.selectedFixture) return;
  pause();
  nodes['btn-run'].disabled = true;
  state.problem = null;
  try {
    const created = await fetch('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fixture: state.selectedFixture,
        viewports: chosen.map(viewport => ({
          id: viewport.id, label: viewport.label, width: viewport.width, height: viewport.height,
        })),
      }),
    });
    if (!created.ok) throw new Error((await created.json()).error ?? `HTTP ${created.status}`);
    const payload = await created.json();
    state.runId = payload.runId;
    state.events = [];
    state.report = null;
    state.manifest = null;
    state.index = 0;
    state.selectedKey = null;
    state.selectedProperty = null;
    state.focusKey = null;
    for (const [id, rig] of rigs) { rig.device.remove(); rigs.delete(id); cameras.delete(id); }
    rebuildModel();
    attachStream(payload.runId);
    renderAll();
  } catch (error) {
    state.problem = `Could not start the run: ${error.message}`;
    renderNote();
    nodes['btn-run'].disabled = false;
  }
}

async function replayRun() {
  if (!state.events.length) return;
  setMode('replay');
  seek(0);
  play();
}

// ------------------------------------------------------------------ events

function wire() {
  nodes['btn-run'].addEventListener('click', startRun);
  nodes['btn-play'].addEventListener('click', () => {
    if (state.playing) pause();
    else play();
  });
  nodes['btn-prev'].addEventListener('click', () => { pause(); seek(playhead() - 1); });
  nodes['btn-next'].addEventListener('click', () => { pause(); seek(playhead() + 1); });
  nodes['btn-chapter-prev'].addEventListener('click', () => {
    const chapters = buildChapters(state.events);
    const current = stepIndexAt(chapters, playhead());
    if (current > 0) { pause(); seek(chapters[current - 1].index); }
  });
  nodes['btn-chapter-next'].addEventListener('click', () => {
    const chapters = buildChapters(state.events);
    const current = stepIndexAt(chapters, playhead());
    if (current < chapters.length - 1) { pause(); seek(chapters[current + 1].index); }
  });
  nodes['btn-replay'].addEventListener('click', replayRun);

  nodes['btn-details'].addEventListener('click', () => {
    state.detailsOpen = !state.detailsOpen;
    renderDetails();
  });
  nodes['btn-details-close'].addEventListener('click', () => {
    state.detailsOpen = false;
    renderDetails();
  });

  document.querySelectorAll('#view-focus, #view-compare').forEach((button) => {
    button.addEventListener('click', () => {
      state.view = button.id === 'view-focus' ? 'focus' : 'compare';
      nodes['view-focus'].setAttribute('aria-pressed', String(state.view === 'focus'));
      nodes['view-compare'].setAttribute('aria-pressed', String(state.view === 'compare'));
      document.body.dataset.view = state.view;
      renderStage();
      fitAll();
    });
  });

  for (const button of document.querySelectorAll('[data-mode]')) {
    if (!['overview', 'viewport', 'focus'].includes(button.dataset.mode)) continue;
    button.addEventListener('click', () => {
      pause();
      setPresentation(button.dataset.mode);
    });
  }
  nodes['btn-fit'].addEventListener('click', () => setPresentation(state.presentation, { animate: false }));
  nodes['btn-zoom-in'].addEventListener('click', () => zoomBy(1.25));
  nodes['btn-zoom-out'].addEventListener('click', () => zoomBy(1 / 1.25));
  nodes['btn-focus-element'].addEventListener('click', () => focusSelection());
  nodes['btn-reset-view'].addEventListener('click', () => {
    state.presentation = 'viewport';
    syncPresentation();
    layoutDevices();
    for (const [id, rig] of rigs) {
      if (rig.device.hidden) continue;
      const camera = cameraFor(id);
      camera.snapTo(camera.viewportTarget());
      applyCamera(id);
    }
  });

  nodes['btn-drawer'].addEventListener('click', () => toggleDrawer());
  nodes['btn-rail'].addEventListener('click', () => {
    const closed = document.body.dataset.rail === 'closed';
    document.body.dataset.rail = closed ? 'open' : 'closed';
    nodes['btn-rail'].setAttribute('aria-pressed', String(!closed));
    setTimeout(layoutDevices, 280);
  });

  nodes.speed.addEventListener('change', () => {
    state.speed = Number(nodes.speed.value) || 1;
    if (state.playing) { clearTimeout(state.timer); tick(); }
  });

  nodes.rail.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    pause();
    seek(playhead() + (event.key === 'ArrowRight' ? 1 : -1));
  });

  window.addEventListener('resize', () => {
    // Wrapped banner text can change height, so re-measure before re-fitting the panels.
    safeSurface('banner', renderBanner);
    layoutDevices();
  });

  // The stage can resolve its height after the first paint (grid, fonts, panel transition).
  // Re-fit whenever its measured size actually changes, so the camera never keeps a
  // collapsed window.
  if (typeof ResizeObserver !== 'undefined') {
    let last = '';
    new ResizeObserver(() => {
      const rect = nodes.stage.getBoundingClientRect();
      const signature = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
      if (signature === last || rect.width < 2) return;
      last = signature;
      ensureStageHeight();
      layoutDevices();
    }).observe(nodes.stage);
  }

  window.addEventListener('keydown', (event) => {
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (typing) return;
    if (event.key === ' ') { event.preventDefault(); state.playing ? pause() : play(); }
    if (event.key === 'ArrowRight') { pause(); seek(playhead() + 1); }
    if (event.key === 'ArrowLeft') { pause(); seek(playhead() - 1); }
    if (event.key === '1') setPresentation('overview');
    if (event.key === '2') setPresentation('viewport');
    if (event.key === '3') focusSelection();
    if (event.key === 'f' || event.key === 'F') fitAll();
    if (event.key === 'e' || event.key === 'E') focusSelection({ zoom: 1.3 });
    if (event.key === '0') nodes['btn-reset-view'].click();
    if (event.key === '+' || event.key === '=') zoomBy(1.25);
    if (event.key === '-') zoomBy(1 / 1.25);
    if (event.key === '[') {
      toggleDrawer();
    }
  });

  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (event) => {
    state.reducedMotion = event.matches;
    for (const camera of cameras.values()) camera.reducedMotion = event.matches;
  });
}

// ------------------------------------------------------------------ boot

async function boot() {
  wire();
  document.body.dataset.drawer = 'closed';
  syncDrawerState();
  syncPresentation();
  renderDetails();
  selectTab('run');
  try {
    const payload = await api('/api/fixtures');
    state.fixtures = payload.fixtures ?? [];
    state.presets = payload.viewportPresets ?? [];
    state.fixturesById = new Map(state.fixtures.map(fixture => [fixture.id, fixture]));
    state.selectedFixture = state.fixtures[0]?.id ?? null;
    applyPresets(state.fixtures[0] ?? {});

    const runs = await api('/api/runs').catch(() => ({ runs: [] }));
    state.runs = runs.runs ?? [];
    renderFixtures();
    renderViewportConfig();
    renderRuns();

    const latest = state.runs[0];
    if (latest) {
      await loadRun(latest.runId, { recorded: true, openFindings: true });
    } else {
      setMode('idle');
      renderAll();
    }
  } catch (error) {
    state.problem = `Studio could not load: ${error.message}`;
    renderNote();
  }
  // The stage can resolve its height one frame after the first paint; fit the camera then.
  requestAnimationFrame(() => {
    layoutDevices();
    setTimeout(layoutDevices, 120);
  });
}

// Exposed for automated verification and for the acceptance capture script.
window.__studio = {
  state, nodes, rigs, cameras, layoutDevices, seek, play, pause, focusSelection, renderAll,
  setPresentation, cameraTarget, syncPresentation, startJourney, stopJourney, goToBeat,
  renderStepRail, currentFinding, activateFinding, renderLens, renderInspector, renderOverlays,
  contextBeat, chromeInsets, GUIDED_MAX_SCALE, LENS_BOX, LENS_SCALE_MAX,
};

boot();
