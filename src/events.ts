import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

export type EventPhase = 'started' | 'completed' | 'instant';

export interface EventContext {
  pageId?: string;
  viewportId?: string;
}

export interface StudioEvent {
  schemaVersion: '1';
  /** Stable identity: `${runId}:${seq}`. Never derived from wall-clock time. */
  id: string;
  runId: string;
  /** Gap-free, 1-based, monotonic within a run. The ordering authority. */
  seq: number;
  type: string;
  /** Pairs `*.started` with its completion so an interface can tell what is still running. */
  operationId: string;
  phase: EventPhase;
  /** Observation time. Metadata only — never part of identity or ordering. */
  at: string;
  pageId?: string;
  viewportId?: string;
  payload: Record<string, unknown>;
}

export interface EventSink {
  emit(
    type: string,
    phase: EventPhase,
    operationId: string,
    payload?: Record<string, unknown>,
    context?: EventContext,
  ): void;
  readonly count: number;
  readonly lastSeq: number;
  close(): void;
}

/** Default sink: audits that do not record behave exactly as before. */
export function nullEventSink(): EventSink {
  return {
    emit() {},
    count: 0,
    lastSeq: 0,
    close() {},
  };
}

/**
 * Append-only JSONL event log.
 *
 * Writes are synchronous and ordered: a run cannot lose ordering, and the file is
 * complete the moment the process exits. The log is a record of operations the engine
 * actually performed — it is never written by anything else.
 */
export function createEventLog(path: string, runId: string): EventSink {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, 'w');
  let seq = 0;
  let closed = false;

  return {
    emit(type, phase, operationId, payload = {}, context = {}) {
      if (closed) return;
      seq += 1;
      const event: StudioEvent = {
        schemaVersion: '1',
        id: `${runId}:${seq}`,
        runId,
        seq,
        type,
        operationId,
        phase,
        at: new Date().toISOString(),
        ...(context.pageId ? { pageId: context.pageId } : {}),
        ...(context.viewportId ? { viewportId: context.viewportId } : {}),
        payload,
      };
      writeSync(fd, `${JSON.stringify(event)}\n`);
    },
    get count() {
      return seq;
    },
    get lastSeq() {
      return seq;
    },
    close() {
      if (closed) return;
      closed = true;
      closeSync(fd);
    },
  };
}
