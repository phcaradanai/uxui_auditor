/**
 * Inspection sequences (Phase 4.1.4).
 *
 * A *subject* is one recorded inspection: a property of one element in one viewport. A *sequence*
 * is an ordered list of those subjects — one finding, one component, one cause group, or the whole
 * recorded run — that the director walks without asking the reader to pick each finding by hand.
 *
 * The module is pure. It never invents a subject: every entry carries the recorded key it came
 * from, so progress, skipping and "next subject" all count real recorded inspections.
 *
 * Ordering is what makes cross-viewport continuity possible: subjects that share a selector and a
 * property are adjacent and ordered by the recorded viewport order, so advancing the sequence
 * moves mobile → tablet → desktop for the same element and property.
 */

export const SCOPES = ['finding', 'component', 'cause', 'run'];
export const SCOPE_LABELS = {
  finding: 'This finding',
  component: 'This component',
  cause: 'This cause',
  run: 'Whole run',
};

/** A stable key for one recorded subject, independent of viewport order. */
export function subjectKey(record) {
  return `${record.viewportId}\u0000${record.selector}\u0000${record.property}`;
}

/** The identity that survives a viewport change: the element plus the property. */
export function continuityKey(record) {
  return `${record.selector}\u0000${record.property}`;
}

const isObject = (value) => Boolean(value) && typeof value === 'object';

/**
 * Normalise the client model into the records the sequence builder consumes.
 *
 * `records` are produced per viewport from the recorded checks, with the finding and cause that
 * the engine attached to them. A check with no finding is still a valid subject — it is a passing
 * or unsupported inspection, and the sequence must be able to explain it.
 */
export function normalizeRecords({ viewports, checksByViewport, findingsByViewport, eventIndexByKey, causeIdByFinding = null } = {}) {
  const records = [];
  for (const viewport of viewports ?? []) {
    const checks = checksByViewport?.get?.(viewport) ?? [];
    for (const check of checks) {
      const finding = findingsByViewport?.get?.(viewport)?.get?.(`${check.selector}\u0000${check.property}`) ?? null;
      const key = `${viewport}\u0000${check.selector}\u0000${check.property}`;
      records.push({
        viewportId: viewport,
        selector: check.selector,
        property: check.property,
        componentId: check.componentId ?? finding?.componentId ?? null,
        component: check.component ?? finding?.component ?? null,
        elementKey: check.elementKey ?? finding?.elementKey ?? null,
        status: check.status,
        ruleId: check.ruleId ?? finding?.ruleId ?? null,
        findingId: finding?.id ?? null,
        // The event log attaches causes to the findings they affect, not to the finding payload,
        // so the linkage is supplied by the caller from the report's cause records.
        causeId: finding?.causeId ?? causeIdByFinding?.get?.(finding?.id) ?? null,
        eventIndex: eventIndexByKey?.get?.(key) ?? finding?.eventIndex ?? null,
        delta: finding?.delta ?? check.delta ?? null,
      });
    }
  }
  return records;
}

function byRecordedOrder(a, b) {
  const left = a.eventIndex ?? Number.MAX_SAFE_INTEGER;
  const right = b.eventIndex ?? Number.MAX_SAFE_INTEGER;
  if (left !== right) return left - right;
  return `${a.selector}${a.property}`.localeCompare(`${b.selector}${b.property}`);
}

/**
 * Build the ordered subject list for a scope.
 *
 * `focus` identifies what the scope is about:
 *   finding   { viewportId, selector, property }
 *   component { componentId }  (or the selector of one of its elements)
 *   cause     { causeId }
 *   run       {}
 */
