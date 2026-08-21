/**
 * 工作项进了「进行中」，**就得真的有东西在跑它**。
 *
 * 今天没有：`WorkAssignee` 的四种里只有 `self` 真的跑（那就是 agent 自己），
 * `job` 与 `member` 都空着——一条指派出去的项被推进到 `in_progress` 之后安静地
 * 永远停在那儿，没有任何一处报错。`work/executors.ts` 回答了"该由谁跑"，
 * 本文件钉的是"什么时候问"。
 *
 * 三条判据，每一条都对应一种"安静地不跑"的方式：
 *
 *  1. **`update` 推进到进行中才派**，`create` 不派——子代理的项是**建出来就已经在跑**的
 *     （`subagent/registry.ts` 直接 `create` 一条 `in_progress`），再派一次就是起两次。
 *  2. **本来就在进行中的项，再更新一次不重派**。树允许对进行中的项改标题；那次更新
 *     不是一次"进入"，而按操作字面判的写法会把它当成一次。
 *  3. **被拒的操作一个都不派**：那次什么都没落盘，而起进程是不可回滚的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { dispatchingWorkStore } from '@/dispatch';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import { createWorkExecutorRegistry, type StalledWorkDispatch } from '@/executors';
import { createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import type { WorkItem, WorkStore } from '@/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly store: WorkStore;
  /** 被真的派出去的工作项标识，按顺序。 */
  readonly started: string[];
  readonly stalled: StalledWorkDispatch[];
}

async function makeStore(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-dispatch-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const started: string[] = [];
  const stalled: StalledWorkDispatch[] = [];
  const registry = createWorkExecutorRegistry({
    onStalled: (one) => stalled.push(one),
    executors: {
      job: {
        start: (item) => {
          started.push(item.id);
        },
      },
      member: {
        start: (item) => {
          started.push(item.id);
        },
      },
    },
  });
  return { store: dispatchingWorkStore({ store: raw, registry }), started, stalled };
}

function itemOf(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: id,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...patch,
  } as WorkItem;
}

describe('推进到进行中时派活', () => {
  it('指派给成员的项进了进行中，执行体真的被叫起来', async () => {
    const harness = await makeStore();
    await harness.store.apply([
      {
        kind: 'create',
        item: itemOf('w1', {
          assignee: { kind: 'extension', extKind: 'member', params: { member: '撰稿' } },
        }),
      },
    ]);

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect(harness.started).toEqual(['w1']);
  });

  it('后台作业同样——它等这条路等了两个阶段', async () => {
    const harness = await makeStore();
    await harness.store.apply([
      { kind: 'create', item: itemOf('w1', { assignee: { kind: 'job', command: 'echo hi' } }) },
    ]);

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect(harness.started).toEqual(['w1']);
  });

  it('自己做的项一个执行体都不叫，也不报停摆——那是正常形态', async () => {
    const harness = await makeStore();
    await harness.store.apply([{ kind: 'create', item: itemOf('w1') }]);

    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect(harness.started).toEqual([]);
    expect(harness.stalled).toEqual([]);
  });

  /**
   * 子代理的项是 `subagent/registry.ts` **直接建成 `in_progress`** 的——那一刻它已经
   * 在跑了。按"落盘之后状态是 in_progress"判的写法会在这里再派一次，也就是起两次。
   */
  it('建出来就是进行中的项不派——它已经在跑了', async () => {
    const harness = await makeStore();

    await harness.store.apply([
      {
        kind: 'create',
        item: itemOf('sub-1', {
          status: 'in_progress',
          assignee: {
            kind: 'extension',
            extKind: 'subagent',
            params: { expert: 'scout', mode: 'one-shot' },
          },
        }),
      },
    ]);

    expect(harness.started).toEqual([]);
    expect(harness.stalled).toEqual([]);
  });

  it('本来就在进行中的项，改个标题不重派', async () => {
    const harness = await makeStore();
    await harness.store.apply([
      { kind: 'create', item: itemOf('w1', { assignee: { kind: 'job', command: 'x' } }) },
    ]);
    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    await harness.store.apply([{ kind: 'update', id: 'w1', title: '换个名字' }]);
    await harness.store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect(harness.started).toEqual(['w1']);
  });

  it('被拒的操作一个都不派——那次什么都没落盘，而起进程不可回滚', async () => {
    const harness = await makeStore();
    await harness.store.apply([
      { kind: 'create', item: itemOf('a', { assignee: { kind: 'job', command: 'x' } }) },
    ]);
    await harness.store.apply([
      { kind: 'create', item: itemOf('b', { assignee: { kind: 'job', command: 'y' } }) },
    ]);
    await harness.store.apply([{ kind: 'update', id: 'a', status: 'in_progress' }]);

    // 同层已经有 a 在跑，b 会被 `layer-busy` 拒。
    const rejected = await harness.store.apply([
      { kind: 'update', id: 'b', status: 'in_progress' },
    ]);

    expect(rejected.ok).toBe(false);
    expect(harness.started).toEqual(['a']);
  });

  it('没登记执行体的种类如实报停摆，而不是安静地放过去', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-work-dispatch-'));
    roots.push(root);
    const events = createLocalEventStore({ root }) as EventStore<unknown>;
    const raw = createWorkStore({
      session: { sessionId: 's1', streamId: 'session-s1', store: events },
      workspaceStore: events,
      applyOperation: applyWorkOperation,
    });
    const stalled: StalledWorkDispatch[] = [];
    // 一个执行体都没登记：这正是今天的现状，而今天它一声不吭。
    const store = dispatchingWorkStore({
      store: raw,
      registry: createWorkExecutorRegistry({ onStalled: (one) => stalled.push(one) }),
    });
    await store.apply([
      {
        kind: 'create',
        item: itemOf('w1', {
          assignee: { kind: 'extension', extKind: 'member', params: { member: '撰稿' } },
        }),
      },
    ]);

    await store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);

    expect(stalled.map((one) => one.workId)).toEqual(['w1']);
  });

  it('写入本身照常透传：拒绝、返回值、后续读到的状态一个字不变', async () => {
    const harness = await makeStore();

    const created = await harness.store.apply([{ kind: 'create', item: itemOf('w1') }]);
    const duplicate = await harness.store.apply([{ kind: 'create', item: itemOf('w1') }]);

    expect(created.ok).toBe(true);
    expect(duplicate.ok).toBe(false);
    expect((await harness.store.load()).map((one) => one.id)).toEqual(['w1']);
  });
});
