import { describe, expect, it } from 'vitest';
import {
  applyWorkOperations,
  sameWorkAssignee,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { createSubagentRegistry, type SubagentLaunchOutcome } from '@/registry.js';
import { subagentAssignee } from '@/types.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function memoryStore(): WorkStore {
  let items: readonly WorkItem[] = [];
  return {
    async load() {
      return items;
    },
    async apply(operations) {
      const result = applyWorkOperations(items, operations);
      if (result.ok) {
        items = result.items;
      }
      return result;
    },
  };
}

async function reopenSameExecution(store: WorkStore, id: string): Promise<void> {
  await store.apply([{ kind: 'update', id, status: 'failed' }]);
  await store.apply([{ kind: 'reopen', id }]);
  await store.apply([{ kind: 'update', id, status: 'in_progress' }]);
}

describe('子代理迟到结算的原子前态', () => {
  it('执行结果回来前已改派时，不覆盖新负责人也不投递旧报告', async () => {
    const store = memoryStore();
    const done = deferred<SubagentLaunchOutcome>();
    const reports: unknown[] = [];
    const registry = createSubagentRegistry({
      store,
      lifecycleId: 'life',
      launch: () => ({ done: done.promise, abort() {} }),
      onSettled: (report) => {
        reports.push(report);
      },
    });
    await registry.start({ id: 'child', expert: 'researcher', task: '调查' });
    await store.apply([{ kind: 'update', id: 'child', assignee: subagentAssignee('reviewer') }]);

    done.resolve({ ok: true, summary: '迟到结果' });
    await registry.waitFor();

    const current = (await store.load()).find((item) => item.id === 'child');
    expect(current?.status).toBe('in_progress');
    expect(
      current !== undefined && sameWorkAssignee(current.assignee, subagentAssignee('reviewer')),
    ).toBe(true);
    expect(reports).toEqual([]);
  });

  it('同步启动失败写回前已改派时，不覆盖新负责人', async () => {
    const raw = memoryStore();
    let reassigned = false;
    const store: WorkStore = {
      load: () => raw.load(),
      async apply(operations) {
        if (
          !reassigned &&
          operations.some(
            (operation) => operation.kind === 'update' && operation.status === 'failed',
          )
        ) {
          reassigned = true;
          await raw.apply([
            { kind: 'update', id: 'child', assignee: subagentAssignee('reviewer') },
          ]);
        }
        return raw.apply(operations);
      },
    };
    const registry = createSubagentRegistry({
      store,
      lifecycleId: 'life',
      launch: () => {
        throw new Error('同步失败');
      },
    });

    await expect(
      registry.start({ id: 'child', expert: 'researcher', task: '调查' }),
    ).rejects.toThrow();
    const current = (await store.load()).find((item) => item.id === 'child');
    expect(current?.status).toBe('in_progress');
    expect(
      current !== undefined && sameWorkAssignee(current.assignee, subagentAssignee('reviewer')),
    ).toBe(true);
  });

  it('同 lifecycle 与 assignee 重开后，旧执行迟到结算不覆盖新 attempt', async () => {
    const store = memoryStore();
    const done = deferred<SubagentLaunchOutcome>();
    const reports: unknown[] = [];
    const registry = createSubagentRegistry({
      store,
      lifecycleId: 'life',
      launch: () => ({ done: done.promise, abort() {} }),
      onSettled: (report) => {
        reports.push(report);
      },
    });
    await registry.start({ id: 'child', expert: 'researcher', task: '调查' });
    await reopenSameExecution(store, 'child');

    done.resolve({ ok: true, summary: '旧尝试的迟到结果' });
    await registry.waitFor();

    expect((await store.load()).find((item) => item.id === 'child')).toMatchObject({
      status: 'in_progress',
      attempt: 2,
    });
    expect(reports).toEqual([]);
  });

  it('同 lifecycle 与 assignee 重开后，同步启动失败不覆盖新 attempt', async () => {
    const raw = memoryStore();
    let reopened = false;
    const store: WorkStore = {
      load: () => raw.load(),
      async apply(operations) {
        if (
          !reopened &&
          operations.some(
            (operation) => operation.kind === 'update' && operation.status === 'failed',
          )
        ) {
          reopened = true;
          await reopenSameExecution(raw, 'child');
        }
        return raw.apply(operations);
      },
    };
    const registry = createSubagentRegistry({
      store,
      lifecycleId: 'life',
      launch: () => {
        throw new Error('同步失败');
      },
    });

    await expect(
      registry.start({ id: 'child', expert: 'researcher', task: '调查' }),
    ).rejects.toThrow();
    expect((await store.load()).find((item) => item.id === 'child')).toMatchObject({
      status: 'in_progress',
      attempt: 2,
    });
  });
});
