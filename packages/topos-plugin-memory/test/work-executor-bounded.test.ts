import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  createMemoryProposalExecutionPool,
  createMemoryProposalWorkRuntime,
  memoryProposalWorkExecutorProvider,
  type MemoryOrganizerInput,
  type MemoryProposalInput,
} from '@/index.js';
import {
  createMemoryProposalOwnerCell,
  withMemoryProposalOwnerCell,
} from '@/proposal-owner-cell.js';
import { publishMemoryProposalWorkRuntime } from '@/proposal-work-provider.js';

function providerConfig(run: RunContext): Partial<AgentConfig> {
  const cell = createMemoryProposalOwnerCell();
  publishMemoryProposalWorkRuntime(cell, run);
  return { extensions: withMemoryProposalOwnerCell({}, cell) };
}

const input: MemoryOrganizerInput = {
  userText: '用户事实',
  assistantText: '助手结论',
  relatedMemories: [],
  source: {
    sessionId: 'session-1',
    runId: 'run-1',
    fromSeq: 1,
    toSeq: 2,
    promptVersion: 'fixture',
  },
};

const proposal: MemoryProposalInput = {
  operation: 'add',
  suggested: { scope: 'workspace', text: '候选事实' },
  reason: '明确陈述',
  source: input.source,
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await Promise.resolve();
  }
}

function workItem(id: string, proposals?: readonly MemoryProposalInput[]): WorkItem {
  return {
    id,
    title: 'fixture',
    status: 'in_progress',
    scope: 'workspace',
    assignee: {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input, ...(proposals === undefined ? {} : { proposals }) },
    },
    origin: { kind: 'model' },
    lifecycleId: 'life',
  };
}

class ControlledStore implements WorkStore {
  readonly operations: WorkOperation[][] = [];
  loadCalls = 0;

  constructor(
    readonly items: WorkItem[],
    readonly hooks: {
      readonly load?: (call: number) => Promise<readonly WorkItem[]>;
      readonly apply?: (operations: readonly WorkOperation[]) => Promise<never> | undefined;
    } = {},
  ) {}

  async load(): Promise<readonly WorkItem[]> {
    this.loadCalls += 1;
    return (await this.hooks.load?.(this.loadCalls)) ?? this.items;
  }

  async apply(operations: readonly WorkOperation[]) {
    this.operations.push([...operations]);
    const blocked = this.hooks.apply?.(operations);
    if (blocked !== undefined) {
      return await blocked;
    }
    let current: readonly WorkItem[] = this.items;
    let changed: readonly string[] = [];
    for (const operation of operations) {
      const result = applyWorkOperation(current, operation);
      if (!result.ok) {
        return result;
      }
      current = result.items;
      changed = result.changed;
    }
    this.items.splice(0, this.items.length, ...current);
    return { ok: true as const, items: current, changed };
  }
}

