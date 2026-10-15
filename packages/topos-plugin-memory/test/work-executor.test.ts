import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  type WorkApplyResult,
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
  withMemoryProposalRecovery,
  type MemoryOrganizerInput,
  type MemoryProposalInput,
  type MemoryProposalWorkOptions,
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

function workItem(overrides: Partial<WorkItem> & Pick<WorkItem, 'id' | 'status'>): WorkItem {
  return {
    title: '整理记忆候选',
    scope: 'workspace',
    assignee: {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input },
    },
    origin: { kind: 'model' },
    ...overrides,
  };
}

function rejected(message: string, code: 'invalid-input' | 'layer-busy' = 'invalid-input') {
  return { ok: false as const, code, message };
}

class MemoryWorkStore implements WorkStore {
  readonly operations: WorkOperation[][] = [];
  readonly responses: WorkApplyResult[] = [];

  constructor(readonly items: WorkItem[] = []) {}

  async load(): Promise<readonly WorkItem[]> {
    return this.items;
  }

  async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
    this.operations.push([...operations]);
    const response = this.responses.shift();
    if (response !== undefined) {
      return response;
    }
    let items: readonly WorkItem[] = this.items;
    let changed: readonly string[] = [];
    for (const operation of operations) {
      const applied = applyWorkOperation(items, operation);
      if (!applied.ok) {
        return applied;
      }
      items = applied.items;
      changed = applied.changed;
    }
    this.items.splice(0, this.items.length, ...items);
    return { ok: true, items, changed };
  }
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function runtimeFixture(
  overrides: Partial<MemoryProposalWorkOptions> = {},
  store = new MemoryWorkStore(),
  bindStore = true,
) {
  const run = overrides.run ?? ({} as RunContext);
  const settled = deferred();
  const onSettled = vi.fn(() => settled.resolve());
  const onProblem = vi.fn();
  const organize = vi.fn(async () => [proposal]);
  const create = vi.fn(async () => undefined);
  const runtime = createMemoryProposalWorkRuntime({
    run,
    organizer: { organize },
    proposals: { create },
    newId: () => 'work-1',
    lifecycleId: 'lifecycle-new',
    executions: createMemoryProposalExecutionPool(),
    now: () => 123,
    onProblem,
    onSettled,
    ...overrides,
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  if (bindStore) {
    void handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);
  }
  return {
    runtime,
    run,
    store,
    organize,
    create,
    onProblem,
    onSettled,
    settled,
    handle,
    executor: handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!,
  };
}

afterEach(() => vi.useRealTimers());

describe('memory proposal execution pool', () => {
  it('拒绝重复启动，release 后可复用，并支持单项与全量取消', () => {
    const pool = createMemoryProposalExecutionPool();
    const firstItem = workItem({ id: 'first', status: 'in_progress' });
    const secondItem = workItem({ id: 'second', status: 'in_progress' });
    const first = pool.start(firstItem)!;
    const second = pool.start(secondItem)!;
    expect(pool.start(firstItem)).toBeUndefined();
    pool.cancel(workItem({ id: 'missing', status: 'in_progress' }), new Error('ignored'));
    pool.cancel(firstItem, new Error('cancel-first'));
    expect(first.signal.reason).toEqual(new Error('cancel-first'));
    expect(second.signal.aborted).toBe(false);
    pool.cancelAll(new Error('cancel-all'));
    expect(second.signal.reason).toEqual(new Error('cancel-all'));
    first.release();
    first.release();
    expect(pool.start(firstItem)).toBeDefined();
  });
});

describe('memory proposal work scheduling', () => {
  it('校验超时，并在无 organizer 或 store 时明确拒绝', async () => {
    expect(() => runtimeFixture({ organizerTimeoutMs: 0 })).toThrow(TypeError);
    expect(() => runtimeFixture({ organizerTimeoutMs: Number.POSITIVE_INFINITY })).toThrow(
      TypeError,
    );
    const disabled = runtimeFixture({ organizer: undefined });
    expect(disabled.runtime.organizerEnabled).toBe(false);
    expect(() => disabled.runtime.scheduler.schedule(input)).toThrow(Error);
    await expect(disabled.runtime.recover()).resolves.toBeUndefined();
    const missingStore = runtimeFixture({}, new MemoryWorkStore(), false);
    await expect(missingStore.runtime.scheduler.schedule(input)).rejects.toThrow(Error);
  });

  it('在协调器内原子 create/start，并接受 layer-busy', async () => {
    const store = new MemoryWorkStore();
    store.responses.push(
      { ok: true, items: [], changed: ['work-1'] },
      rejected('busy', 'layer-busy'),
    );
    const calls: string[] = [];
    const runExclusive = async <T>(key: string, task: () => Promise<T>): Promise<T> => {
      calls.push(key);
      return await task();
    };
    const fixture = runtimeFixture(
      { coordinator: { runExclusive }, coordinationKey: 'memory-key' },
      store,
    );
    await fixture.runtime.scheduler.schedule(input);
    expect(calls).toEqual(['memory-key']);
    expect(store.operations).toEqual([
      [
        expect.objectContaining({
          kind: 'create',
          item: expect.objectContaining({ id: 'work-1', status: 'pending' }),
        }),
      ],
      [
        expect.objectContaining({
          kind: 'update',
          id: 'work-1',
          status: 'in_progress',
          startedAt: 123,
          lifecycleId: 'lifecycle-new',
        }),
      ],
    ]);
  });

  it('传播 create 与 start 持久化失败', async () => {
    const createStore = new MemoryWorkStore();
    createStore.responses.push(rejected('CREATE_FAILED'));
    await expect(runtimeFixture({}, createStore).runtime.scheduler.schedule(input)).rejects.toThrow(
      'CREATE_FAILED',
    );
    const startStore = new MemoryWorkStore();
    startStore.responses.push(
      { ok: true, items: [], changed: ['work-1'] },
      rejected('START_FAILED'),
    );
    await expect(runtimeFixture({}, startStore).runtime.scheduler.schedule(input)).rejects.toThrow(
      'START_FAILED',
    );
  });
});

describe('memory proposal work execution', () => {
  it('复用持久化 proposals，逐项写入并 settle done', async () => {
    const stored = [{ ...proposal, reason: 'stored' }, proposal];
    const item = workItem({
      id: 'stored',
      status: 'in_progress',
      assignee: {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: { input, proposals: stored },
      },
    });
    const fixture = runtimeFixture({}, new MemoryWorkStore([item]));
    fixture.executor.start(item);
    await fixture.settled.promise;
    expect(fixture.organize).not.toHaveBeenCalled();
    expect(fixture.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'stored:0', reason: 'stored' }),
      expect.any(AbortSignal),
    );
    expect(fixture.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'stored:1' }),
      expect.any(AbortSignal),
    );
    expect(fixture.store.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'done',
        detail: expect.any(String),
        ifStatus: 'in_progress',
        ifAssignee: item.assignee,
      }),
    ]);
  });

  it('调用 organizer 后先持久化 proposals，再创建候选并 settle done', async () => {
    const item = workItem({ id: 'organized', status: 'in_progress' });
    const fixture = runtimeFixture({}, new MemoryWorkStore([item]));
    fixture.executor.start(item);
    await fixture.settled.promise;
    expect(fixture.organize).toHaveBeenCalledWith(input, expect.any(AbortSignal));
    expect(fixture.store.operations[0]).toEqual([
      expect.objectContaining({
        assignee: expect.objectContaining({
          params: expect.objectContaining({ proposals: [proposal] }),
        }),
        ifStatus: 'in_progress',
        ifAssignee: item.assignee,
      }),
    ]);
    expect(fixture.create).toHaveBeenCalledOnce();
    expect(fixture.store.operations.at(-1)).toEqual([expect.objectContaining({ status: 'done' })]);
  });

  it('整理失败时 settle failed，收尾再失败时上报问题', async () => {
    const item = workItem({ id: 'failed', status: 'in_progress' });
    const store = new MemoryWorkStore([item]);
    const fixture = runtimeFixture(
      { organizer: { organize: vi.fn(async () => Promise.reject(new Error('ORGANIZE_FAILED'))) } },
      store,
    );
    fixture.executor.start(item);
    await fixture.settled.promise;
    expect(store.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'failed',
        terminalReason: expect.stringContaining('ORGANIZE_FAILED'),
        ifStatus: 'in_progress',
        ifAssignee: item.assignee,
      }),
    ]);
    const settleStore = new MemoryWorkStore([item]);
    settleStore.responses.push(rejected('SAVE_PROPOSALS_FAILED'), rejected('SETTLE_FAILED'));
    const settleFixture = runtimeFixture({}, settleStore);
    settleFixture.executor.start(item);
    await settleFixture.settled.promise;
    expect(settleFixture.onProblem).toHaveBeenCalledWith(expect.stringContaining('SETTLE_FAILED'));
  });

  it('候选结果持久化后 writer 失败，仍由同一次执行写入 failed', async () => {
    const item = workItem({ id: 'writer-failed', status: 'in_progress' });
    const store = new MemoryWorkStore([item]);
    const fixture = runtimeFixture(
      { proposals: { create: async () => Promise.reject(new Error('WRITER_FAILED')) } },
      store,
    );

    fixture.executor.start(item);
    await fixture.settled.promise;

    expect(store.items[0]).toMatchObject({
      status: 'failed',
      terminalReason: expect.stringContaining('WRITER_FAILED'),
    });
  });

  it('候选结果成为可变内容后，权威项仍能取消同一次执行', async () => {
    const item = workItem({ id: 'cancel-after-proposals', status: 'in_progress' });
    const store = new MemoryWorkStore([item]);
    const writerStarted = deferred<AbortSignal>();
    const fixture = runtimeFixture(
      {
        proposals: {
          create: async (_proposal, signal) => {
            writerStarted.resolve(signal!);
            return await new Promise<never>(() => undefined);
          },
        },
      },
      store,
    );

    fixture.executor.start(item);
    const signal = await writerStarted.promise;
    fixture.executor.cancel?.(store.items[0]!, '用户取消');
    expect(signal.aborted).toBe(true);
    await fixture.settled.promise;
  });

  it('已取消工作不改写为 failed，重复 start 同步拒绝且不重复执行', async () => {
    const item = workItem({ id: 'cancelled', status: 'cancelled' });
    const barrier = deferred<readonly MemoryProposalInput[]>();
    const fixture = runtimeFixture(
      { organizer: { organize: vi.fn(() => barrier.promise) } },
      new MemoryWorkStore([item]),
    );
    fixture.executor.start(item);
    expect(() => fixture.executor.start(item)).toThrow('已有候选整理在运行');
    fixture.executor.cancel?.(item, '用户取消');
    await fixture.settled.promise;
    expect(fixture.store.operations).toEqual([]);
    expect(fixture.onSettled).toHaveBeenCalledOnce();
  });

  it('取消发生在执行登记前时，以 store 中的权威状态阻止迟到启动', async () => {
    const cancelled = workItem({ id: 'late', status: 'cancelled' });
    const stale = workItem({ id: 'late', status: 'in_progress' });
    const fixture = runtimeFixture({}, new MemoryWorkStore([cancelled]));
    fixture.executor.cancel?.(cancelled, '用户取消');
    fixture.executor.start(stale);
    await fixture.settled.promise;
    expect(fixture.organize).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.store.items).toEqual([cancelled]);
  });

  it('超时会中止 signal、记录 failed 并触发 onSettled', async () => {
    vi.useFakeTimers();
    const item = workItem({ id: 'timeout', status: 'in_progress' });
    let observedSignal: AbortSignal | undefined;
    const fixture = runtimeFixture(
      {
        organizerTimeoutMs: 25,
        organizer: {
          organize: vi.fn((_input, signal) => {
            observedSignal = signal;
            return new Promise<readonly MemoryProposalInput[]>(() => undefined);
          }),
        },
      },
      new MemoryWorkStore([item]),
    );
    fixture.executor.start(item);
    await vi.advanceTimersByTimeAsync(25);
    await fixture.settled.promise;
    expect(observedSignal?.aborted).toBe(true);
    expect(fixture.store.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'failed',
        terminalReason: expect.any(String),
      }),
    ]);
  });

  it('writer 忽略 AbortSignal 时，超时仍停止等待并释放执行', async () => {
    vi.useFakeTimers();
    const item = workItem({ id: 'writer-timeout', status: 'in_progress' });
    const writerStarted = deferred();
    const fixture = runtimeFixture(
      {
        organizerTimeoutMs: 25,
        proposals: {
          create: vi.fn(async () => {
            writerStarted.resolve();
            return await new Promise<never>(() => undefined);
          }),
        },
      },
      new MemoryWorkStore([item]),
    );
    fixture.executor.start(item);
    await writerStarted.promise;
    await vi.advanceTimersByTimeAsync(25);
    expect(fixture.onSettled).toHaveBeenCalledOnce();
    expect(fixture.store.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'failed',
        terminalReason: expect.any(String),
      }),
    ]);
  });
});

