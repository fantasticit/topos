/**
 * tasks 5.7：孤儿工作项的**判定、回收与留痕**。
 *
 * 判定那一半（`orphanWorkOf`）从 `job.test.ts` 搬了过来——判据不再只认
 * `assignee.kind === 'job'`，它与回收本来就是同一个主题的两半。其余钉的是接线之后
 * 才成立的那几条：谁会被写成终态、写成哪一个终态、留痕里有没有原持有者、撞上终态
 * 不变量会不会炸、连着跑两次会不会重复写、一项被拒会不会连坐、**进程是不是真的没了**，
 * 以及**同层其余项有没有因此被放开**（最后那条才是用户看得见的症状）。
 *
 * 两条取证纪律：
 *
 *  1. **判定与写入走真的 `createWorkStore` + 真本地事件存储 + 真临时目录**。替身能证明的
 *     只是"我们记得调用了某个方法"，而级联、终态不变量、批量语义这几条恰恰只在真树上发生。
 *  2. **进程那条性质用真子进程**（照抄 `cancel-on-cascade.test.ts` 的 harness）：判据是
 *     那条本该跑 30 秒的命令在 15 秒内收了场，不是"某个 mock 被调用过"。
 *
 * 唯一的注入点是**写入故障**（`fault`）：它是一层薄薄的 `WorkStore` 装饰器（与
 * `cancelJobsOnCascade` 同一形状），除被点名的那一项外全部原样转发给真存储。真树上造不出
 * 一次"只拒这一项"的自然拒绝，而"一次拒绝不该让剩下的孤儿继续挂着"这条性质必须有用例。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createNodeProcessRunner } from '@core/node/process-runner';
import { createLocalBlobStore } from '@core/store';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import { createJobManager, type JobManager, type JobOutcome } from '@/job';
import {
  ORPHAN_RECLAIM_MARKER,
  orphanWorkOf,
  planOrphanReclaim,
  reclaimOrphanWork,
} from '@/reclaim';
import { createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import type { WorkApplyResult, WorkItem, WorkOperation, WorkStore } from '@/types';

const HERE = 'life-now';
const DEAD = 'life-dead';
/** 30 秒的空转：它若在 15 秒内收场，只可能是被真的掐掉了。 */
const LONG = `${process.execPath} -e "setTimeout(()=>{},30000)"`;

const roots: string[] = [];
const managers: JobManager[] = [];