function fixture(
  item: WorkItem,
  store: ControlledStore,
  overrides: {
    readonly organize?: (signal?: AbortSignal) => Promise<readonly MemoryProposalInput[]>;
    readonly create?: (signal?: AbortSignal) => Promise<unknown>;
  } = {},
) {
  const run = {} as RunContext;
  const pool = createMemoryProposalExecutionPool();
  const onSettled = vi.fn();
  const organize = vi.fn(async (_input: MemoryOrganizerInput, signal?: AbortSignal) =>
    (overrides.organize ?? (async () => [proposal]))(signal),
  );
  const create = vi.fn(async (_proposal: MemoryProposalInput, signal?: AbortSignal) =>
    (overrides.create ?? (async () => undefined))(signal),
  );
  const runtime = createMemoryProposalWorkRuntime({
    run,
    organizer: { organize },
    proposals: { create },
    lifecycleId: 'life',
    executions: pool,
    organizerTimeoutMs: 25,
    onSettled,
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  void handle.ready?.({ tools: [] }, {
    extensions: { [WORK_CONFIG_KEY]: { store } },
  } as unknown as AgentConfig);
  return {
    runtime,
    pool,
    onSettled,
    organize,
    create,
    executor: handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!,
    item,
  };
}

afterEach(() => vi.useRealTimers());

describe('memory work 的有界收尾', () => {
  it('中止后的权威 load 永不返回，仍释放同 id 并只通知一次', async () => {
    vi.useFakeTimers();
    const item = workItem('load-hangs');
    const store = new ControlledStore([item], {
      load: (call) =>
        call === 1 ? Promise.resolve([item]) : new Promise<readonly WorkItem[]>(() => undefined),
    });
    const started = deferred();
    const run = fixture(item, store, {
      organize: async () => {
        started.resolve();
        return await new Promise<never>(() => undefined);
      },
    });
    run.executor.start(item);
    await started.promise;
    await vi.advanceTimersByTimeAsync(25);
    expect(run.pool.start(item)).toBeDefined();
    expect(run.onSettled).toHaveBeenCalledOnce();
  });

  it('失败终态 apply 永不返回，超时后仍释放同 id', async () => {
    vi.useFakeTimers();
    const item = workItem('failed-settle-hangs');
    const settleStarted = deferred();
    const store = new ControlledStore([item], {
      apply: (operations) => {
        if (operations[0]?.kind === 'update' && operations[0].status === 'failed') {
          settleStarted.resolve();
          return new Promise<never>(() => undefined);
        }
        return undefined;
      },
    });
    const run = fixture(item, store, {
      organize: async () => Promise.reject(new Error('organizer failed')),
    });
    run.executor.start(item);
    await settleStarted.promise;
    await vi.advanceTimersByTimeAsync(25);
    await flushMicrotasks();
    expect(run.pool.start(item)).toBeDefined();
    expect(run.onSettled).toHaveBeenCalledOnce();
  });

  it('成功终态 apply 挂起时有界释放，且不再发竞争性的 failed 写入', async () => {
    vi.useFakeTimers();
    const item = workItem('done-settle-hangs', []);
    const settleStarted = deferred();
    const store = new ControlledStore([item], {
      apply: (operations) => {
        if (operations[0]?.kind === 'update' && operations[0].status === 'done') {
          settleStarted.resolve();
          return new Promise<never>(() => undefined);
        }
        return undefined;
      },
    });
    const run = fixture(item, store);
    run.executor.start(item);
    await settleStarted.promise;
    await vi.advanceTimersByTimeAsync(25);
    await flushMicrotasks();
    expect(run.pool.start(item)).toBeDefined();
    expect(run.onSettled).toHaveBeenCalledOnce();
    expect(store.operations).toHaveLength(1);
    expect(store.operations[0]?.[0]).toMatchObject({ status: 'done' });
  });

  it('超时后迟到 writer 返回，不启动第二次写入也不翻转终态', async () => {
    vi.useFakeTimers();
    const item = workItem('late-writer', [proposal, proposal]);
    const writer = deferred();
    const writerStarted = deferred();
    const store = new ControlledStore([item]);
    const run = fixture(item, store, {
      create: async () => {
        writerStarted.resolve();
        await writer.promise;
      },
    });
    run.executor.start(item);
    await writerStarted.promise;
    await vi.advanceTimersByTimeAsync(25);
    const settledOperations = store.operations.length;
    writer.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(run.create).toHaveBeenCalledOnce();
    expect(store.operations).toHaveLength(settledOperations);
    expect((await store.load())[0]).toMatchObject({ status: 'failed' });
  });

  it('活动 execution 存在时 recover 不会把同一项跑两遍', async () => {
    const item = workItem('active-recover');
    const organized = deferred<readonly MemoryProposalInput[]>();
    const organizerStarted = deferred();
    const store = new ControlledStore([item]);
    const run = fixture(item, store, {
      organize: async () => {
        organizerStarted.resolve();
        return await organized.promise;
      },
    });
    run.executor.start(item);
    await organizerStarted.promise;
    await run.runtime.recover();
    expect(run.organize).toHaveBeenCalledOnce();
    organized.resolve([]);
    await vi.waitFor(() => expect(run.onSettled).toHaveBeenCalledOnce());
  });
});
