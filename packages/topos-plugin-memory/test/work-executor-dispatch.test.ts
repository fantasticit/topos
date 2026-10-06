import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  createWorkExecutorRegistry,
  dispatchingWorkStore,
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
  type MemoryProposalWorkOptions,
  withMemoryProposalRecovery,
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
    fromSeq: 2,
    toSeq: 4,
    promptVersion: 'fixture',
  },
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function memoryStore() {
  let items: readonly WorkItem[] = [];
  const store: WorkStore = {
    load: async () => items,
    apply: async (operations: readonly WorkOperation[]) => {
      const changed = new Set<string>();
      const entered = new Set<string>();
      const cancelledAttempts: WorkItem[] = [];
      for (const operation of operations) {
        const result = applyWorkOperation(items, operation);
        if (!result.ok) {
          return result;
        }
        items = result.items;
        result.changed.forEach((id) => changed.add(id));
        result.entered?.forEach((id) => entered.add(id));
        cancelledAttempts.push(...(result.cancelledAttempts ?? []));
      }
      return {
        ok: true,
        items,
        changed: [...changed],
        ...(entered.size === 0 ? {} : { entered: [...entered] }),
        ...(cancelledAttempts.length === 0 ? {} : { cancelledAttempts }),
      };
    },
  };
  return store;
}

type RuntimeOptions = Omit<MemoryProposalWorkOptions, 'run'> & {
  readonly store?: WorkStore | undefined;
};

function proposal(text = '候选事实'): MemoryProposalInput {
  return {
    operation: 'add',
    suggested: { scope: 'workspace', text },
    reason: '稳定事实',
    source: input.source,
  };
}

afterEach(() => vi.useRealTimers());

