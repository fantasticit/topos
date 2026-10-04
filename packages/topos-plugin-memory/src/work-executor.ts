import { randomUUID } from 'node:crypto';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  type MemoryOrganizer,
  type MemoryOrganizerInput,
  type MemoryProposalScheduler,
} from './organizer.js';
import type { MemoryMutationCoordinator } from './repository.js';
import type { MemoryProposalInput } from './proposals.js';
import type { AgentConfig, AgentExtension, RunContext } from '@topos/core';
import {
  type WorkAssignee,
  type WorkExecutor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { sameMemoryWorkAttempt } from './memory-work-attempt.js';

interface ProposalWriter {
  create(input: MemoryProposalInput, signal?: AbortSignal): Promise<unknown>;
}

interface MemoryProposalExecution {
  readonly signal: AbortSignal;
  abort(reason: Error): void;
  release(): void;
}

export interface MemoryProposalExecutionPool {
  start(item: WorkItem): MemoryProposalExecution | undefined;
  /** 已占位即算运行中，直到异步执行的 finally 明确 release。 */
  isRunning(item: WorkItem): boolean;
  cancel(item: WorkItem, reason: Error): void;
  cancelAll(reason: Error): void;
}

/** 同一宿主内所有运行共享，保证新一轮的取消能触达上一轮留下的后台整理。 */
export function createMemoryProposalExecutionPool(): MemoryProposalExecutionPool {
  const entries = new Map<
    string,
    { readonly item: WorkItem; readonly controller: AbortController }
  >();
  return {
    start(item) {
      if (entries.has(item.id)) {
        return undefined;
      }
      const controller = new AbortController();
      entries.set(item.id, { item: structuredClone(item), controller });
      return {
        signal: controller.signal,
        abort: (reason) => controller.abort(reason),
        release: () => {
          if (entries.get(item.id)?.controller === controller) {
            entries.delete(item.id);
          }
        },
      };
    },
    isRunning: (item) => {
      const entry = entries.get(item.id);
      return entry !== undefined && sameMemoryWorkAttempt(entry.item, item);
    },
    cancel: (item, reason) => {
      const entry = entries.get(item.id);
      if (entry !== undefined && sameMemoryWorkAttempt(entry.item, item)) {
        entry.controller.abort(reason);
      }
    },
    cancelAll: (reason) => {
      for (const entry of entries.values()) {
        entry.controller.abort(reason);
      }
    },
  };
}

export interface MemoryProposalWorkOptions {
  readonly run: RunContext;
  readonly store: () => WorkStore | undefined;
  /** 未配置时仍注册取消执行体，但不调度或恢复整理任务。 */
  readonly organizer: MemoryOrganizer | undefined;
  readonly proposals: ProposalWriter;
  readonly newId?: (() => string) | undefined;
  readonly lifecycleId: string;
  readonly executions: MemoryProposalExecutionPool;
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  readonly coordinationKey?: string | undefined;
  readonly now?: (() => number) | undefined;
  readonly organizerTimeoutMs?: number | undefined;
  readonly onProblem?: ((message: string) => void) | undefined;
  readonly onSettled?: (() => void) | undefined;
}

export const DEFAULT_MEMORY_ORGANIZER_TIMEOUT_MS = 60_000;

export interface MemoryProposalWorkRuntime {
  readonly organizerEnabled: boolean;
  readonly scheduler: MemoryProposalScheduler;
  recover(): Promise<void>;
}

const runtimes = new WeakMap<RunContext, { readonly executor: WorkExecutor }>();

/** Work 的执行体由 memory owner 从本轮持久调度资源物化。 */
export const memoryProposalWorkExecutorProvider: WorkExecutorProvider = Object.freeze({
  create({ run }: WorkExecutorProviderContext) {
    const runtime = runtimes.get(run);
    if (runtime === undefined) {
      return { executors: {}, dispose() {} };
    }
    return {
      executors: { [MEMORY_PROPOSAL_ASSIGNEE_KIND]: runtime.executor },
      dispose() {
        if (runtimes.get(run) === runtime) {
          runtimes.delete(run);
        }
      },
    };
  },
});

function recoveryExtension(runtime: MemoryProposalWorkRuntime): AgentExtension {
  return () => ({ prepare: () => runtime.recover() });
}

/** 候选恢复必须排在通用孤儿回收之前，先改持有者再让回收器判定。 */
export function withMemoryProposalRecovery(
  config: Partial<AgentConfig>,
  runtime: MemoryProposalWorkRuntime | undefined,
): Partial<AgentConfig> {
  if (runtime?.organizerEnabled !== true) {
    return config;
  }
  return {
    ...config,
    agentExtensions: [recoveryExtension(runtime), ...(config.agentExtensions ?? [])],
  };
}

type Exclusive = <T>(task: () => Promise<T>) => Promise<T>;

function inputOf(item: WorkItem): MemoryOrganizerInput {
  if (item.assignee.kind !== 'extension') {
    throw new TypeError(`工作项 ${item.id} 不是记忆候选整理任务。`);
  }
  const input = item.assignee.params.input;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError(`工作项 ${item.id} 缺少已持久化的整理输入。`);
  }
  return input as MemoryOrganizerInput;
}

