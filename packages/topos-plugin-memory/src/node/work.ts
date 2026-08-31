import { randomUUID } from 'node:crypto';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  type MemoryOrganizer,
  type MemoryOrganizerInput,
  type MemoryMutationCoordinator,
  type MemoryProposalInput,
  type MemoryProposalScheduler,
} from '../index.js';
import type { AgentConfig, AgentExtension } from '@topos/core';
import type { WorkExecutorRegistry, WorkItem, WorkStore } from '@topos/plugin-work';

interface ProposalWriter {
  create(input: MemoryProposalInput, signal?: AbortSignal): Promise<unknown>;
}

interface MemoryProposalExecution {
  readonly signal: AbortSignal;
  abort(reason: Error): void;
  release(): void;
}

export interface MemoryProposalExecutionPool {
  start(workId: string): MemoryProposalExecution | undefined;
  cancel(workId: string, reason: Error): void;
  cancelAll(reason: Error): void;
  dispose(): Promise<void>;
}

/** 同一宿主内所有运行共享，保证新一轮的取消能触达上一轮留下的后台整理。 */
export function createMemoryProposalExecutionPool(): MemoryProposalExecutionPool {
  const controllers = new Map<string, AbortController>();
  const pending = new Map<string, Promise<void>>();
  let closed = false;
  return {
    start(workId) {
      if (closed || controllers.has(workId)) {
        return undefined;
      }
      const controller = new AbortController();
      controllers.set(workId, controller);
      let settle!: () => void;
      pending.set(
        workId,
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
      );
      return {
        signal: controller.signal,
        abort: (reason) => controller.abort(reason),
        release: () => {
          if (controllers.get(workId) === controller) {
            controllers.delete(workId);
            pending.delete(workId);
            settle();
          }
        },
      };
    },
    cancel: (workId, reason) => controllers.get(workId)?.abort(reason),
    cancelAll: (reason) => {
      for (const controller of controllers.values()) {
        controller.abort(reason);
      }
    },
    async dispose() {
      closed = true;
      const waiting = [...pending.values()];
      for (const controller of controllers.values()) {
        controller.abort(new Error('运行时正在关闭，已停止记忆候选整理。'));
      }
      await Promise.all(waiting);
    },
  };
}

export interface MemoryProposalWorkOptions {
  readonly store: () => WorkStore | undefined;
  readonly registry: WorkExecutorRegistry;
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
): Promise<readonly MemoryProposalInput[]> {
  signal.throwIfAborted();
  const stored = storedProposalsOf(item);
  if (stored !== undefined) {
    return stored;
  }
  if (options.organizer === undefined) {
    throw new Error('当前未配置记忆候选整理器。');
  }
  const proposals = await options.organizer.organize(inputOf(item), signal);
  signal.throwIfAborted();
  if (item.assignee.kind !== 'extension') {
    throw new TypeError(`工作项 ${item.id} 不是记忆候选整理任务。`);
  }
  const persisted = await store.apply([
    {
      kind: 'update',
      id: item.id,
      assignee: {
        ...item.assignee,
        params: { ...item.assignee.params, proposals },
      },
    },
  ]);
  if (!persisted.ok) {
    throw new Error(`工作项 ${item.id} 保存整理结果失败：${persisted.message}`);
  }
  signal.throwIfAborted();
  return proposals;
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
    },
  ]);
  if (!result.ok) {
    throw new Error(`工作项 ${item.id} 收尾失败：${result.message}`);
  }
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
    const created = await store.apply([
      {
        kind: 'create',
        item: {
          id,
          title: '整理记忆候选',
          detail: '根据本轮已记录的对话证据生成待审核候选。',
          status: 'pending',
          scope: 'workspace',
          assignee: {
            kind: 'extension',
            extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
            params: { input },
          },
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
      },
    ]);
    if (!started.ok && started.code !== 'layer-busy') {
      throw new Error(started.message);
    }
  });
}

async function recoverWork(
  options: MemoryProposalWorkOptions,
  exclusive: Exclusive,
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
            },
          ]);
          if (!started.ok && started.code !== 'layer-busy') {
            throw new Error(started.message);
          }
        } else if (item.lifecycleId !== options.lifecycleId) {
          const adopted = await store.apply([
            { kind: 'update', id: item.id, lifecycleId: options.lifecycleId },
          ]);
          if (!adopted.ok) {
            throw new Error(adopted.message);
          }
          const current = adopted.items.find((one) => one.id === item.id);
          if (current !== undefined) {
            claimed.push(current);
          }
        }
      }
    });
    for (const item of claimed) {
      await options.registry.dispatch(item);
    }
  } catch (error) {
    options.onProblem?.(error instanceof Error ? error.message : String(error));
  }
}

/** 可选的后台整理：仅在工作项能力存在时安装执行体。 */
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
  let recover = async (): Promise<void> => undefined;
  const executions = options.executions;
  const execute = async (item: WorkItem): Promise<void> => {
    const store = options.store();
    if (store === undefined) {
      options.onProblem?.(`工作项 ${item.id} 找不到任务存储，候选整理未执行。`);
      return;
    }
    const execution = executions.start(item.id);
    if (execution === undefined) {
      return;
    }
    const timeout = setTimeout(() => {
      execution.abort(new Error(`记忆候选整理超过 ${timeoutMs} 毫秒，已停止。`));
    }, timeoutMs);
    try {
      const proposals = await Promise.race([
        proposalsFor(options, store, item, execution.signal),
        new Promise<never>((_resolve, reject) => {
          execution.signal.addEventListener('abort', () => reject(execution.signal.reason), {
            once: true,
          });
        }),
      ]);
      execution.signal.throwIfAborted();
      for (const [index, proposal] of proposals.entries()) {
        await options.proposals.create(
          { ...proposal, id: `${item.id}:${index}` },
          execution.signal,
        );
        execution.signal.throwIfAborted();
      }
      execution.signal.throwIfAborted();
      await settle(store, item, 'done', `已生成 ${proposals.length} 条待审核记忆候选。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        const current = (await store.load()).find((one) => one.id === item.id);
        if (current?.status !== 'cancelled') {
          await settle(store, item, 'failed', `记忆候选整理失败：${message}`);
        }
      } catch (settleError) {
        options.onProblem?.(
          settleError instanceof Error ? settleError.message : String(settleError),
        );
      }
    } finally {
      clearTimeout(timeout);
      execution.release();
      options.onSettled?.();
      void recover();
    }
  };
  options.registry.register(MEMORY_PROPOSAL_ASSIGNEE_KIND, {
    start: (item) => {
      if (options.organizer !== undefined) {
        void execute(item);
      }
    },
    cancel: (item, reason) => {
      executions.cancel(item.id, new Error(`记忆候选整理已取消：${reason}`));
    },
  });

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
        : (recover = (): Promise<void> => recoverWork(options, exclusive)),
  };
}
