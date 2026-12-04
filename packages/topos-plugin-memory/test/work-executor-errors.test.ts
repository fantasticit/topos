import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';
import { describe, expect, it, vi } from 'vitest';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  createMemoryProposalExecutionPool,
  createMemoryProposalWorkRuntime,
  memoryProposalWorkExecutorProvider,
  type MemoryOrganizerInput,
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

function storeOf(initial: readonly WorkItem[] = []) {
  let items = initial;
  const operations: WorkOperation[][] = [];
  const store: WorkStore = {
    load: async () => items,
    apply: async (batch) => {
      operations.push([...batch]);
      let changed: readonly string[] = [];
      for (const operation of batch) {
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
  return { store, operations };
}

function item(
  id: string,
  assignee: WorkItem['assignee'] = {
    kind: 'extension',
    extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
    params: { input },
  },
): WorkItem {
  return {
    id,
    title: 'fixture',
    status: 'in_progress',
    scope: 'workspace',
    assignee,
    origin: { kind: 'model' },
  };
}

function executeFixture(current: WorkItem, overrides: Partial<MemoryProposalWorkOptions> = {}) {
  const run = {} as RunContext;
  const state = storeOf([current]);
  let resolveSettled!: () => void;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });
  createMemoryProposalWorkRuntime({
    run,
    organizer: { organize: async () => [] },
    proposals: { create: async () => undefined },
    lifecycleId: 'edge-life',
    executions: createMemoryProposalExecutionPool(),
    onSettled: resolveSettled,
    ...overrides,
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  void handle.ready?.({ tools: [] }, {
    extensions: { [WORK_CONFIG_KEY]: { store: state.store } },
  } as unknown as AgentConfig);
  return {
    ...state,
    settled,
    executor: handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!,
  };
}

describe('memory work 执行错误边界', () => {
  it('无 runtime 的 provider handle 可安全 dispose', () => {
    const handle = memoryProposalWorkExecutorProvider.create({ run: {} as RunContext, config: {} });
    expect(handle.executors).toEqual({});
    expect(() => handle.dispose()).not.toThrow();
  });

  it.each([
    ['非 extension assignee', item('self', { kind: 'self' })],
    [
      '缺少结构化输入',
      item('invalid-input', {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: { input: 'invalid' },
      }),
    ],
    [
      '持久化 proposals 不是数组',
      item('invalid-proposals', {
        kind: 'extension',
        extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
        params: { input, proposals: {} },
      }),
    ],
  ])('%s 时进入 failed 终态', async (_name, current) => {
    const fixture = executeFixture(current);
    fixture.executor.start(current);
    await fixture.settled;
    expect((await fixture.store.load())[0]).toMatchObject({ status: 'failed' });
  });

  it('执行登记时 signal 已取消则不调用 organizer 并正常 release', async () => {
    const current = item('pre-aborted');
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const release = vi.fn();
    const organize = vi.fn(async () => []);
    const fixture = executeFixture(current, {
      organizer: { organize },
      executions: {
        lifecycle: createMemoryProposalExecutionPool().lifecycle,
        start: () => ({ signal: controller.signal, abort: vi.fn(), release }),
        isRunning: () => true,
        wait: async () => undefined,
        cancel: vi.fn(),
        cancelAll: vi.fn(),
        assertOpen: vi.fn(),
        close: vi.fn(),
      },
    });
    fixture.executor.start(current);
    await fixture.settled;
    expect(organize).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });

  it('scheduler 缺省生成 id，并使用缺省协调键', async () => {
    const state = storeOf();
    const keys: string[] = [];
    const run = {} as RunContext;
    const runtime = createMemoryProposalWorkRuntime({
      run,
      organizer: { organize: async () => [] },
      proposals: { create: async () => undefined },
      lifecycleId: 'schedule-life',
      executions: createMemoryProposalExecutionPool(),
      coordinator: {
        runExclusive: async <T>(key: string, task: () => Promise<T>) => {
          keys.push(key);
          return await task();
        },
      },
    });
    const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
    void handle.ready?.({ tools: [] }, {
      extensions: { [WORK_CONFIG_KEY]: { store: state.store } },
    } as unknown as AgentConfig);
    await runtime.scheduler.schedule(input);
    const create = state.operations[0]?.[0];
    expect(create?.kind).toBe('create');
    if (create?.kind !== 'create') {
      throw new Error('expected create operation');
    }
    expect(create.item.id).toEqual(expect.any(String));
    expect(create.item.id.length).toBeGreaterThan(0);
    expect(keys).toEqual(['memory-proposal-work']);
  });
});