function storedProposalsOf(item: WorkItem): readonly MemoryProposalInput[] | undefined {
  if (item.assignee.kind !== 'extension') {
    return undefined;
  }
  const proposals = item.assignee.params.proposals;
  if (proposals === undefined) {
    return undefined;
  }
  if (!Array.isArray(proposals)) {
    throw new TypeError(`工作项 ${item.id} 的候选整理结果不是数组。`);
  }
  return proposals as readonly MemoryProposalInput[];
}

async function proposalsFor(
  options: MemoryProposalWorkOptions,
  store: WorkStore,
  item: WorkItem,
  signal: AbortSignal,
): Promise<{
  readonly proposals: readonly MemoryProposalInput[];
  readonly assignee: WorkAssignee;
}> {
  signal.throwIfAborted();
  const stored = storedProposalsOf(item);
  if (stored !== undefined) {
    return { proposals: stored, assignee: item.assignee };
  }
  if (options.organizer === undefined) {
    throw new Error('当前未配置记忆候选整理器。');
  }
  const proposals = await options.organizer.organize(inputOf(item), signal);
  signal.throwIfAborted();
  if (item.assignee.kind !== 'extension') {
    throw new TypeError(`工作项 ${item.id} 不是记忆候选整理任务。`);
  }
  const assignee = {
    ...item.assignee,
    params: { ...item.assignee.params, proposals },
  };
  const persisted = await store.apply([
    {
      kind: 'update',
      id: item.id,
      assignee,
      ifStatus: 'in_progress',
      ifAssignee: item.assignee,
      ifLifecycleId: item.lifecycleId ?? null,
      ifAttempt: item.attempt ?? null,
    },
  ]);
  if (!persisted.ok) {
    throw new Error(`工作项 ${item.id} 保存整理结果失败：${persisted.message}`);
  }
  signal.throwIfAborted();
  return { proposals, assignee };
}

async function settle(
  store: WorkStore,
  item: WorkItem,
  status: 'done' | 'failed',
  detail: string,
): Promise<void> {
  const result = await store.apply([
    {
      kind: 'update',
      id: item.id,
      status,
      ...(status === 'done' ? { detail } : { terminalReason: detail }),
      ifStatus: 'in_progress',
      ifAssignee: item.assignee,
      ifLifecycleId: item.lifecycleId ?? null,
      ifAttempt: item.attempt ?? null,
    },
  ]);
  if (!result.ok && result.code === 'stale-write') {
    return;
  }
  if (!result.ok) {
    throw new Error(`工作项 ${item.id} 收尾失败：${result.message}`);
  }
}

function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

async function settleFailedIfCurrent(
  store: WorkStore,
  item: WorkItem,
  message: string,
): Promise<void> {
  await settle(store, item, 'failed', `记忆候选整理失败：${message}`);
}

