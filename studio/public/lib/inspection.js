/**
 * Inspection director.
 *
 * Turns the recorded event log into a sequence of inspection *steps* — the presentation
 * layer — without touching the evidence. A step is a claim about where the camera should
 * look and which part of the diagnosis to reveal; it never invents a measurement.
 *
 * The director is pure: give it events and it returns steps. Playback state (which step is
 * current, whether it is playing) lives in the caller.
 */

/** Step kinds, in the order a finding is presented. */
export const STEP_KINDS = ['observe', 'focus', 'measure', 'compare', 'diagnose', 'verify'];

/**
 * Build the ordered inspection steps for one run.
 *
 * Anchors are event indices, so a step is always reconstructable from the recording: seeking
 * to a step means seeking to its anchor and replaying the presentation up to it.
 */
export function buildSteps(events) {
  const steps = [];
  const findings = [];
  const viewportStarts = new Map();

  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const payload = event.payload ?? {};
    if (event.type === 'viewport.started') {
      viewportStarts.set(payload.viewportId ?? event.viewportId, index);
      steps.push({
        kind: 'observe',
        index,
        viewportId: event.viewportId ?? payload.viewportId,
        label: `Inspect ${payload.label ?? payload.viewportId}`,
        detail: `${payload.width}×${payload.height}`,
        anchor: { viewportId: event.viewportId ?? payload.viewportId, kind: 'viewport' },
      });
    } else if (event.type === 'finding.recorded') {
      findings.push({
        index,
        viewportId: event.viewportId,
        payload,
      });
    }
  }

  // Each finding becomes a focus → measure → compare → diagnose → verify sequence.
  for (const finding of findings) {
    const { payload, index, viewportId } = finding;
    const element = {
      viewportId,
      elementKey: payload.elementKey,
      selector: payload.selector,
      property: payload.property,
    };
    steps.push({
      kind: 'focus',
      index,
      ...element,
      label: `Show ${payload.component ?? payload.componentId ?? 'the element'}`,
      detail: payload.selector ?? '',
    });
    steps.push({
      kind: 'measure',
      index,
      ...element,
      label: `Measure ${payload.property}`,
      detail: `${payload.actual?.value ?? ''}${payload.actual?.unit === 'px' ? ' px' : ''}`,
    });
    steps.push({
      kind: 'compare',
      index,
      ...element,
      label: 'Compare with the rule',
      detail: `${payload.expected?.value ?? payload.expected ?? ''} expected`,
    });
    steps.push({
      kind: 'diagnose',
      index,
      ...element,
      label: 'Find the CSS cause',
      detail: payload.property ?? '',
    });
    steps.push({
      kind: 'verify',
      index,
      ...element,
      label: 'Verify the cause',
      detail: 'counterfactual',
    });
  }

  steps.sort((a, b) => a.index - b.index);
  return steps;
}

/** Index of the last step whose anchor is at or before the playhead. */
export function stepIndexAt(steps, eventIndex) {
  let current = -1;
  for (let index = 0; index < steps.length; index++) {
    if (steps[index].index <= eventIndex) current = index;
    else break;
  }
  return current;
}

/** Next step that targets a finding of a given kind, starting after `fromIndex`. */
export function nextStepOfKind(steps, fromIndex, kinds) {
  for (let index = fromIndex + 1; index < steps.length; index++) {
    if (kinds.includes(steps[index].kind)) return index;
  }
  return -1;
}

/** Previous step of a given kind. */
export function previousStepOfKind(steps, fromIndex, kinds) {
  for (let index = fromIndex - 1; index >= 0; index--) {
    if (kinds.includes(steps[index].kind)) return index;
  }
  return -1;
}

/**
 * Group the raw event stream into readable chapters.
 * Run → Viewport → Component → Element → Finding → Cause.
 */
export function buildChapters(events) {
  const chapters = [];
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const payload = event.payload ?? {};
    switch (event.type) {
      case 'viewport.started':
        chapters.push({ level: 'viewport', label: payload.label ?? payload.viewportId, index });
        break;
      case 'element.matched':
        chapters.push({ level: 'component', label: payload.component ?? '', index,
          elementKey: payload.elementKey, viewportId: event.viewportId });
        break;
      case 'finding.recorded':
        chapters.push({
          level: 'finding',
          label: [payload.component, payload.property].filter(Boolean).join(' · ') || 'finding',
          index,
        });
        break;
      case 'cause.attributed':
        chapters.push({ level: 'cause', label: payload.property ?? 'cause', index });
        break;
      default:
        break;
    }
  }
  return chapters;
}

/*
 * The guided-beat builder that used to live here was removed in 4.1.4. It carried the recorded
 * values as `caption` strings on the beats themselves, which made disclosure a property of the
 * renderer rather than of the contract. Beats are now built by `presentation.js`, which puts the
 * numbers on the illustration and never on a beat.
 */
