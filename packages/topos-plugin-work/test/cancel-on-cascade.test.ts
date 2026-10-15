/**
 * **级联收尾要真的把在跑的东西掐掉**，三种执行者一视同仁。
 *
 * ## 它替掉的是什么
 *
 * 此前这条线是 `work/cancel-on-cascade.ts`：一个**只认 `job`** 的 `WorkStore` 装饰器，
 * 握着一个 `JobManager`，**全仓零生产调用者**——也就是说级联取消一直只改状态、
 * 不掐进程（「账上写着取消了、CPU 还在烧」）。D5 把 `subagent` / `member` 换成信封
 * 之后，那份装饰器连形状都不对了：成员被级联收尾时它一个字都做不了。
 *
 * 现在「掐」与「起」出自**同一处登记**（`WorkExecutor.cancel` 与 `start` 配对），
 * 由 `dispatchingWorkStore` 对临界区产出的 `result.cancelledAttempts` 调用。于是三种执行者走同一条路，
 * 而"某一种漏了 `cancel`"变成一个看得见的可选字段。
 *
 * ## 判据落在哪
 *
 * 落在**执行体收到了哪几条项**上，不落在"我调了 `registry.cancel`"：后者在
 * `cancelledAttempts` 丢失、或者把 `changed` 当成取消证据时照样绿——而那两种恰恰是这条线
 * 最容易接错的地方（只有从 `in_progress` 实际转为取消的原 attempt 才需要停止）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';

import { dispatchingWorkStore } from '@/dispatch';
import { createWorkExecutorRegistry } from '@/executors';
import { createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import type { WorkItem, WorkStore } from '@/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const EXT_KIND = 'topos-test.runner';

function itemOf(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...patch,
  };
}

interface Harness {
  readonly store: WorkStore;
  /** 被掐掉的那些：`[标识, 原因]`，按顺序。 */
  readonly cancelled: [string, string][];
  readonly failures: string[];
}

async function makeStore(cancel?: () => void): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-cascade-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const cancelled: [string, string][] = [];
  const failures: string[] = [];
  const registry = createWorkExecutorRegistry({
    onStalled: () => undefined,
    onCancelFailed: (workId) => failures.push(workId),
    executors: {
      job: {
        start: () => undefined,
        cancel: (item, reason) => {
          cancelled.push([item.id, reason]);
          cancel?.();
        },
      },
      [EXT_KIND]: {
        start: () => undefined,
        cancel: (item, reason): void => void cancelled.push([item.id, reason]),
      },
    },
  });
  return { store: dispatchingWorkStore({ store: raw, registry }), cancelled, failures };
}

describe('级联收尾把在跑的东西掐掉', () => {
  it('取消父项 → 子树里作业与扩展执行者各自被掐，且带着树上那句终结原因', async () => {
    const { store, cancelled } = await makeStore();
    await store.apply([
      { kind: 'create', item: itemOf('root', { parallelChildren: true }) },
      {
        kind: 'create',
        item: itemOf('j1', { parentId: 'root', assignee: { kind: 'job', command: 'sleep 9' } }),
      },
      {
        kind: 'create',
        item: itemOf('x1', {
          parentId: 'root',
          assignee: { kind: 'extension', extKind: EXT_KIND, params: {} },
        }),
      },
    ]);
    await store.apply([
      { kind: 'update', id: 'j1', status: 'in_progress' },
      { kind: 'update', id: 'x1', status: 'in_progress' },
    ]);

    const result = await store.apply([
      { kind: 'update', id: 'root', status: 'cancelled', terminalReason: '这条线整体作废' },
    ]);

    expect(result.ok).toBe(true);
    // 判据是**掐了哪两条**：只掐 `job` 那一条就是外置之前那个只认 job 的装饰器。
    expect(cancelled.map(([id]) => id).sort()).toEqual(['j1', 'x1']);
    /*
     * 原因**原样来自树上那一项自己的 `terminalReason`**，不是本层编一句、也不是父项
     * 那句话——树给子项写的是「父项 root 进入 cancelled，本项被级联收尾」，
     * 而执行体要据它分辨"被撤回"与"自己失败了"。断"提到了父项标识"而不是整句：
     * 那句话是自由文本，钉整句等于钉文案。
     */
    expect(cancelled.every(([, reason]) => reason.includes('root'))).toBe(true);
    expect(cancelled.every(([, reason]) => reason.includes('cancelled'))).toBe(true);
  });

  /**
   * **只认真实运行过的取消证据，不认 `changed`。**
   *
   * 尚未启动的项被取消时没有执行体可掐；把全部 `changed` 当判据的话，这条会红。
   */
  it('尚未运行的项即使被显式取消也没有执行体可掐', async () => {
    const { store, cancelled } = await makeStore();
    await store.apply([
      {
        kind: 'create',
        item: itemOf('j1', { assignee: { kind: 'job', command: 'sleep 9' } }),
      },
    ]);

    await store.apply([{ kind: 'update', id: 'j1', status: 'cancelled' }]);

    expect(cancelled).toEqual([]);
  });

  it('已经在运行的项被显式取消时，正常更新路径会通知它自己的执行体', async () => {
    const { store, cancelled } = await makeStore();
    await store.apply([
      {
        kind: 'create',
        item: itemOf('running', {
          assignee: { kind: 'extension', extKind: EXT_KIND, params: {} },
        }),
      },
    ]);
    await store.apply([{ kind: 'update', id: 'running', status: 'in_progress' }]);

    await store.apply([
      { kind: 'update', id: 'running', status: 'cancelled', terminalReason: '用户取消' },
    ]);

    expect(cancelled).toEqual([['running', '用户取消']]);
  });

  /**
   * **掐不掉不让写入失败。** 写入已经成功了，此刻抛错只会让调用方以为整批没生效，
   * 从而重试一次已经落盘的操作。失败经 `onCancelFailed` 如实报出去。
   */
  it('执行体掐的时候炸了：写入照样成功，失败从专用出口说出去', async () => {
    const { store, cancelled, failures } = await makeStore(() => {
      throw new Error('进程早没了');
    });
    await store.apply([
      { kind: 'create', item: itemOf('root', { parallelChildren: true }) },
      {
        kind: 'create',
        item: itemOf('j1', { parentId: 'root', assignee: { kind: 'job', command: 'sleep 9' } }),
      },
    ]);
    await store.apply([{ kind: 'update', id: 'j1', status: 'in_progress' }]);

    const result = await store.apply([{ kind: 'update', id: 'root', status: 'cancelled' }]);

    expect(result.ok).toBe(true);
    expect(failures).toEqual(['j1']);
    // 防空头支票：它确实走到了那条执行体上。
    expect(cancelled.map(([id]) => id)).toEqual(['j1']);
  });

  /**
   * **`self` 项没有执行体是正常形态，不进任何报警出口。**
   *
   * 级联收尾会扫一整棵子树，里面绝大多数是 `self`。把"本来就没有执行体"报成事故，
   * 会让每一次级联取消刷出一堆假警报，真正那条（掐不掉）就淹没在里面了。
   */
  it('子树里的 self 项不产生任何掐的动作，也不报警', async () => {
    const { store, cancelled, failures } = await makeStore();
    await store.apply([
      { kind: 'create', item: itemOf('root', { parallelChildren: true }) },
      { kind: 'create', item: itemOf('s1', { parentId: 'root' }) },
    ]);

    await store.apply([{ kind: 'update', id: 'root', status: 'cancelled' }]);

    expect([cancelled, failures]).toEqual([[], []]);
  });
});
