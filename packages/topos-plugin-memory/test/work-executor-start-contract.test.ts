import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  createMemoryProposalExecutionPool,
  createMemoryProposalWorkRuntime,
  memoryProposalWorkExecutorProvider,
  type MemoryOrganizer,
  type MemoryProposalExecutionPool,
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

function item(id = 'memory-work'): WorkItem {
  return {
    id,
    title: '整理记忆候选',
    status: 'in_progress',
    scope: 'workspace',
    assignee: {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input: { userText: '事实', assistantText: '结论', relatedMemories: [] } },
    },
    origin: { kind: 'model' },
  };
}

function storeOf(initial: WorkItem): WorkStore {
  let items: readonly WorkItem[] = [initial];
  return {
    load: async () => items,
    apply: async (operations: readonly WorkOperation[]) => {
      let changed: readonly string[] = [];
      for (const operation of operations) {
        const result = applyWorkOperation(items, operation);
        if (!result.ok) {
          return result;
        }
        items = result.items;
        changed = result.changed;
      }
      return { ok: true, items, changed };
    },
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function executorFixture(options: {
  readonly organizer: MemoryOrganizer | undefined;
  readonly store: WorkStore | undefined;
  readonly executions?: MemoryProposalExecutionPool;
  readonly onSettled?: () => void;
}) {
  const run = {} as RunContext;
  const executions = options.executions ?? createMemoryProposalExecutionPool();
  createMemoryProposalWorkRuntime({
    run,
    organizer: options.organizer,
    proposals: { create: async () => undefined },
    lifecycleId: 'memory-life',
    executions,
    onSettled: options.onSettled,
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  if (options.store !== undefined) {
    void handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store: options.store } },
    } as unknown as AgentConfig);
  }
  const executor = handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!;
  return { executor, executions };
}