async function scheduleWork(
  options: MemoryProposalWorkOptions,
  exclusive: Exclusive,
  input: MemoryOrganizerInput,
): Promise<void> {
  const store = options.store();
  if (store === undefined) {
    throw new Error('当前运行没有启用任务能力，无法持久调度记忆候选整理。');
  }
  await exclusive(async () => {
    const id = options.newId?.() ?? randomUUID();
    const assignee: WorkAssignee = {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input },
    };
    const created = await store.apply([
      {
        kind: 'create',
        item: {
          id,
          title: '整理记忆候选',
          detail: '根据本轮已记录的对话证据生成待审核候选。',
          status: 'pending',
          scope: 'workspace',
          assignee,
          origin: { kind: 'model' },
        },
      },
    ]);
    if (!created.ok) {
      throw new Error(created.message);
    }
    const started = await store.apply([
      {
        kind: 'update',
        id,
        status: 'in_progress',
        startedAt: (options.now ?? Date.now)(),
        lifecycleId: options.lifecycleId,
        ifStatus: 'pending',
        ifAssignee: assignee,
        ifLifecycleId: null,
        ifAttempt: null,
      },
    ]);
    if (!started.ok && started.code !== 'layer-busy' && started.code !== 'stale-write') {
      throw new Error(started.message);
    }
  });
}

async function recoverWork(
  options: MemoryProposalWorkOptions,
  exclusive: Exclusive,
  execute: (item: WorkItem) => Promise<void>,
  skipId?: string,
): Promise<void> {
  const store = options.store();
  if (store === undefined) {
    return;
  }
  try {
    const claimed: WorkItem[] = [];
    await exclusive(async () => {
      const candidates = (await store.load()).filter(
        (item) =>
          item.id !== skipId &&
          (item.status === 'pending' || item.status === 'in_progress') &&
          item.assignee.kind === 'extension' &&
          item.assignee.extKind === MEMORY_PROPOSAL_ASSIGNEE_KIND,
      );
      for (const item of candidates) {
        if (item.status === 'pending') {
          const started = await store.apply([
            {
              kind: 'update',
              id: item.id,
              status: 'in_progress',
              startedAt: (options.now ?? Date.now)(),
              lifecycleId: options.lifecycleId,
              ifStatus: item.status,
              ifAssignee: item.assignee,
              ifLifecycleId: item.lifecycleId ?? null,
              ifAttempt: item.attempt ?? null,
            },
          ]);
          if (!started.ok && started.code !== 'layer-busy' && started.code !== 'stale-write') {
            throw new Error(started.message);
          }
          if (started.ok) {
            const current = started.items.find((one) => one.id === item.id);
            if (current !== undefined) {
              claimed.push(current);
            }
          }
        } else if (item.lifecycleId !== options.lifecycleId) {
          const adopted = await store.apply([
            {
              kind: 'update',
              id: item.id,
              lifecycleId: options.lifecycleId,
              ifStatus: item.status,
              ifAssignee: item.assignee,
              ifLifecycleId: item.lifecycleId ?? null,
              ifAttempt: item.attempt ?? null,
            },
          ]);
          if (!adopted.ok && adopted.code === 'stale-write') {
            continue;
          }
          if (!adopted.ok) {
            throw new Error(adopted.message);
          }
          const current = adopted.items.find((one) => one.id === item.id);
          if (current !== undefined) {
            claimed.push(current);
          }
        } else {
          claimed.push(item);
        }
      }
    });
    for (const item of claimed) {
      await execute(item);
    }
  } catch (error) {
    options.onProblem?.(error instanceof Error ? error.message : String(error));
  }
}