describe('memory work 与 dispatching store 的协作', () => {
  it('恢复准备钩子先于既有 agent extension', async () => {
    const calls: string[] = [];
    const config = withMemoryProposalRecovery(
      { agentExtensions: [() => ({ prepare: async () => void calls.push('generic') })] },
      {
        organizerEnabled: true,
        scheduler: { schedule: async () => undefined },
        recover: async () => void calls.push('memory'),
      },
    );
    for (const extension of config.agentExtensions ?? []) {
      await extension({} as never)?.prepare?.();
    }
    expect(calls).toEqual(['memory', 'generic']);
  });

  it('整理超时会中止请求并持久化失败终态', async () => {
    vi.useFakeTimers();
    const raw = memoryStore();
    const settled = deferred();
    const started = deferred<AbortSignal>();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const runtime = registerAgainst(registry, {
      store,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'timeout-work',
      lifecycleId: 'timeout-life',
      organizerTimeoutMs: 25,
      organizer: {
        organize: async (_input, signal) => {
          started.resolve(signal!);
          return await new Promise<never>(() => undefined);
        },
      },
      proposals: { create: async () => undefined },
      onSettled: settled.resolve,
    });
    await runtime.scheduler.schedule(input);
    const signal = await started.promise;
    await vi.advanceTimersByTimeAsync(25);
    await settled.promise;
    expect(signal.aborted).toBe(true);
    expect((await raw.load())[0]).toMatchObject({ status: 'failed' });
  });

  it('执行体取消会终止在飞整理并释放执行', async () => {
    const raw = memoryStore();
    const started = deferred();
    const settled = deferred();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const run = {} as RunContext;
    createMemoryProposalWorkRuntime({
      run,
      executions: createMemoryProposalExecutionPool(),
      lifecycleId: 'cancel-life',
      organizer: {
        organize: async () => {
          started.resolve();
          return await new Promise<never>(() => undefined);
        },
      },
      proposals: { create: async () => undefined },
      onSettled: settled.resolve,
    });
    const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
    void handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);
    registry.register(
      MEMORY_PROPOSAL_ASSIGNEE_KIND,
      handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!,
    );
    await store.apply([
      { kind: 'create', item: workItem('cancel-work', 'pending') },
      { kind: 'update', id: 'cancel-work', status: 'in_progress' },
    ]);
    await started.promise;
    await registry.cancel((await raw.load())[0]!, 'cancel');
    await settled.promise;
    expect((await raw.load())[0]).toMatchObject({ status: 'failed' });
  });

  it('整理结果持久化后取消，不写入候选箱', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const dispatched = dispatchingWorkStore({ store: raw, registry });
    const settled = deferred();
    let cancelled = false;
    const store: WorkStore = {
      load: () => dispatched.load(),
      apply: async (operations) => {
        const result = await dispatched.apply(operations);
        if (
          result.ok &&
          !cancelled &&
          operations.some(
            (one) =>
              one.kind === 'update' &&
              one.assignee?.kind === 'extension' &&
              Array.isArray(one.assignee.params.proposals),
          )
        ) {
          cancelled = true;
          await dispatched.apply([{ kind: 'update', id: 'late-cancel', status: 'cancelled' }]);
        }
        return result;
      },
    };
    const created = vi.fn(async () => undefined);
    registerAgainst(registry, {
      store,
      lifecycleId: 'late-life',
      organizer: { organize: async () => [proposal()] },
      proposals: { create: created },
      onSettled: settled.resolve,
    });
    await store.apply([
      { kind: 'create', item: workItem('late-cancel', 'pending') },
      { kind: 'update', id: 'late-cancel', status: 'in_progress' },
    ]);
    await settled.promise;
    expect(created).not.toHaveBeenCalled();
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('多条候选写入途中取消时不启动后续写入', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const settled = deferred();
    const ids: string[] = [];
    registerAgainst(registry, {
      store,
      lifecycleId: 'mid-life',
      organizer: { organize: async () => [proposal('one'), proposal('two')] },
      proposals: {
        create: async (one) => {
          ids.push(one.id!);
          if (ids.length === 1) {
            await store.apply([{ kind: 'update', id: 'mid', status: 'cancelled' }]);
          }
        },
      },
      onSettled: settled.resolve,
    });
    await store.apply([
      { kind: 'create', item: workItem('mid', 'pending') },
      { kind: 'update', id: 'mid', status: 'in_progress' },
    ]);
    await settled.promise;
    expect(ids).toEqual(['mid:0']);
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('下一轮关闭 organizer 后仍可取消上一轮 writer', async () => {
    const raw = memoryStore();
    const executions = createMemoryProposalExecutionPool();
    const firstRegistry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const secondRegistry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const firstStore = dispatchingWorkStore({ store: raw, registry: firstRegistry });
    const secondStore = dispatchingWorkStore({ store: raw, registry: secondRegistry });
    const writerStarted = deferred<AbortSignal>();
    const settled = deferred();
    registerAgainst(firstRegistry, {
      store: firstStore,
      lifecycleId: 'shared-life',
      executions,
      organizer: { organize: async () => [proposal()] },
      proposals: {
        create: async (_one, signal) => {
          writerStarted.resolve(signal!);
          return await new Promise<never>(() => undefined);
        },
      },
      onSettled: settled.resolve,
    });
    registerAgainst(secondRegistry, {
      store: secondStore,
      lifecycleId: 'shared-life',
      executions,
      organizer: undefined,
      proposals: { create: async () => undefined },
    });
    await firstStore.apply([
      { kind: 'create', item: workItem('cross-run', 'pending') },
      { kind: 'update', id: 'cross-run', status: 'in_progress' },
    ]);
    const signal = await writerStarted.promise;
    await secondStore.apply([{ kind: 'update', id: 'cross-run', status: 'cancelled' }]);
    await settled.promise;
    expect(signal.aborted).toBe(true);
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('拒绝非正数超时配置', () => {
    expect(() =>
      registerAgainst(createWorkExecutorRegistry({ onStalled: () => undefined }), {
        lifecycleId: 'invalid-life',
        organizerTimeoutMs: 0,
        organizer: { organize: async () => [] },
        proposals: { create: async () => undefined },
      }),
    ).toThrow(TypeError);
  });

  it('持久化输入、写入候选并以 done 收尾', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const settled = deferred();
    const created = vi.fn(async () => undefined);
    const runtime = registerAgainst(registry, {
      store,
      lifecycleId: 'happy-life',
      newId: () => 'happy',
      organizer: { organize: async () => [proposal()] },
      proposals: { create: created },
      onSettled: settled.resolve,
    });
    await runtime.scheduler.schedule(input);
    await settled.promise;
    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'happy:0' }),
      expect.any(AbortSignal),
    );
    expect((await raw.load())[0]).toMatchObject({ status: 'done' });
  });

  it('organizer 失败写入 failed，恢复遗留 in_progress', async () => {
    const raw = memoryStore();
    await raw.apply([{ kind: 'create', item: workItem('orphan', 'in_progress') }]);
    const settled = deferred();
    const runtime = registerAgainst(createWorkExecutorRegistry({ onStalled: () => undefined }), {
      store: raw,
      lifecycleId: 'recovery-life',
      organizer: { organize: async () => Promise.reject(new Error('failure')) },
      proposals: { create: async () => undefined },
      onSettled: settled.resolve,
    });
    await runtime.recover();
    await settled.promise;
    expect((await raw.load())[0]).toMatchObject({ status: 'failed' });
  });

  it('恢复 pending 并复用持久化结果与稳定候选标识', async () => {
    const raw = memoryStore();
    const stored = proposal();
    await raw.apply([
      {
        kind: 'create',
        item: workItem('recoverable', 'pending', { input, proposals: [stored] }),
      },
    ]);
    const settled = deferred();
    const organize = vi.fn(async () => []);
    const create = vi.fn(async () => undefined);
    const runtime = registerAgainst(createWorkExecutorRegistry({ onStalled: () => undefined }), {
      store: raw,
      lifecycleId: 'pending-life',
      organizer: { organize },
      proposals: { create },
      onSettled: settled.resolve,
    });
    await runtime.recover();
    await settled.promise;
    expect(organize).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(
      { ...stored, id: 'recoverable:0' },
      expect.any(AbortSignal),
    );
    expect((await raw.load())[0]).toMatchObject({ status: 'done', lifecycleId: 'pending-life' });
  });
});

function workItem(
  id: string,
  status: WorkItem['status'],
  params: Record<string, unknown> = { input },
): WorkItem {
  return {
    id,
    title: 'fixture',
    status,
    scope: 'workspace',
    assignee: { kind: 'extension', extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND, params },
    origin: { kind: 'model' },
  };
}

function registerAgainst(
  registry: ReturnType<typeof createWorkExecutorRegistry>,
  options: Omit<RuntimeOptions, 'executions'> & {
    readonly executions?: MemoryProposalWorkOptions['executions'];
  },
) {
  const run = {} as RunContext;
  const { store, ...runtimeOptions } = options;
  const runtime = createMemoryProposalWorkRuntime({
    ...runtimeOptions,
    run,
    executions: options.executions ?? createMemoryProposalExecutionPool(),
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  if (store !== undefined) {
    void handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store } },
    } as unknown as AgentConfig);
  }
  const executor = handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND];
  registry.register(MEMORY_PROPOSAL_ASSIGNEE_KIND, executor!);
  return runtime;
}
