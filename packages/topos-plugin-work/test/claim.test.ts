/**
 * 盖章：一条项**进入进行中**那一刻，谁在跑它这件事要落到盘上。
 *
 * 这一层此前整个不存在，代价是产线上没有任何一条项带得出持有者，于是孤儿判定恒为空表
 * ——判定、回收、留痕、接线连同它们的用例，全部在测一件不会发生的事。因此这份用例的
 * 判据一律落在**盘上那一条记录**上，不落在"装饰器有没有被调用"。
 *
 * 走真的 `createWorkStore` + 真本地事件存储 + 真临时目录：盖章要与状态**同一次落盘**，
 * 而"同一次"这件事只有真存储答得清（替身怎么写都是一次）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import { claimingWorkStore } from '@/claim';
import { createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import type { WorkItem, WorkOperation, WorkStore } from '@/types';

const HERE = 'life-now';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly store: WorkStore;
  /** 真存储**实际收到**的那几批操作。改写是不是发生在落盘之前，只有它答得出。 */
  readonly seen: WorkOperation[][];
}

async function makeHarness(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-claim-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const seen: WorkOperation[][] = [];
  const recorded: WorkStore = {
    load: () => raw.load(),
    apply: (operations) => {
      seen.push([...operations]);
      return raw.apply(operations);
    },
  };
  return { store: claimingWorkStore({ store: recorded, lifecycleId: HERE }), seen };
}

function item(id: string, overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `活 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'extension', extKind: 'demo.worker', params: { who: id } },
    origin: { kind: 'model' },
    ...overrides,
  };
}

async function loadOne(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((one) => one.id === id);
}

describe('进入进行中那一刻盖章', () => {
  it('推进到进行中的项带上了本实例的标识', async () => {
    const harness = await makeHarness();
    await harness.store.apply([{ kind: 'create', item: item('w1') }]);

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect((await loadOne(harness.store, 'w1'))?.lifecycleId).toBe(HERE);
  });

  it('盖章与状态在**同一批**操作里到达存储——不是推进之后再补一次写', async () => {
    const harness = await makeHarness();
    await harness.store.apply([{ kind: 'create', item: item('w1') }]);
    harness.seen.length = 0;

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    /*
     * 判据落在**存储收到几批**上。分两次写的话，两次之间死掉的进程会留下一条
     * 「在进行中、没有持有者」的记录——那正是孤儿判定唯一判不出来的形状，
     * 也就是说，那个窗口里崩溃留下的项恰恰是这一层要救的那种项。
     */
    expect(harness.seen).toHaveLength(1);
    expect(harness.seen[0]).toEqual([
      { kind: 'update', id: 'w1', status: 'in_progress', lifecycleId: HERE },
    ]);
  });

  it('后台作业项同样在这一层盖章——作业管理器不必也不该收这个标识', async () => {
    const harness = await makeHarness();
    await harness.store.apply([
      { kind: 'create', item: item('w1', { assignee: { kind: 'job', command: 'echo hi' } }) },
    ]);

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    /*
     * `JobManagerOptions` 从前有一个必填的 `lifecycleId`，而 `job.ts` 一次都没读过它
     * （它是给搬走前的 `orphanJobsOf` 留的）。摘掉它不丢任何东西的理由就是这一条：
     * 盖章与执行者的种类无关，作业项走的是与成员、子代理**同一层**。
     */
    expect((await loadOne(harness.store, 'w1'))?.lifecycleId).toBe(HERE);
  });

  it('不是"进入进行中"的操作一个字都不改', async () => {
    const harness = await makeHarness();
    await harness.store.apply([{ kind: 'create', item: item('w1') }]);
    harness.seen.length = 0;

    await harness.store.apply([{ kind: 'update', id: 'w1', title: '换个标题' }]);
    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'done' }]);

    expect(harness.seen).toEqual([
      [{ kind: 'update', id: 'w1', title: '换个标题' }],
      [{ kind: 'update', id: 'w1', status: 'done' }],
    ]);
    // 一条从没进过进行中的项**不该**带持有者：带了就会在下一次冷启动时被误判成孤儿。
    expect((await loadOne(harness.store, 'w1'))?.lifecycleId).toBeUndefined();
  });

  it('调用方自己传的标识不作数——持有者只有一个诚实的来源', async () => {
    const harness = await makeHarness();
    await harness.store.apply([{ kind: 'create', item: item('w1') }]);

    await harness.store.apply([
      { kind: 'update', id: 'w1', status: 'in_progress', lifecycleId: 'life-别人' },
    ]);

    // 手抄一个标识进来，那一项会假装属于一个不存在的实例（永远收不掉）
    // 或假装属于别人（被误收）。两种都不许发生。
    expect((await loadOne(harness.store, 'w1'))?.lifecycleId).toBe(HERE);
  });

  it('批量里只改该改的那一条，其余原样透传', async () => {
    const harness = await makeHarness();
    await harness.store.apply([
      {
        kind: 'create',
        item: item('root', { parallelChildren: true, assignee: { kind: 'self' } }),
      },
      { kind: 'create', item: item('w1', { parentId: 'root' }) },
      { kind: 'create', item: item('w2', { parentId: 'root' }) },
    ]);
    harness.seen.length = 0;

    await harness.store.apply([
      { kind: 'update', id: 'w1', status: 'in_progress' },
      { kind: 'update', id: 'w2', detail: '还没轮到它' },
    ]);

    expect(harness.seen[0]).toEqual([
      { kind: 'update', id: 'w1', status: 'in_progress', lifecycleId: HERE },
      { kind: 'update', id: 'w2', detail: '还没轮到它' },
    ]);
    expect((await loadOne(harness.store, 'w2'))?.lifecycleId).toBeUndefined();
  });
});