async function executeWork(
  options: MemoryProposalWorkOptions,
  timeoutMs: number,
  recover: (skipId: string) => Promise<void>,
  item: WorkItem,
  store: WorkStore,
  execution: MemoryProposalExecution,
): Promise<void> {
  const timeout = setTimeout(() => {
    execution.abort(new Error(`记忆候选整理超过 ${timeoutMs} 毫秒，已停止。`));
  }, timeoutMs);
  const abortedExecution = aborted(execution.signal);
  let terminalWriteStarted = false;
  let executionItem = item;
  try {
    const current = (await Promise.race([store.load(), abortedExecution])).find(
      (one) => one.id === item.id,
    );
    if (current?.status !== 'in_progress' || !sameMemoryWorkAttempt(current, item)) {
      return;
    }
    executionItem = current;
    const organized = await Promise.race([
      proposalsFor(options, store, current, execution.signal),
      abortedExecution,
    ]);
    const proposals = organized.proposals;
    executionItem = { ...current, assignee: organized.assignee };
    execution.signal.throwIfAborted();
    for (const [index, proposal] of proposals.entries()) {
      await Promise.race([
        options.proposals.create({ ...proposal, id: `${current.id}:${index}` }, execution.signal),
        abortedExecution,
      ]);
      execution.signal.throwIfAborted();
    }
    execution.signal.throwIfAborted();
    terminalWriteStarted = true;
    await Promise.race([
      settle(store, executionItem, 'done', `已生成 ${proposals.length} 条待审核记忆候选。`),
      abortedExecution,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (terminalWriteStarted) {
      options.onProblem?.(message);
    } else {
      const failureSettlement = settleFailedIfCurrent(store, executionItem, message);
      if (execution.signal.aborted) {
        void failureSettlement.catch((settleError: unknown) =>
          options.onProblem?.(
            settleError instanceof Error ? settleError.message : String(settleError),
          ),
        );
      } else {
        try {
          await Promise.race([failureSettlement, abortedExecution]);
        } catch (settleError) {
          options.onProblem?.(
            settleError instanceof Error ? settleError.message : String(settleError),
          );
        }
      }
    }
  } finally {
    clearTimeout(timeout);
    execution.release();
    options.onSettled?.();
    void recover(item.id);
  }
}

/**
 * 同步完成启动判定与占位，再把已经成立的执行交给异步链。
 * Work registry 只把 `start` 返回视为“确实起起来了”；把这些检查藏进 async 函数，
 * organizer/store 缺失或重复占位都会被伪报成 started。
 */
function startWork(
  options: MemoryProposalWorkOptions,
  timeoutMs: number,
  recover: (skipId: string) => Promise<void>,
  item: WorkItem,
): Promise<void> {
  if (options.organizer === undefined) {
    throw new Error('当前未配置记忆候选整理器。');
  }
  const store = options.store();
  if (store === undefined) {
    throw new Error(`工作项 ${item.id} 找不到任务存储，候选整理未执行。`);
  }
  const execution = options.executions.start(item);
  if (execution === undefined) {
    throw new Error(`工作项 ${item.id} 已有候选整理在运行。`);
  }
  return executeWork(options, timeoutMs, recover, item, store, execution);
}

/** 记忆候选的持久调度与执行体由 memory owner 共同持有。 */
export function createMemoryProposalWorkRuntime(
  options: MemoryProposalWorkOptions,
): MemoryProposalWorkRuntime {
  const timeoutMs = options.organizerTimeoutMs ?? DEFAULT_MEMORY_ORGANIZER_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('记忆候选整理超时必须是正数。');
  }
  const exclusive = <T>(task: () => Promise<T>): Promise<T> =>
    options.coordinator === undefined
      ? task()
      : options.coordinator.runExclusive(options.coordinationKey ?? 'memory-proposal-work', task);
  let recover = async (_skipId?: string): Promise<void> => undefined;
  const executions = options.executions;
  const execute = (item: WorkItem): Promise<void> =>
    startWork(options, timeoutMs, (skipId) => recover(skipId), item);
  const executor: WorkExecutor = {
    start: (item) => {
      void execute(item);
    },
    isRunning: (item) => executions.isRunning(item),
    cancel: (item, reason) => {
      executions.cancel(item, new Error(`记忆候选整理已取消：${reason}`));
    },
  };
  const owned = { executor };
  runtimes.set(options.run, owned);

  return {
    organizerEnabled: options.organizer !== undefined,
    scheduler: {
      schedule: (input): Promise<void> => {
        if (options.organizer === undefined) {
          throw new Error('当前未配置记忆候选整理器。');
        }
        return scheduleWork(options, exclusive, input);
      },
    },
    recover:
      options.organizer === undefined
        ? async (): Promise<void> => undefined
        : (recover = (skipId?: string): Promise<void> =>
            recoverWork(options, exclusive, execute, skipId)),
  };
}
