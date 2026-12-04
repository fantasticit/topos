import type { PluginAgentEnvelope as AgentEnvelope } from '@topos/plugin-node-api';

import type { AutomationRunInput, AutomationTask } from '@topos/plugin-automation';

export interface RunOutcomeStore {
  appendRun(input: AutomationRunInput): Promise<unknown>;
}

export type EnvelopeSource = (listener: (envelope: AgentEnvelope) => void) => () => void;

export const DEFAULT_OUTCOME_TTL_MS = 24 * 60 * 60 * 1_000;

export interface RunOutcomeWatcherOptions {
  readonly subscribe: EnvelopeSource;
  readonly store: RunOutcomeStore;
  readonly onError?: ((error: unknown) => void) | undefined;

  readonly now?: (() => number) | undefined;

  readonly ttlMs?: number | undefined;
}

export interface RunOutcomeWatcher {
  expect(sessionId: string, task: AutomationTask, windowKey: string): void;

  forget(sessionId: string): void;

  readonly pending: number;
  readonly writing: boolean;
  stop(): void;
  waitForWrites(): Promise<void>;
}

const SUCCEEDED_DETAIL = '本次执行已完成。';

function failedDetail(reason: string): string {
  return `本次执行未能完成：${reason}`;
}

interface Watched {
  readonly task: AutomationTask;
  readonly windowKey: string;

  readonly since: number;

  started: boolean;
}

function expiredNotice(sessionId: string, ttlMs: number): Error {
  return new Error(
    `定时任务的一次运行（会话 ${sessionId}）在 ${String(Math.round(ttlMs / 60_000))} 分钟内` +
      '始终没有给出结束状态，本进程不再等待它的结果。' +
      '该次运行在运行记录里仍停在「已提交」——这是诚实的：它跑成没跑成，本进程确实不知道。',
  );
}

export function startRunOutcomeWatcher(options: RunOutcomeWatcherOptions): RunOutcomeWatcher {
  const watched = new Map<string, Watched>();
  const writes = new Set<Promise<unknown>>();
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? DEFAULT_OUTCOME_TTL_MS;
  const report = (error: unknown): void => options.onError?.(error);

  const prune = (): void => {
    const deadline = now() - ttlMs;
    for (const [sessionId, entry] of [...watched]) {
      if (entry.since <= deadline) {
        watched.delete(sessionId);
        report(expiredNotice(sessionId, ttlMs));
      }
    }
  };

  const settle = (sessionId: string, entry: Watched, reason: string | undefined): void => {
    watched.delete(sessionId);
    const input: AutomationRunInput = {
      task: entry.task,
      windowKey: entry.windowKey,
      status: reason === undefined ? 'succeeded' : 'failed',
      detail: reason === undefined ? SUCCEEDED_DETAIL : failedDetail(reason),
    };

    const write = Promise.resolve()
      .then(() => options.store.appendRun(input))
      .catch(report)
      .finally(() => {
        writes.delete(write);
      });
    writes.add(write);
  };

  const stopSubscription = options.subscribe((envelope) => {
    if (envelope.type !== 'status' || envelope.sessionId === undefined) {
      return;
    }

    prune();
    const entry = watched.get(envelope.sessionId);
    if (entry === undefined) {
      return;
    }
    if (envelope.phase === 'running') {
      entry.started = true;
      return;
    }
    // `needs-input` 与 `queued` 都不是结局：前者跑到一半在等人答话，后者还没轮到。
    if (envelope.phase === 'idle' && entry.started) {
      settle(envelope.sessionId, entry, envelope.reason);
      return;
    }
    if (envelope.phase === 'error') {
      settle(envelope.sessionId, entry, envelope.reason ?? '运行以错误结束。');
    }
  });

  return {
    expect: (sessionId, task, windowKey) => {
      prune();
      watched.set(sessionId, { task, windowKey, since: now(), started: false });
    },
    forget: (sessionId) => {
      watched.delete(sessionId);
    },
    get pending() {
      return watched.size;
    },
    get writing() {
      return writes.size > 0;
    },
    stop: () => {
      stopSubscription();
      watched.clear();
    },
    waitForWrites: async () => {
      await Promise.allSettled(writes);
    },
  };
}
