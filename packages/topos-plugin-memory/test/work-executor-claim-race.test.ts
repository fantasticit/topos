import type { AgentConfig, RunContext } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  applyWorkOperation,
  type WorkApplyResult,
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

class MemoryWorkStore implements WorkStore {
  readonly operations: WorkOperation[][] = [];

  constructor(readonly items: WorkItem[] = []) {}

  async load(): Promise<readonly WorkItem[]> {
    return this.items;
  }

  async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
    this.operations.push([...operations]);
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

function runtimeFor(store: WorkStore) {
  const run = {} as RunContext;
  const organize = vi.fn(async () => []);
  const onProblem = vi.fn();
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const runtime = createMemoryProposalWorkRuntime({
    run,
    organizer: { organize },
    proposals: { create: async () => undefined },
    newId: () => 'work-1',
    lifecycleId: 'lifecycle-new',
    executions: createMemoryProposalExecutionPool(),
    now: () => 123,
    onProblem,
    onSettled: settle,
  });
  const handle = memoryProposalWorkExecutorProvider.create({ run, config: providerConfig(run) });
  void handle.ready?.({ tools: [] }, {
    extensions: { [WORK_CONFIG_KEY]: { store } },
  } as unknown as AgentConfig);
  const executor = handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!;
  return { runtime, executor, organize, onProblem, settled };
}

describe('memory proposal claim 竞态', () => {
  it('create 后外部改派时不会把新指派 claim 为进行中', async () => {
    const reassigned: WorkItem['assignee'] = {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input: { ...input, userText: '外部改派' } },
    };
    class ReassigningStore extends MemoryWorkStore {
      private calls = 0;

      override async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
        this.calls += 1;
        if (this.calls === 2) {
          expect(
            (await super.apply([{ kind: 'update', id: 'work-1', assignee: reassigned }])).ok,
          ).toBe(true);
        }
        return super.apply(operations);
      }
    }
    const store = new ReassigningStore();
    const { runtime } = runtimeFor(store);

    await runtime.scheduler.schedule(input);

    expect(store.items[0]).toMatchObject({ status: 'pending', assignee: reassigned });
    expect(store.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'in_progress',
        ifStatus: 'pending',
        ifAssignee: expect.objectContaining({ params: { input } }),
      }),
    ]);
  });

  it('恢复扫描后 pending 已受阻时保守跳过 claim', async () => {
    const pending = workItem({ id: 'stale-pending', status: 'pending' });
    const authoritative = new MemoryWorkStore([pending]);
    let firstLoad = true;
    const interleaved: WorkStore = {
      load: async () => {
        const snapshot = [...(await authoritative.load())];
        if (firstLoad) {
          firstLoad = false;
          expect(
            (
              await authoritative.apply([
                {
                  kind: 'update',
                  id: pending.id,
                  status: 'blocked',
                  blockReason: { kind: 'awaiting-user', requestId: 'request-1' },
                },
              ])
            ).ok,
          ).toBe(true);
        }
        return snapshot;
      },
      apply: (operations) => authoritative.apply(operations),
    };
    const fixture = runtimeFor(interleaved);

    await fixture.runtime.recover();

    expect(authoritative.items[0]).toMatchObject({
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'request-1' },
    });
    expect(fixture.organize).not.toHaveBeenCalled();
    expect(fixture.onProblem).not.toHaveBeenCalled();
    expect(authoritative.operations.at(-1)).toEqual([
      expect.objectContaining({
        status: 'in_progress',
        ifStatus: 'pending',
        ifAssignee: pending.assignee,
      }),
    ]);
  });

  it('恢复扫描后 in_progress 已改派时保守跳过 adoption', async () => {
    const orphan = workItem({
      id: 'stale-adoption',
      status: 'in_progress',
      lifecycleId: 'old-lifecycle',
    });
    const reassigned: WorkItem['assignee'] = {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input: { ...input, assistantText: '外部接管' } },
    };
    const authoritative = new MemoryWorkStore([orphan]);
    let firstLoad = true;
    const interleaved: WorkStore = {
      load: async () => {
        const snapshot = [...(await authoritative.load())];
        if (firstLoad) {
          firstLoad = false;
          expect(
            (await authoritative.apply([{ kind: 'update', id: orphan.id, assignee: reassigned }]))
              .ok,
          ).toBe(true);
        }
        return snapshot;
      },
      apply: (operations) => authoritative.apply(operations),
    };
    const fixture = runtimeFor(interleaved);

    await fixture.runtime.recover();

    expect(authoritative.items[0]).toMatchObject({
      status: 'in_progress',
      lifecycleId: 'old-lifecycle',
      assignee: reassigned,
    });
    expect(fixture.organize).not.toHaveBeenCalled();
    expect(fixture.onProblem).not.toHaveBeenCalled();
    expect(authoritative.operations.at(-1)).toEqual([
      expect.objectContaining({
        lifecycleId: 'lifecycle-new',
        ifStatus: 'in_progress',
        ifAssignee: orphan.assignee,
      }),
    ]);
  });

  it('claim 后到执行首次读取前已改派时不执行新指派', async () => {
    const claimed = workItem({
      id: 'reassigned-before-execute',
      status: 'in_progress',
      lifecycleId: 'lifecycle-new',
    });
    const reassigned: WorkItem['assignee'] = {
      kind: 'extension',
      extKind: MEMORY_PROPOSAL_ASSIGNEE_KIND,
      params: { input: { ...input, userText: '新的执行尝试' } },
    };
    const authoritative = new MemoryWorkStore([claimed]);
    let releaseLoad!: () => void;
    const loadReleased = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    let markLoadEntered!: () => void;
    const loadEntered = new Promise<void>((resolve) => {
      markLoadEntered = resolve;
    });
    const interleaved: WorkStore = {
      load: async () => {
        markLoadEntered();
        await loadReleased;
        return authoritative.load();
      },
      apply: (operations) => authoritative.apply(operations),
    };
    const fixture = runtimeFor(interleaved);

    fixture.executor.start(claimed);
    await loadEntered;
    expect(
      (await authoritative.apply([{ kind: 'update', id: claimed.id, assignee: reassigned }])).ok,
    ).toBe(true);
    releaseLoad();
    await fixture.settled;

    expect(authoritative.items[0]).toMatchObject({
      status: 'in_progress',
      assignee: reassigned,
    });
    expect(fixture.organize).not.toHaveBeenCalled();
    expect(fixture.executor.isRunning?.(claimed)).toBe(false);
  });
});