describe('Memory WorkExecutor 启动契约', () => {
  it('organizer 未配置时同步拒绝，且不伪报正在运行', () => {
    const current = item();
    const fixture = executorFixture({ organizer: undefined, store: storeOf(current) });

    expect(() => fixture.executor.start(current)).toThrow('未配置记忆候选整理器');
    expect(fixture.executor.isRunning?.(current)).toBe(false);
  });

  it('store 缺失时同步拒绝，且不占用 execution', () => {
    const current = item();
    const fixture = executorFixture({
      organizer: { organize: async () => [] },
      store: undefined,
    });

    expect(() => fixture.executor.start(current)).toThrow('找不到任务存储');
    expect(fixture.executor.isRunning?.(current)).toBe(false);
  });

  it('execution 已被占用时同步拒绝，并精确报告仍在运行', () => {
    const current = item();
    const executions = createMemoryProposalExecutionPool();
    const occupied = executions.start(current)!;
    const fixture = executorFixture({
      organizer: { organize: async () => [] },
      store: storeOf(current),
      executions,
    });

    expect(() => fixture.executor.start(current)).toThrow('已有候选整理在运行');
    expect(fixture.executor.isRunning?.(current)).toBe(true);
    occupied.release();
  });

  it('同标识旧指派仍在收尾时，不把它误认成改参后的新指派', () => {
    const previous = item();
    const reassigned: WorkItem = {
      ...previous,
      assignee: {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: { input: { userText: '新事实', assistantText: '新结论', relatedMemories: [] } },
      },
    };
    const executions = createMemoryProposalExecutionPool();
    const occupied = executions.start(previous)!;
    executions.cancel(previous, new Error('旧指派已取消'));
    const fixture = executorFixture({
      organizer: { organize: async () => [] },
      store: storeOf(reassigned),
      executions,
    });

    expect(() => fixture.executor.start(reassigned)).toThrow('已有候选整理在运行');
    expect(fixture.executor.isRunning?.(reassigned)).toBe(false);
    expect(fixture.executor.isRunning?.(previous)).toBe(true);
    occupied.release();
  });

  it('同 lifecycle 同指派重开后，旧 attempt 不冒充新 attempt 且不接受新轮取消', () => {
    const previous = {
      ...item('reopened-same-assignee'),
      lifecycleId: 'same-life',
      attempt: 1,
    } as WorkItem;
    const reopened = { ...previous, attempt: 2 } as WorkItem;
    const executions = createMemoryProposalExecutionPool();
    const occupied = executions.start(previous)!;

    expect(executions.isRunning(previous)).toBe(true);
    expect(executions.isRunning(reopened)).toBe(false);
    executions.cancel(reopened, new Error('取消新轮'));
    expect(occupied.signal.aborted).toBe(false);
    const adopted = { ...previous, lifecycleId: 'new-life' };
    expect(executions.isRunning(adopted)).toBe(false);
    executions.cancel(adopted, new Error('新运行时接管'));
    expect(occupied.signal.aborted).toBe(false);

    occupied.release();
  });

  it('正常启动在 start 返回前完成占位，收尾后释放', async () => {
    const current = item();
    const organizerEntered = deferred();
    const organizerRelease = deferred<readonly []>();
    const settled = deferred();
    const fixture = executorFixture({
      organizer: {
        organize: async () => {
          organizerEntered.resolve();
          return await organizerRelease.promise;
        },
      },
      store: storeOf(current),
      onSettled: settled.resolve,
    });

    expect(fixture.executor.start(current)).toBeUndefined();
    expect(fixture.executor.isRunning?.(current)).toBe(true);
    await organizerEntered.promise;
    organizerRelease.resolve([]);
    await settled.promise;
    expect(fixture.executor.isRunning?.(current)).toBe(false);
  });

  it('真正启动后的异步失败由 Memory 写入 failed 并释放占位', async () => {
    const current = item();
    const store = storeOf(current);
    const settled = deferred();
    const fixture = executorFixture({
      organizer: { organize: async () => Promise.reject(new Error('organizer failure')) },
      store,
      onSettled: settled.resolve,
    });

    expect(fixture.executor.start(current)).toBeUndefined();
    await settled.promise;
    expect((await store.load())[0]).toMatchObject({ status: 'failed' });
    expect(fixture.executor.isRunning?.(current)).toBe(false);
  });

  it('旧执行的迟到 done 不覆盖同 lifecycle 同指派重开的新 attempt', async () => {
    const previous: WorkItem = {
      ...item('reopened'),
      lifecycleId: 'same-life',
      attempt: 1,
      assignee: {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: {
          input: { userText: '旧事实', assistantText: '旧结论', relatedMemories: [] },
          proposals: [],
        },
      },
    };
    const authoritative = storeOf(previous);
    const doneEntered = deferred();
    const releaseDone = deferred();
    const intercepted: WorkStore = {
      load: () => authoritative.load(),
      apply: async (operations) => {
        if (
          operations.some((operation) => operation.kind === 'update' && operation.status === 'done')
        ) {
          doneEntered.resolve();
          await releaseDone.promise;
        }
        return await authoritative.apply(operations);
      },
    };
    const settled = deferred();
    const fixture = executorFixture({
      organizer: { organize: async () => [] },
      store: intercepted,
      onSettled: settled.resolve,
    });

    fixture.executor.start(previous);
    await doneEntered.promise;
    expect(
      (await authoritative.apply([{ kind: 'update', id: previous.id, status: 'cancelled' }])).ok,
    ).toBe(true);
    expect((await authoritative.apply([{ kind: 'reopen', id: previous.id }])).ok).toBe(true);
    expect(
      (await authoritative.apply([{ kind: 'update', id: previous.id, status: 'in_progress' }])).ok,
    ).toBe(true);
    releaseDone.resolve();
    await settled.promise;

    expect((await authoritative.load())[0]).toMatchObject({
      status: 'in_progress',
      assignee: previous.assignee,
      attempt: 2,
    });
  });

  it('新 runtime 接管同 generation 后，旧 runtime 的迟到 done 不覆盖接管结果', async () => {
    const previous = {
      ...item('adopted'),
      lifecycleId: 'old-life',
      attempt: 1,
      assignee: {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: {
          input: { userText: '事实', assistantText: '结论', relatedMemories: [] },
          proposals: [],
        },
      },
    } as WorkItem;
    const authoritative = storeOf(previous);
    const doneEntered = deferred();
    const releaseDone = deferred();
    const settled = deferred();
    const intercepted: WorkStore = {
      load: () => authoritative.load(),
      apply: async (operations) => {
        if (
          operations.some((operation) => operation.kind === 'update' && operation.status === 'done')
        ) {
          doneEntered.resolve();
          await releaseDone.promise;
        }
        return authoritative.apply(operations);
      },
    };
    const fixture = executorFixture({
      organizer: { organize: async () => [] },
      store: intercepted,
      onSettled: settled.resolve,
    });

    fixture.executor.start(previous);
    await doneEntered.promise;
    expect(
      (await authoritative.apply([{ kind: 'update', id: previous.id, lifecycleId: 'new-life' }]))
        .ok,
    ).toBe(true);
    releaseDone.resolve();
    await settled.promise;

    expect((await authoritative.load())[0]).toMatchObject({
      status: 'in_progress',
      lifecycleId: 'new-life',
      attempt: 1,
    });
  });
});