afterEach(async () => {
  for (const jobs of managers.splice(0)) {
    jobs.cancelAll();
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Fault {
  readonly id: string;
  readonly mode: 'reject' | 'throw';
}

interface Harness {
  readonly raw: WorkStore;
  readonly store: WorkStore;
  /** 每一次 `apply` 收到的那一批操作。幂等靠它取证：第二次一批都不该有。 */
  readonly batches: WorkOperation[][];
  readonly outcomes: JobOutcome[];
  readonly jobs: JobManager;
}

/** 记账 + 可选故障注入的透传层。除被点名的那一项外，全部走真存储。 */
function instrument(store: WorkStore, batches: WorkOperation[][], fault?: Fault): WorkStore {
  return {
    load: () => store.load(),
    async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
      batches.push([...operations]);
      const hit = operations.some((op) => op.kind !== 'create' && op.id === fault?.id);
      if (hit && fault?.mode === 'throw') {
        throw new Error('注入的写入故障：存储抛了');
      }
      if (hit) {
        return { ok: false, code: 'not-found', message: '注入的写入故障：存储拒了' };
      }
      return store.apply(operations);
    },
  };
}

async function makeHarness(fault?: Fault): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-reclaim-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const outcomes: JobOutcome[] = [];
  const jobs = createJobManager({
    shell: ['/bin/sh', '-c'],
    runner: createNodeProcessRunner(),
    blobs: createLocalBlobStore({ root: path.join(root, 'blobs') }),
    cwd: root,
    env: { PATH: process.env.PATH ?? '' },
    timeoutMs: 30_000,
    onFinished: (outcome) => {
      outcomes.push(outcome);
    },
  });
  managers.push(jobs);
  const batches: WorkOperation[][] = [];
  return { raw, store: instrument(raw, batches, fault), batches, outcomes, jobs };
}

/** 根层恒为串行，因此所有样例都挂在一个标了可并行的根下面。 */
function root(): WorkItem {
  return {
    id: 'root',
    title: '根',
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    parallelChildren: true,
  };
}

function job(
  id: string,
  options: {
    parentId?: string;
    holder?: string | undefined;
    status?: WorkItem['status'];
    command?: string;
  } = {},
): WorkItem {
  return {
    id,
    parentId: options.parentId ?? 'root',
    title: `作业 ${id}`,
    status: options.status ?? 'in_progress',
    scope: 'session',
    assignee: { kind: 'job', command: options.command ?? LONG },
    origin: { kind: 'model' },
    ...(options.holder === undefined ? {} : { lifecycleId: options.holder }),
    ...((options.status ?? 'in_progress') === 'in_progress' ? { attempt: 1 } : {}),
  };
}

/**
 * 能力块自带的执行者那一档（成员 / 子代理都是这个形状）。
 *
 * **不 import `@topos/plugin-team`**：那会让工作项这一层反过来认识团队。这里要的只是
 * 「`ExtensionAssignee` 信封」这个形状本身，`extKind` 取什么字符串对判定毫无影响——
 * 而这正是要钉住的那一点：孤儿判定不认识任何具体的能力块。
 */
function extensionItem(
  id: string,
  options: {
    parentId?: string;
    holder?: string | undefined;
    status?: WorkItem['status'];
  } = {},
): WorkItem {
  return {
    id,
    parentId: options.parentId ?? 'root',
    title: `派出去的活 ${id}`,
    status: options.status ?? 'in_progress',
    scope: 'session',
    assignee: { kind: 'extension', extKind: 'demo.worker', params: { who: id } },
    origin: { kind: 'model' },
    ...(options.holder === undefined ? {} : { lifecycleId: options.holder }),
    ...((options.status ?? 'in_progress') === 'in_progress' ? { attempt: 1 } : {}),
  };
}

async function seed(harness: Harness, items: readonly WorkItem[]): Promise<void> {
  const result = await harness.store.apply(items.map((item) => ({ kind: 'create', item })));
  if (!result.ok) {
    throw new Error(`样例数据没建起来：${result.code} ${result.message}`);
  }
  harness.batches.length = 0;
}

async function statusOf(harness: Harness, id: string): Promise<WorkItem | undefined> {
  return (await harness.store.load()).find((item) => item.id === id);
}

/** 等收场回调到手。轮询而不是定时：定时器写的用例在慢机器上会假红。 */
async function waitFor(outcomes: readonly JobOutcome[], timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (outcomes.length === 0) {
    if (Date.now() > deadline) {
      throw new Error('等作业收场超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * 判定那一半。**从 `job.test.ts` 搬过来的**（判据不再只认 `assignee.kind === 'job'`，
 * 它跟着回收一起住在孤儿这个主题下），并补上真正逼出这次改动的那一档：能力块自带的
 * 执行者——团队成员与子代理都是这个形状，而它们此前一条都捞不到。
 */
describe('孤儿的判定', () => {
  it('写着进行中、但持有者不是当前实例的**可派发**项即孤儿', () => {
    const items: readonly WorkItem[] = [
      job('w1', { holder: DEAD }),
      job('w2', { holder: HERE }),
      job('w3', { holder: DEAD, status: 'done' }),
      extensionItem('w4', { holder: DEAD }),
      {
        id: 'w5',
        title: '自己干的活',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        lifecycleId: DEAD,
      },
      {
        id: 'w6',
        title: '在等一个人',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'user' },
        origin: { kind: 'model' },
        lifecycleId: DEAD,
      },
    ];

    // `self` 与 `user` 一条都不进来：前者重启后 agent 自己的循环接着推得动，
    // 后者在等的那个人还在——收掉它们是凭空毁掉一件没出事的活。
    expect(orphanWorkOf(items, HERE).map((item) => item.id)).toEqual(['w1', 'w4']);
  });

  it('没记持有者的项不算孤儿——判不出来就别判，猜错了会杀掉在跑的活', () => {
    const items: readonly WorkItem[] = [
      job('w1', { holder: undefined }),
      extensionItem('w2', { holder: undefined }),
    ];

    expect(orphanWorkOf(items, HERE)).toEqual([]);
  });
});

describe('孤儿作业的回收', () => {
  it('只动持有者是别的实例、且仍在进行中的作业项', async () => {
    const harness = await makeHarness();
    await seed(harness, [
      root(),
      job('orphan', { holder: DEAD }),
      job('mine', { holder: HERE }),
      job('finished', { holder: DEAD, status: 'done' }),
      {
        id: 'not-a-job',
        parentId: 'root',
        title: '不是作业',
        status: 'in_progress',
        scope: 'session',
        assignee: { kind: 'self' },
        origin: { kind: 'model' },
        lifecycleId: DEAD,
      },
    ]);

    const outcome = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    expect(outcome.reclaimed.map((entry) => entry.workId)).toEqual(['orphan']);
    expect(outcome.failures).toEqual([]);
    expect((await statusOf(harness, 'mine'))?.status).toBe('in_progress');
    expect((await statusOf(harness, 'not-a-job'))?.status).toBe('in_progress');
    expect((await statusOf(harness, 'finished'))?.status).toBe('done');
  });

  it('没记持有者的项一律不动，它的进程也不许被掐——判不出来就别判', async () => {
    const harness = await makeHarness();
    await seed(harness, [root(), job('nameless', { holder: undefined })]);
    harness.jobs.start(job('nameless'));

    const outcome = await reclaimOrphanWork({
      store: harness.store,
      lifecycleId: HERE,
      jobs: harness.jobs,
    });

    expect(outcome.reclaimed).toEqual([]);
    expect(harness.batches).toEqual([]);
    expect((await statusOf(harness, 'nameless'))?.status).toBe('in_progress');
    // 进程还在跑：猜错一次就是杀掉一个在跑的活。
    expect(harness.jobs.list().map((entry) => entry.workId)).toEqual(['nameless']);
    expect(harness.outcomes).toEqual([]);
  }, 20_000);

  it('留痕：被回收的项进 failed，且终态原因带得出回收标识与原持有者', async () => {
    const harness = await makeHarness();
    await seed(harness, [root(), job('orphan', { holder: DEAD })]);

    const outcome = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    const item = await statusOf(harness, 'orphan');
    expect(item?.status).toBe('failed');
    expect(item?.terminalReason).toContain(ORPHAN_RECLAIM_MARKER);
    expect(item?.terminalReason).toContain(DEAD);
    expect(outcome.reclaimed).toEqual([
      { workId: 'orphan', holder: DEAD, status: 'failed', cascaded: false },
    ]);
  });

  it('父子都是孤儿：父项 failed、子项被级联成 cancelled，且一次异常都不抛', async () => {
    const harness = await makeHarness();
    await seed(harness, [
      root(),
      job('parent', { holder: DEAD }),
      job('child', { parentId: 'parent', holder: DEAD }),
    ]);

    const outcome = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    expect(outcome.failures).toEqual([]);
    expect((await statusOf(harness, 'parent'))?.status).toBe('failed');
    // 级联的目标一律 `cancelled`——如实断言实际发生的状态，不为了好看把它也说成 failed。
    expect((await statusOf(harness, 'child'))?.status).toBe('cancelled');
    expect(outcome.reclaimed).toEqual([
      { workId: 'parent', holder: DEAD, status: 'failed', cascaded: false },
      { workId: 'child', holder: DEAD, status: 'cancelled', cascaded: true },
    ]);
    // 父项先写：级联替我们收掉子项之后，子项那一条不能再发一次（终态项必须先 reopen）。
    expect(harness.batches).toHaveLength(1);
  });

  it('计划恒为祖先在前：入参把后代排在前面也一样', () => {
    // 真存储折出来的顺序天然是"父项先建"，因此排序这条在真树上一直被顺手满足；
    // 纯函数这一层必须自己立得住——读回来的集合来自日志，顺序不该是它的前提。
    const parent = job('parent', { holder: DEAD });
    const child = job('child', { parentId: 'parent', holder: DEAD });

    const plan = planOrphanReclaim([child, parent, root()], HERE);

    expect(plan.map((step) => step.workId)).toEqual(['parent', 'child']);
    expect(plan.map((step) => step.depth)).toEqual([1, 2]);
  });

  it('幂等：第二次回收一个操作都不发', async () => {
    const harness = await makeHarness();
    await seed(harness, [root(), job('orphan', { holder: DEAD })]);

    await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });
    const before = harness.batches.length;
    const again = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    expect(before).toBe(1);
    expect(harness.batches).toHaveLength(before);
    expect(again.reclaimed).toEqual([]);
    expect(again.failures).toEqual([]);
  });

  it.each([
    {
      name: '状态',
      operation: {
        kind: 'update' as const,
        id: 'orphan',
        status: 'blocked' as const,
        blockReason: { kind: 'awaiting-user' as const, requestId: 'request-1' },
      },
      expected: { status: 'blocked' },
    },
    {
      name: '指派',
      operation: {
        kind: 'update' as const,
        id: 'orphan',
        assignee: { kind: 'job' as const, command: 'printf replacement' },
      },
      expected: { status: 'in_progress', assignee: { kind: 'job', command: 'printf replacement' } },
    },
    {
      name: '持有者',
      operation: { kind: 'update' as const, id: 'orphan', lifecycleId: HERE },
      expected: { status: 'in_progress', lifecycleId: HERE },
    },
  ])('扫描后 $name 已变化时不覆盖新的权威前态', async ({ operation, expected }) => {
    const harness = await makeHarness();
    await seed(harness, [root(), job('orphan', { holder: DEAD })]);
    let interleaved = false;
    const racing: WorkStore = {
      load: () => harness.store.load(),
      async apply(operations) {
        if (!interleaved) {
          interleaved = true;
          expect((await harness.raw.apply([operation])).ok).toBe(true);
        }
        return harness.store.apply(operations);
      },
    };

    const outcome = await reclaimOrphanWork({ store: racing, lifecycleId: HERE });

    expect(outcome.reclaimed).toEqual([]);
    expect(outcome.failures).toMatchObject([{ workId: 'orphan', code: 'stale-write' }]);
    expect(await statusOf({ ...harness, store: harness.raw }, 'orphan')).toMatchObject(expected);
  });

  it('一项被拒不连坐：其余孤儿照常回收，失败经出口如实报出', async () => {
    const harness = await makeHarness({ id: 'bad', mode: 'reject' });
    await seed(harness, [root(), job('bad', { holder: DEAD }), job('good', { holder: DEAD })]);
    const seen: string[] = [];

    const outcome = await reclaimOrphanWork({
      store: harness.store,
      lifecycleId: HERE,
      onFailure: (failure) => {
        seen.push(failure.workId);
      },
    });

    expect(outcome.reclaimed.map((entry) => entry.workId)).toEqual(['good']);
    expect((await statusOf(harness, 'good'))?.status).toBe('failed');
    expect((await statusOf(harness, 'bad'))?.status).toBe('in_progress');
    expect(outcome.failures.map((failure) => failure.workId)).toEqual(['bad']);
    expect(outcome.failures[0]?.code).toBe('not-found');
    expect(seen).toEqual(['bad']);
  });

  it('写入抛错同样只坑它自己', async () => {
    const harness = await makeHarness({ id: 'bad', mode: 'throw' });
    await seed(harness, [root(), job('bad', { holder: DEAD }), job('good', { holder: DEAD })]);

    const outcome = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    expect(outcome.reclaimed.map((entry) => entry.workId)).toEqual(['good']);
    expect(outcome.failures.map((failure) => failure.workId)).toEqual(['bad']);
    expect(outcome.failures[0]?.code).toBeUndefined();
    expect((await statusOf(harness, 'bad'))?.status).toBe('in_progress');
  });

  it('孤儿项在本进程还有作业在跑时，那个进程真的没了', async () => {
    const harness = await makeHarness();
    await seed(harness, [root(), job('orphan', { holder: DEAD })]);
    harness.jobs.start(job('orphan', { holder: DEAD }));
    expect(harness.jobs.list().map((entry) => entry.workId)).toEqual(['orphan']);

    await reclaimOrphanWork({
      store: harness.store,
      lifecycleId: HERE,
      jobs: harness.jobs,
    });
    await waitFor(harness.outcomes);

    // 判据是进程真的没了：那条命令本来要跑 30 秒。
    expect(harness.outcomes[0]?.status).toBe('cancelled');
    expect(harness.jobs.list()).toEqual([]);
    expect((await statusOf(harness, 'orphan'))?.status).toBe('failed');
  }, 25_000);
});

/**
 * **这条是本轮改动唯一真正要紧的性质**：一条握在别的实例手里的能力块执行者项
 * （团队成员就是这个形状），重启之后不但自己收得掉，而且**把它钉住的同层其余项放开**。
 *
 * 判据落在"同层那一项能不能真的进 `in_progress`"上，不落在"孤儿的状态变成了 failed"：
 * 后者对一个只改状态、却没解开 `layer-busy` 的实现完全免疫，而用户看得见的症状恰恰是
 * 后面那些活一条都推不动。**回收前先取一次证**：不先证明它当时确实被钉住，这条用例对
 * 一个"本来就没锁上"的树也照样绿。
 */
describe('冷启动：把同层其余项一起放开', () => {
  it('别的实例握着的成员项被收成 failed，同层下一项当场推得动了', async () => {
    const harness = await makeHarness();
    await seed(harness, [
      { ...root(), id: 'serial', parallelChildren: undefined },
      extensionItem('m1', { parentId: 'serial', holder: DEAD }),
      extensionItem('m2', { parentId: 'serial', status: 'pending' }),
    ]);

    // 回收之前：同层被那条孤儿占着，第二项进不去。
    const blocked = await harness.store.apply([
      { kind: 'update', id: 'm2', status: 'in_progress' },
    ]);
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? undefined : blocked.code).toBe('layer-busy');

    const outcome = await reclaimOrphanWork({ store: harness.store, lifecycleId: HERE });

    expect(outcome.reclaimed.map((entry) => entry.workId)).toEqual(['m1']);
    const m1 = await statusOf(harness, 'm1');
    expect(m1?.status).toBe('failed');
    expect(m1?.terminalReason).toContain(ORPHAN_RECLAIM_MARKER);
    const freed = await harness.store.apply([{ kind: 'update', id: 'm2', status: 'in_progress' }]);
    expect(freed.ok).toBe(true);
    expect((await statusOf(harness, 'm2'))?.status).toBe('in_progress');
  });
});