describe('memory proposal recovery', () => {
  it('恢复 pending、领养旧 lifecycle 的 in_progress，并忽略无关工作', async () => {
    const pending = workItem({ id: 'pending', status: 'pending' });
    const adopted = workItem({ id: 'adopted', status: 'in_progress', lifecycleId: 'old' });
    const current = workItem({
      id: 'current',
      status: 'in_progress',
      lifecycleId: 'lifecycle-new',
    });
    const unrelated = workItem({ id: 'other', status: 'pending', assignee: { kind: 'self' } });
    const store = new MemoryWorkStore([pending, adopted, current, unrelated]);
    const fixture = runtimeFixture({}, store);
    await fixture.runtime.recover();
    await fixture.settled.promise;
    expect(store.operations).toContainEqual([
      expect.objectContaining({ id: 'pending', status: 'in_progress', startedAt: 123 }),
    ]);
    expect(store.operations).toContainEqual([
      expect.objectContaining({ id: 'adopted', lifecycleId: 'lifecycle-new' }),
    ]);
    await expect.poll(() => fixture.organize.mock.calls.length).toBe(3);
  });

  it('恢复失败只走 onProblem，layer-busy 与无 store 可安全返回', async () => {
    const pending = workItem({ id: 'pending', status: 'pending' });
    const failedStore = new MemoryWorkStore([pending]);
    failedStore.responses.push(rejected('RECOVERY_FAILED'));
    const failed = runtimeFixture({}, failedStore);
    await failed.runtime.recover();
    expect(failed.onProblem).toHaveBeenCalledWith('RECOVERY_FAILED');
    const busyStore = new MemoryWorkStore([pending]);
    busyStore.responses.push(rejected('busy', 'layer-busy'));
    const busy = runtimeFixture({}, busyStore);
    await busy.runtime.recover();
    expect(busy.onProblem).not.toHaveBeenCalled();
    await expect(
      runtimeFixture({}, new MemoryWorkStore(), false).runtime.recover(),
    ).resolves.toBeUndefined();
  });

  it('领养失败与非 Error 原因都进入 onProblem', async () => {
    const adopted = workItem({ id: 'adopted', status: 'in_progress', lifecycleId: 'old' });
    const store = new MemoryWorkStore([adopted]);
    store.responses.push(rejected('ADOPT_FAILED'));
    const fixture = runtimeFixture({}, store);
    await fixture.runtime.recover();
    expect(fixture.onProblem).toHaveBeenCalledWith('ADOPT_FAILED');
    const throwingStore = new MemoryWorkStore();
    throwingStore.load = vi.fn(async () => Promise.reject('NON_ERROR'));
    const throwing = runtimeFixture({}, throwingStore);
    await throwing.runtime.recover();
    expect(throwing.onProblem).toHaveBeenCalledWith('NON_ERROR');
  });

  it('同 lifecycle 的 in_progress 在执行池无活动项时重新接管', async () => {
    const current = workItem({
      id: 'orphan-current',
      status: 'in_progress',
      lifecycleId: 'lifecycle-new',
    });
    const fixture = runtimeFixture({}, new MemoryWorkStore([current]));
    await fixture.runtime.recover();
    await fixture.settled.promise;
    expect(fixture.organize).toHaveBeenCalledOnce();
    expect(fixture.store.operations.at(-1)).toEqual([
      expect.objectContaining({ id: 'orphan-current', status: 'done' }),
    ]);
  });

  it('下一轮 recovery 等同 attempt 从共享执行池释放后再接管', async () => {
    const current = workItem({
      id: 'settling-current',
      status: 'in_progress',
      lifecycleId: 'lifecycle-new',
    });
    const executions = createMemoryProposalExecutionPool();
    const previous = executions.start(current)!;
    const fixture = runtimeFixture({ executions }, new MemoryWorkStore([current]));

    const recovery = fixture.runtime.recover();
    await Promise.resolve();
    expect(fixture.organize).not.toHaveBeenCalled();

    previous.release();
    await recovery;
    await fixture.settled.promise;
    expect(fixture.organize).toHaveBeenCalledOnce();
  });
});

