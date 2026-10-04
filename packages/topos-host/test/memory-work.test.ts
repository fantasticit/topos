import { describe, expect, it } from 'vitest';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  createMemoryProposalExecutionPool,
  createMemoryProposalWorkRuntime as createOwnedMemoryProposalWorkRuntime,
  memoryProposalWorkExecutorProvider,
  type MemoryOrganizerInput,
  type MemoryProposalInput,
  type MemoryProposalWorkOptions,
  withMemoryProposalRecovery,
} from '@topos/plugin-memory';
import type { AgentConfig, RunContext } from '@topos/core';
import {
  applyWorkOperation,
  createWorkExecutorRegistry,
  dispatchingWorkStore,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';

type LegacyFixtureOptions = Omit<MemoryProposalWorkOptions, 'run'> & {
  readonly registry: ReturnType<typeof createWorkExecutorRegistry>;
};

function createMemoryProposalWorkRuntime(options: LegacyFixtureOptions) {
  const run = {} as RunContext;
  const { registry, ...owned } = options;
  const runtime = createOwnedMemoryProposalWorkRuntime({ ...owned, run });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: {} as AgentConfig });
  for (const [key, executor] of Object.entries(handle.executors) as readonly [
    string,
    import('@topos/plugin-work').WorkExecutor | undefined,
  ][]) {
    if (executor !== undefined) {
      registry.register(key, executor);
    }
  }
  return runtime;
}

const INPUT: MemoryOrganizerInput = {
  userText: '以后使用 pnpm',
  assistantText: '已采用。',
  relatedMemories: [],
  source: {
    sessionId: 's1',
    runId: 'r1',
    fromSeq: 2,
    toSeq: 4,
    promptVersion: 'memory-organizer/1',
  },
};

function memoryStore() {
  let items: readonly WorkItem[] = [];
  const raw: WorkStore = {
    load: async () => items,
    apply: async (operations: readonly WorkOperation[]) => {
      let result = { ok: true, items, changed: [] } as ReturnType<typeof applyWorkOperation>;
      for (const operation of operations) {
        result = applyWorkOperation(result.ok ? result.items : items, operation);
        if (!result.ok) {
          return result;
        }
      }
      if (!result.ok) {
        return result;
      }
      items = result.items;
      return result;
    },
  };
  return raw;
}