export function buildSequence({ records, viewportOrder = [], scope = 'finding', focus = {}, include = null } = {}) {
  const order = new Map((viewportOrder ?? []).map((id, index) => [id, index]));
  const viewportRank = (record) => order.get(record.viewportId) ?? Number.MAX_SAFE_INTEGER;
  const all = (records ?? []).filter(isObject);

  let subjects;
  if (scope === 'finding') {
    subjects = all.filter((record) => record.selector === focus.selector
      && record.property === focus.property
      && record.viewportId === focus.viewportId);
  } else if (scope === 'component') {
    subjects = all.filter((record) => (focus.componentId
      ? record.componentId === focus.componentId
      : record.selector === focus.selector));
  } else if (scope === 'cause') {
    subjects = all.filter((record) => focus.causeId && record.causeId === focus.causeId);
  } else {
    // The whole run: every recorded finding, grouped by element+property so the same element and
    // property are inspected across viewports in order before moving on.
    subjects = all.slice();
  }

  // A multi-subject sequence is a *review* of what the audit found: it presents the recorded
  // findings, not the several hundred passing checks behind them. A single selection is always
  // presented, whatever its status — that is how a passing or an unsupported check is explained.
  // `include: 'all'` opts into the exhaustive list.
  const exhaustive = include === 'all';
  if (!exhaustive && scope !== 'finding') {
    subjects = subjects.filter((record) => Boolean(record.findingId));
  }

  // Group by continuity key, order the groups by their first recorded appearance, and order the
  // members of a group by the recorded viewport order.
  const groups = new Map();
  for (const record of subjects) {
    const key = continuityKey(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const ordered = [...groups.values()]
    .sort((a, b) => a.map((record) => record.eventIndex ?? Number.MAX_SAFE_INTEGER)
      .reduce((min, value) => Math.min(min, value), Number.MAX_SAFE_INTEGER)
      - b.map((record) => record.eventIndex ?? Number.MAX_SAFE_INTEGER)
      .reduce((min, value) => Math.min(min, value), Number.MAX_SAFE_INTEGER))
    .flatMap((group) => group
      .slice()
      .sort((a, b) => viewportRank(a) - viewportRank(b) || byRecordedOrder(a, b)));

  const unique = [];
  const seen = new Set();
  for (const record of ordered) {
    const key = subjectKey(record);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      ...record,
      key,
      continuity: continuityKey(record),
      index: unique.length,
      // A group of one is not a cross-viewport story; the UI uses this to decide whether to say so.
      viewportCount: groups.get(continuityKey(record)).length,
      viewportPosition: groups.get(continuityKey(record))
        .slice()
        .sort((a, b) => viewportRank(a) - viewportRank(b))
        .findIndex((entry) => entry.viewportId === record.viewportId) + 1,
    });
  }

  return {
    scope,
    label: SCOPE_LABELS[scope] ?? scope,
    focus,
    subjects: unique,
    total: unique.length,
    // The denominator is the selected sequence, never the whole recording.
    summary: {
      elements: new Set(unique.map((subject) => subject.selector)).size,
      properties: new Set(unique.map((subject) => subject.property)).size,
      viewports: new Set(unique.map((subject) => subject.viewportId)).size,
      failures: unique.filter((subject) => subject.status === 'fail').length,
      passes: unique.filter((subject) => subject.status === 'pass').length,
    },
  };
}

/** A deterministic checkpoint: which subject, which beat. */
export function checkpointOf(sequence, subjectIndex, beatIndex) {
  const subject = sequence?.subjects?.[subjectIndex] ?? null;
  return {
    scope: sequence?.scope ?? null,
    focus: sequence?.focus ?? null,
    subjectIndex,
    beatIndex,
    subjectKey: subject?.key ?? null,
  };
}

/**
 * Where a checkpoint points, re-resolved against a (possibly rebuilt) sequence.
 *
 * The recorded subject key wins over the index, so a checkpoint survives a rebuild with a
 * different viewport order. A key that no longer exists falls back to the clamped index; the beat
 * index is clamped to that subject's own beat count (`beatCounts` maps subject key → count).
 */
export function resolveCheckpoint(sequence, checkpoint, beatCounts = null) {
  if (!sequence || !checkpoint) return { subjectIndex: 0, beatIndex: 0 };
  const byKey = checkpoint.subjectKey
    ? sequence.subjects.findIndex((subject) => subject.key === checkpoint.subjectKey)
    : -1;
  const subjectIndex = byKey >= 0 ? byKey : Math.min(checkpoint.subjectIndex ?? 0, Math.max(0, sequence.total - 1));
  const key = sequence.subjects[subjectIndex]?.key ?? null;
  const declared = beatCounts?.get?.(key) ?? beatCounts?.[key] ?? sequence.subjects[subjectIndex]?.beatCount ?? 7;
  const beatIndex = Math.max(0, Math.min(checkpoint.beatIndex ?? 0, Math.max(0, declared - 1)));
  return { subjectIndex, beatIndex };
}

/**
 * Presentation progress, in the sequence's own units.
 *
 * This is never an execution percentage: the engine's progress is measured in viewports and is
 * reported separately by the run bar.
 */
export function progressOf({ sequence, subjectIndex, beatIndex, beatCount }) {
  const total = Math.max(1, sequence?.total ?? 1);
  const beats = Math.max(1, beatCount ?? 1);
  const withinSubject = Math.min(1, (Math.max(0, beatIndex) + 1) / beats);
  return {
    subject: Math.min(total, subjectIndex + 1),
    total,
    beat: Math.max(0, beatIndex) + 1,
    beats,
    // Completed subjects plus the fraction of the current one.
    ratio: Math.min(1, (subjectIndex + withinSubject) / total),
  };
}

/** A short, honest description of what a sequence covers. */
export function describeSequence(sequence) {
  if (!sequence) return '';
  const { summary, total, scope } = sequence;
  if (scope === 'finding') return `${total} recorded inspection${total === 1 ? '' : 's'}`;
  return `${total} inspection${total === 1 ? '' : 's'} · ${summary.elements} element${summary.elements === 1 ? '' : 's'} · ${summary.viewports} viewport${summary.viewports === 1 ? '' : 's'}`;
}