describe('memory proposal provider and recovery extension', () => {
  it('仅在 ready 后使用最终配置的规范 WorkStore，不读取 provider 初始配置', async () => {
    const run = {} as RunContext;
    const initialStore = new MemoryWorkStore();
    const finalStore = new MemoryWorkStore();
    const runtime = createMemoryProposalWorkRuntime({
      run,
      organizer: { organize: async () => [proposal] },
      proposals: { create: async () => undefined },
      newId: () => 'ready-owned',
      lifecycleId: 'ready-life',
      executions: createMemoryProposalExecutionPool(),
    });
    const cell = createMemoryProposalOwnerCell();
    publishMemoryProposalWorkRuntime(cell, run);
    const handle = memoryProposalWorkExecutorProvider.create({
      run,
      config: {
        extensions: withMemoryProposalOwnerCell(
          { [WORK_CONFIG_KEY]: { store: initialStore } },
          cell,
        ),
      },
    });

    await expect(runtime.scheduler.schedule(input)).rejects.toThrow();
    await handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store: finalStore } },
    } as unknown as AgentConfig);
    await runtime.scheduler.schedule(input);

    expect(initialStore.operations).toEqual([]);
    expect(finalStore.operations).toHaveLength(2);
  });

  it('同一 runtime 的旧 handle dispose 不清除新 handle 已绑定的存储', async () => {
    const run = {} as RunContext;
    const store = new MemoryWorkStore();
    const runtime = createMemoryProposalWorkRuntime({
      run,
      organizer: { organize: async () => [proposal] },
      proposals: { create: async () => undefined },
      newId: () => 'new-binding',
      lifecycleId: 'binding-life',
      executions: createMemoryProposalExecutionPool(),
    });
    const config = providerConfig(run);
    const first = memoryProposalWorkExecutorProvider.create({ run, config });
    await first.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);
    const second = memoryProposalWorkExecutorProvider.create({ run, config });
    await second.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);

    await first.dispose();
    const third = memoryProposalWorkExecutorProvider.create({ run, config });
    expect(third.executors).not.toEqual({});
    await third.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);
    await runtime.scheduler.schedule(input);

    expect(store.operations).toHaveLength(2);
  });

  it('同一 runtime 的新 handle 建立后拒绝旧 handle 迟到 ready', async () => {
    const run = {} as RunContext;
    const store = new MemoryWorkStore();
    createMemoryProposalWorkRuntime({
      run,
      organizer: { organize: async () => [proposal] },
      proposals: { create: async () => undefined },
      lifecycleId: 'late-ready-life',
      executions: createMemoryProposalExecutionPool(),
    });
    const provider = providerConfig(run);
    const first = memoryProposalWorkExecutorProvider.create({ run, config: provider });
    const second = memoryProposalWorkExecutorProvider.create({ run, config: provider });
    const finalConfig = {
      extensions: { ...provider.extensions, [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig;
    await second.ready?.({ tools: [] }, finalConfig);

    expect(() => first.ready?.({ tools: [] }, finalConfig)).toThrow();
  });

  it('provider 在 attachment 前返回 lazy executor，旧 handle dispose 不删除新 runtime', () => {
    const run = {} as RunContext;
    const cell = createMemoryProposalOwnerCell();
    const config = { extensions: withMemoryProposalOwnerCell({}, cell) };
    const stale = memoryProposalWorkExecutorProvider.create({ run, config });
    expect(stale.executors).not.toEqual({});
    createMemoryProposalWorkRuntime({
      run,
      organizer: undefined,
      proposals: { create: async () => undefined },
      lifecycleId: 'second',
      executions: createMemoryProposalExecutionPool(),
    });
    publishMemoryProposalWorkRuntime(cell, run);
    const current = memoryProposalWorkExecutorProvider.create({ run, config });
    stale.dispose();
    expect(current.executors).not.toEqual({});
  });

  it('仅 organizer enabled 时把 recover 放在既有 extension 之前', async () => {
    const config: Partial<AgentConfig> = { agentExtensions: [() => ({})] };
    expect(withMemoryProposalRecovery(config, undefined)).toBe(config);
    const disabled = runtimeFixture({ organizer: undefined });
    expect(withMemoryProposalRecovery(config, disabled.runtime)).toBe(config);
    const enabled = runtimeFixture();
    const recover = vi.spyOn(enabled.runtime, 'recover');
    const result = withMemoryProposalRecovery(config, enabled.runtime);
    expect(result.agentExtensions).toHaveLength(2);
    const extension = result.agentExtensions?.[0];
    expect(extension).toBeDefined();
    await extension!({} as never)?.prepare?.();
    expect(recover).toHaveBeenCalledOnce();
  });
});
