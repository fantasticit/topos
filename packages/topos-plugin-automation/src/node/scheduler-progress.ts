import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { automationTaskDirSegments } from './user-data.js';

export type SchedulerProgressLifecycle = 'running' | 'closed';

export interface SchedulerProgressRecord {
  readonly version: 1;
  readonly startedEpochMs: number;
  readonly lastRoundEpochMs: number | null;
  readonly intervalMs: number;
  readonly lifecycle: SchedulerProgressLifecycle;
}

export type SchedulerProgressState = 'running' | 'stale' | 'stopped';

export type SchedulerProgressReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'present'; readonly record: SchedulerProgressRecord };

export interface SchedulerProgressOptions {
  readonly path: string;
  readonly intervalMs: number;
  readonly now: () => number;
  readonly write?: ((path: string, text: string) => void) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

export interface SchedulerProgressController {
  markRoundComplete(): void;
  snapshot(): SchedulerProgressRecord;
  close(): void;
}

const MISSED_ROUNDS_BEFORE_STALE = 3;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function lifecycleOf(value: unknown): SchedulerProgressLifecycle | undefined {
  return value === 'running' || value === 'closed' ? value : undefined;
}

export function schedulerProgressPath(home: string, userId: string): string {
  const tasks = path.join(home, ...automationTaskDirSegments(userId));
  return path.join(path.dirname(tasks), 'scheduler-health.json');
}

export function serializeSchedulerProgress(record: SchedulerProgressRecord): string {
  return `${JSON.stringify(record)}\n`;
}

export function parseSchedulerProgress(text: string): SchedulerProgressRecord | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (raw === null || typeof raw !== 'object') {
    return undefined;
  }
  const candidate = raw as Readonly<Record<string, unknown>>;
  const lastRound = candidate['lastRoundEpochMs'];
  const lifecycle = lifecycleOf(candidate['lifecycle']);
  if (
    candidate['version'] !== 1 ||
    !isFiniteNumber(candidate['startedEpochMs']) ||
    !(lastRound === null || isFiniteNumber(lastRound)) ||
    !isFiniteNumber(candidate['intervalMs']) ||
    lifecycle === undefined
  ) {
    return undefined;
  }
  return {
    version: 1,
    startedEpochMs: candidate['startedEpochMs'],
    lastRoundEpochMs: lastRound,
    intervalMs: candidate['intervalMs'],
    lifecycle,
  };
}

export function readSchedulerProgress(target: string): SchedulerProgressReading {
  let text: string;
  try {
    text = readFileSync(target, 'utf8');
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as { readonly code?: unknown }).code
        : undefined;
    return code === 'ENOENT' ? { kind: 'absent' } : { kind: 'unreadable' };
  }
  const record = parseSchedulerProgress(text);
  return record === undefined ? { kind: 'unreadable' } : { kind: 'present', record };
}

export function evaluateSchedulerProgress(
  record: SchedulerProgressRecord,
  nowEpochMs: number,
): SchedulerProgressState {
  if (record.lifecycle === 'closed') {
    return 'stopped';
  }
  const since = record.lastRoundEpochMs ?? record.startedEpochMs;
  const age = Math.max(0, nowEpochMs - since);
  return age > Math.max(0, record.intervalMs) * MISSED_ROUNDS_BEFORE_STALE ? 'stale' : 'running';
}

function writeAtomically(target: string, text: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const staging = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(staging, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(staging, target);
  } catch (error: unknown) {
    rmSync(staging, { force: true });
    throw error;
  }
}

export function startSchedulerProgress(
  options: SchedulerProgressOptions,
): SchedulerProgressController {
  const startedEpochMs = options.now();
  const write = options.write ?? writeAtomically;
  const state = { lastRoundEpochMs: null as number | null, closed: false };
  const record = (lifecycle: SchedulerProgressLifecycle): SchedulerProgressRecord => ({
    version: 1,
    startedEpochMs,
    lastRoundEpochMs: state.lastRoundEpochMs,
    intervalMs: options.intervalMs,
    lifecycle,
  });
  const put = (value: SchedulerProgressRecord): void => {
    try {
      write(options.path, serializeSchedulerProgress(value));
    } catch (error: unknown) {
      options.onError?.(error);
    }
  };

  put(record('running'));
  return {
    markRoundComplete() {
      if (state.closed) {
        return;
      }
      state.lastRoundEpochMs = options.now();
      put(record('running'));
    },
    snapshot: () => record(state.closed ? 'closed' : 'running'),
    close() {
      if (state.closed) {
        return;
      }
      state.closed = true;
      put(record('closed'));
    },
  };
}