describe('记忆候选工作项执行体', () => {
  it('候选恢复的准备钩子排在通用孤儿回收之前', async () => {
    const calls: string[] = [];
    const generic = () => ({
      prepare: async () => {
        calls.push('generic-reclaim');
      },
    });
    const runtime = {
      organizerEnabled: true,
      scheduler: { schedule: async () => undefined },
      recover: async () => {
        calls.push('memory-recover');
      },
    };
    const config = withMemoryProposalRecovery({ agentExtensions: [generic] }, runtime);

    for (const extension of config.agentExtensions ?? []) {
      await extension({} as never)?.prepare?.();
    }

    expect(calls).toEqual(['memory-recover', 'generic-reclaim']);
  });

  it('整理模型超时时主动中止请求并写入失败终态', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    let signal: AbortSignal | undefined;
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'timeout-work',
      lifecycleId: 'life-timeout',
      organizerTimeoutMs: 1,
      organizer: {
        organize: async (_input, activeSignal) => {
          signal = activeSignal;
          return new Promise(() => undefined);
        },
      },
      proposals: { create: async () => ({}) as never },
      onSettled: () => resolveFinished?.(),
    });

    await runtime.scheduler.schedule(INPUT);
    await finished;

    expect(signal?.aborted).toBe(true);
    expect((await raw.load())[0]).toMatchObject({
      status: 'failed',
      terminalReason: expect.stringContaining('超过 1 毫秒'),
    });
  });

  it('执行体取消会中止在飞整理，不留下永久占用的工作项', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    let resolveStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'cancel-work',
      lifecycleId: 'life-cancel',
      organizerTimeoutMs: 60_000,
      organizer: {
        organize: async () => {
          resolveStarted?.();
          return new Promise(() => undefined);
        },
      },
      proposals: { create: async () => ({}) as never },
      onSettled: () => resolveFinished?.(),
    });

    await runtime.scheduler.schedule(INPUT);
    await started;
    const item = (await raw.load())[0];
    expect(item).toBeDefined();
    await registry.cancel(item!, '宿主收场');
    await finished;

    expect((await raw.load())[0]).toMatchObject({
      status: 'failed',
      terminalReason: expect.stringContaining('宿主收场'),
    });
  });

  it('模型结果落入工作项后再经正常更新路径取消，不得继续写入正式候选箱', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const dispatched = dispatchingWorkStore({ store: raw, registry });
    let cancelled = false;
    const store: WorkStore = {
      load: () => dispatched.load(),
      apply: async (operations) => {
        const result = await dispatched.apply(operations);
        const storedResult = operations.some(
          (operation) =>
            operation.kind === 'update' &&
            operation.assignee?.kind === 'extension' &&
            Array.isArray(operation.assignee.params.proposals),
        );
        if (result.ok && storedResult && !cancelled) {
          cancelled = true;
          await dispatched.apply([
            {
              kind: 'update',
              id: 'late-cancel-work',
              status: 'cancelled',
              terminalReason: '用户取消',
            },
          ]);
        }
        return result;
      },
    };
    const created: MemoryProposalInput[] = [];
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'late-cancel-work',
      lifecycleId: 'life-late-cancel',
      organizer: {
        organize: async () => [
          {
            operation: 'add',
            suggested: { scope: 'workspace', text: '不应进入候选箱' },
            reason: '取消竞态',
            source: INPUT.source,
          },
        ],
      },
      proposals: {
        create: async (proposal) => {
          created.push(proposal);
          return {} as never;
        },
      },
      onSettled: () => resolveFinished?.(),
    });

    await runtime.scheduler.schedule(INPUT);
    await finished;

    expect(created).toEqual([]);
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('多条候选写入途中取消时，已经开始的写入完成，但后续候选不得继续落盘', async () => {
    const raw = memoryStore();
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const created: MemoryProposalInput[] = [];
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'mid-write-work',
      lifecycleId: 'life-mid-write',
      organizer: {
        organize: async () => [
          {
            operation: 'add',
            suggested: { scope: 'workspace', text: '第一条候选' },
            reason: '取消边界',
            source: INPUT.source,
          },
          {
            operation: 'add',
            suggested: { scope: 'workspace', text: '第二条候选' },
            reason: '取消边界',
            source: INPUT.source,
          },
        ],
      },
      proposals: {
        create: async (proposal) => {
          created.push(proposal);
          if (created.length === 1) {
            await store.apply([
              {
                kind: 'update',
                id: 'mid-write-work',
                status: 'cancelled',
                terminalReason: '用户取消',
              },
            ]);
          }
          return {} as never;
        },
      },
      onSettled: () => resolveFinished?.(),
    });

    await runtime.scheduler.schedule(INPUT);
    await finished;

    expect(created.map((proposal) => proposal.id)).toEqual(['mid-write-work:0']);
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('下一轮关闭整理器后仍可取消上一轮正在写候选的任务', async () => {
    const raw = memoryStore();
    const executions = createMemoryProposalExecutionPool();
    const firstRegistry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const secondRegistry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const firstStore = dispatchingWorkStore({ store: raw, registry: firstRegistry });
    const secondStore = dispatchingWorkStore({ store: raw, registry: secondRegistry });
    const created: MemoryProposalInput[] = [];
    let activeSignal: AbortSignal | undefined;
    let resolveStarted: (() => void) | undefined;
    let resolveWrite: (() => void) | undefined;
    let resolveFinished: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const continueWrite = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const organizer = {
      organize: async () => [
        {
          operation: 'add' as const,
          suggested: { scope: 'workspace' as const, text: '第一条候选' },
          reason: '跨运行取消',
          source: INPUT.source,
        },
        {
          operation: 'add' as const,
          suggested: { scope: 'workspace' as const, text: '第二条候选' },
          reason: '跨运行取消',
          source: INPUT.source,
        },
      ],
    };
    const firstRuntime = createMemoryProposalWorkRuntime({
      store: () => firstStore,
      registry: firstRegistry,
      executions,
      newId: () => 'cross-run-work',
      lifecycleId: 'same-host',
      organizer,
      proposals: {
        create: async (proposal, signal) => {
          created.push(proposal);
          activeSignal = signal;
          if (created.length === 1) {
            resolveStarted?.();
            await continueWrite;
          }
          return {} as never;
        },
      },
      onSettled: () => resolveFinished?.(),
    });
    createMemoryProposalWorkRuntime({
      store: () => secondStore,
      registry: secondRegistry,
      executions,
      newId: () => 'unused',
      lifecycleId: 'same-host',
      organizer: undefined,
      proposals: { create: async () => ({}) as never },
    });

    await firstRuntime.scheduler.schedule(INPUT);
    await started;
    await secondStore.apply([
      {
        kind: 'update',
        id: 'cross-run-work',
        status: 'cancelled',
        terminalReason: '下一轮用户取消',
      },
    ]);
    resolveWrite?.();
    await finished;

    expect(activeSignal?.aborted).toBe(true);
    expect(created.map((proposal) => proposal.id)).toEqual(['cross-run-work:0']);
    expect((await raw.load())[0]).toMatchObject({ status: 'cancelled' });
  });

  it('拒绝非正数的整理超时配置', () => {
    expect(() =>
      createMemoryProposalWorkRuntime({
        store: () => undefined,
        registry: createWorkExecutorRegistry({ onStalled: () => undefined }),
        executions: createMemoryProposalExecutionPool(),
        organizer: { organize: async () => [] },
        proposals: { create: async () => ({}) as never },
        newId: () => 'unused',
        lifecycleId: 'life-invalid',
        organizerTimeoutMs: 0,
      }),
    ).toThrow('超时必须是正数');
  });

  it('先持久化完整整理输入，再执行模型，结果只进入候选箱并以完成终态收尾', async () => {
    const raw = memoryStore();
    const stalls: unknown[] = [];
    const registry = createWorkExecutorRegistry({ onStalled: (one) => void stalls.push(one) });
    const store = dispatchingWorkStore({ store: raw, registry });
    const created: MemoryProposalInput[] = [];
    let resolveFinished: (() => void) | undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'memory-work-1',
      lifecycleId: 'life-1',
      organizer: {
        organize: async () => [
          {
            operation: 'add',
            suggested: { scope: 'workspace', text: '构建使用 pnpm' },
            reason: '稳定约束',
            source: INPUT.source,
          },
        ],
      },
      proposals: {
        create: async (proposal) => {
          created.push(proposal);
          return {} as never;
        },
      },
      onSettled: () => resolveFinished?.(),
    });

    await runtime.scheduler.schedule(INPUT);
    const persistedBeforeCompletion = await raw.load();
    expect(persistedBeforeCompletion[0]?.assignee).toMatchObject({
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input: INPUT },
    });
    await finished;

    expect(created).toHaveLength(1);
    expect((await raw.load())[0]).toMatchObject({ status: 'done' });
    expect(stalls).toEqual([]);
  });

  it('模型失败写入 failed 终态；恢复会重新派发遗留的进行中工作项', async () => {
    const raw = memoryStore();
    await raw.apply([
      {
        kind: 'create',
        item: {
          id: 'orphan',
          title: '整理记忆候选',
          status: 'in_progress',
          scope: 'workspace',
          assignee: {
            kind: 'extension',
            extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
            params: { input: INPUT },
          },
          origin: { kind: 'model' },
        },
      },
    ]);
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    let settled = false;
    const runtime = createMemoryProposalWorkRuntime({
      store: () => raw,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'unused',
      lifecycleId: 'life-2',
      organizer: { organize: async () => Promise.reject(new Error('端点不可用')) },
      proposals: { create: async () => ({}) as never },
      onSettled: () => {
        settled = true;
      },
    });

    await runtime.recover();
    await expect.poll(() => settled).toBe(true);

    expect((await raw.load())[0]).toMatchObject({
      status: 'failed',
      terminalReason: expect.stringContaining('端点不可用'),
    });
  });

  it('恢复 pending 窗口并复用已持久化整理结果，以稳定候选标识避免重放重复', async () => {
    const raw = memoryStore();
    const proposal: MemoryProposalInput = {
      operation: 'add',
      suggested: { scope: 'workspace', text: '持久化结果' },
      reason: '恢复测试',
      source: INPUT.source,
    };
    await raw.apply([
      {
        kind: 'create',
        item: {
          id: 'recoverable',
          title: '整理记忆候选',
          status: 'pending',
          scope: 'workspace',
          assignee: {
            kind: 'extension',
            extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
            params: { input: INPUT, proposals: [proposal] },
          },
          origin: { kind: 'model' },
        },
      },
    ]);
    let organizerCalls = 0;
    const created: MemoryProposalInput[] = [];
    let settled = false;
    const registry = createWorkExecutorRegistry({ onStalled: () => undefined });
    const store = dispatchingWorkStore({ store: raw, registry });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry,
      executions: createMemoryProposalExecutionPool(),
      newId: () => 'unused',
      lifecycleId: 'life-3',
      organizer: {
        organize: async () => {
          organizerCalls += 1;
          return [];
        },
      },
      proposals: {
        create: async (input) => {
          created.push(input);
          return {} as never;
        },
      },
      onSettled: () => {
        settled = true;
      },
    });

    await runtime.recover();
    await expect.poll(() => settled).toBe(true);

    expect(organizerCalls).toBe(0);
    expect(created).toEqual([{ ...proposal, id: 'recoverable:0' }]);
    expect((await raw.load())[0]).toMatchObject({ status: 'done', lifecycleId: 'life-3' });
  });
});
