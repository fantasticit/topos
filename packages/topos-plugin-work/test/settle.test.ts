/**
 * 执行体跑完之后，**结局要真的写回工作项**。
 *
 * 这里钉的是本仓一条真实欠账的反面：成员执行体（`composition/member.ts`）跑完之后结论上了
 * 黑板、协议事件也发了，**那条工作项仍然停在 `in_progress`**；后台作业（`work/job.ts`）的
 * `JobOutcome` 同样没有任何东西接。后果是每一条派出去的活都变成一条永不收尾的工作项，
 * 占着同层那个唯一的进行中名额（`gates.ts` 的 `layer-busy`），后面的活全部推不动。
 *
 * 两条取证纪律：
 *
 *  1. **写入走真的 `createWorkStore` + 真本地事件存储 + 真临时目录**。替身能证明的只是
 *     "我们记得调用了某个方法"，而级联、终态不变量、批量语义这几条恰恰只在真树上发生——
 *     被拒那条性质更是如此：`open-children` 是真树自己抬出来的，不是注入的。
 *  2. **终态映射钉在纯函数那一层**。"被叫停记 cancelled 不记 failed"这条若只在真树用例里
 *     间接断言，把映射改坏之后仍有别的路径能凑出同一个状态；纯函数用例让它无处可躲。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import { createWorkStore } from '@/store';
import {
  createWorkSettler,
  jobSettlement,
  memberSettlement,
  type WorkSettlementRejection,
} from '@/settle';
import { applyWorkOperation } from '@/tree';
import type { WorkItem, WorkOperation, WorkStore } from '@/types';

const roots: string[] = [];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly raw: WorkStore;
  readonly store: WorkStore;
  /** 每一次 `apply` 收到的那一批操作。幂等靠它取证：第二次一批都不该有。 */
  readonly batches: WorkOperation[][];
}

/** 这条用例里不该有任何被拒；真出现了就让它当场炸，而不是悄悄记一笔。 */
function neverRejects(rejection: WorkSettlementRejection): never {
  throw new Error(`不该有被拒的写回，却收到了 ${JSON.stringify(rejection)}`);
}

async function makeHarness(): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-settle-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const batches: WorkOperation[][] = [];
  return {
    raw,
    batches,
    store: {
      load: () => raw.load(),
      apply(operations) {
        batches.push([...operations]);
        return raw.apply(operations);
      },
    },
  };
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

function job(id: string, status: WorkItem['status'] = 'in_progress'): WorkItem {
  return {
    id,
    parentId: 'root',
    title: `作业 ${id}`,
    status,
    scope: 'session',
    assignee: { kind: 'job', command: 'true' },
    origin: { kind: 'model' },
    ...(status === 'in_progress' ? { attempt: 1 } : {}),
  };
}

function member(
  id: string,
  options: { parentId?: string; status?: WorkItem['status'] } = {},
): WorkItem {
  return {
    id,
    parentId: options.parentId ?? 'root',
    title: `成员活 ${id}`,
    status: options.status ?? 'in_progress',
    scope: 'session',
    assignee: { kind: 'extension', extKind: 'member', params: { member: '张三' } },
    origin: { kind: 'model' },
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

async function itemOf(harness: Harness, id: string): Promise<WorkItem | undefined> {
  return (await harness.store.load()).find((item) => item.id === id);
}

describe('执行体结局写回工作项', () => {
  it('作业跑完之后那一项真的离开进行中，输出定位符落到自己的字段上', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const settler = createWorkSettler({ store: harness.store, onRejected: neverRejects });

    const outcome = await settler.settleJob(attempt, {
      workId: 'j1',
      status: 'done',
      output: '跑完了',
      locator: 'blob-1',
      exitCode: 0,
    });

    expect(outcome).toEqual({ kind: 'settled', workId: 'j1', status: 'done', cascaded: [] });
    const item = await itemOf(harness, 'j1');
    expect(item?.status).toBe('done');
    expect(item?.outputLocator).toBe('blob-1');
    // 正文不许挤进 `detail`：任务是什么与它跑出了什么是两件事。
    expect(item?.detail).toBeUndefined();
  });

  it('作业被叫停记 cancelled 而不是 failed，原因落在 terminalReason 上', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const settler = createWorkSettler({ store: harness.store, onRejected: neverRejects });

    await settler.settleJob(attempt, {
      workId: 'j1',
      status: 'cancelled',
      output: '',
      reason: '已取消',
      exitCode: null,
    });

    const item = await itemOf(harness, 'j1');
    // 取消不是失败：记成 failed 会让失败预算与重试策略建立在一个假事实上。
    expect(item?.status).toBe('cancelled');
    expect(item?.terminalReason).toBe('已取消');
  });

  it('成员失败时，它之下没了结的后代被级联成 cancelled，且级联清单报得出来', async () => {
    const harness = await makeHarness();
    const attempt = member('m1');
    await seed(harness, [root(), attempt, member('m1-c', { parentId: 'm1', status: 'pending' })]);
    const settler = createWorkSettler({ store: harness.store, onRejected: neverRejects });

    const outcome = await settler.settleMember(attempt, {
      status: 'failed',
      reason: '模型端点炸了',
    });

    expect(outcome).toEqual({
      kind: 'settled',
      workId: 'm1',
      status: 'failed',
      cascaded: ['m1-c'],
    });
    expect((await itemOf(harness, 'm1'))?.status).toBe('failed');
    // 被级联的一律 cancelled，不跟着父项变 failed——失败的是父项。
    expect((await itemOf(harness, 'm1-c'))?.status).toBe('cancelled');
  });

  it('成员报自己完成但子项还活着时，写回被拒并经出口报出，树上仍如实写着进行中', async () => {
    const harness = await makeHarness();
    const attempt = member('m1');
    await seed(harness, [root(), attempt, member('m1-c', { parentId: 'm1', status: 'pending' })]);
    const seen: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: harness.store,
      onRejected: (rejection) => {
        seen.push(rejection);
      },
    });

    const outcome = await settler.settleMember(attempt, { status: 'completed' });

    expect(outcome.kind).toBe('rejected');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.workId).toBe('m1');
    expect(seen[0]?.status).toBe('done');
    // 拒绝码要机器可读：调用方据它决定是去了结子项还是去豁免，而不是解析一句中文。
    expect(seen[0]?.code).toBe('open-children');
    expect((await itemOf(harness, 'm1'))?.status).toBe('in_progress');
  });

  it('同一份结局写两次：第二次一个操作都不发，也不报成失败', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const settler = createWorkSettler({ store: harness.store, onRejected: neverRejects });
    const outcome = { workId: 'j1', status: 'done', output: '跑完了', exitCode: 0 } as const;

    await settler.settleJob(attempt, outcome);
    const before = harness.batches.length;
    const again = await settler.settleJob(attempt, outcome);

    expect(before).toBe(1);
    expect(harness.batches).toHaveLength(before);
    expect(again).toEqual({ kind: 'already-settled', workId: 'j1', status: 'done' });
  });

  it('已被叫停的项再收到一份"跑完了"的结局，不会被改回 done', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const stopped = await harness.store.apply([
      { kind: 'update', id: 'j1', status: 'cancelled', terminalReason: '用户按了停止' },
    ]);
    expect(stopped.ok).toBe(true);
    const settler = createWorkSettler({ store: harness.store, onRejected: neverRejects });
    harness.batches.length = 0;

    const outcome = await settler.settleJob(attempt, {
      workId: 'j1',
      status: 'done',
      output: '跑完了',
      exitCode: 0,
    });

    // 先落盘的那个说了算：一次"用户按停"与"它刚好跑完"是正常竞态，两边都没做错事。
    expect(outcome).toEqual({ kind: 'already-settled', workId: 'j1', status: 'cancelled' });
    expect(harness.batches).toEqual([]);
    const item = await itemOf(harness, 'j1');
    expect(item?.status).toBe('cancelled');
    expect(item?.terminalReason).toBe('用户按了停止');
  });

  it('读取后已改派时，迟到结局不覆盖新指派', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const replacement = { kind: 'job' as const, command: 'printf replacement' };
    let interleaved = false;
    const racing: WorkStore = {
      async load() {
        const snapshot = await harness.raw.load();
        if (!interleaved) {
          interleaved = true;
          expect(
            (await harness.raw.apply([{ kind: 'update', id: 'j1', assignee: replacement }])).ok,
          ).toBe(true);
        }
        return snapshot;
      },
      apply: (operations) => harness.raw.apply(operations),
    };
    const rejected: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: racing,
      onRejected: (entry) => rejected.push(entry),
    });

    const outcome = await settler.settleJob(attempt, {
      workId: 'j1',
      status: 'done',
      output: '旧作业结果',
      exitCode: 0,
    });

    expect(outcome).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect(rejected).toHaveLength(1);
    expect((await harness.raw.load()).find((item) => item.id === 'j1')).toMatchObject({
      status: 'in_progress',
      assignee: replacement,
    });
  });

  it('执行完成后、settler 首次读取前已改派时，旧 attempt 结局不覆盖新指派', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    const loadEntered = deferred();
    const allowLoad = deferred();
    const racing: WorkStore = {
      async load() {
        loadEntered.resolve();
        await allowLoad.promise;
        return harness.raw.load();
      },
      apply: (operations) => harness.raw.apply(operations),
    };
    const rejected: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: racing,
      onRejected: (entry) => rejected.push(entry),
    });

    const settling = settler.settleJob(attempt, {
      workId: attempt.id,
      status: 'done',
      output: '旧作业结果',
      exitCode: 0,
    });
    await loadEntered.promise;
    const replacement = { kind: 'job' as const, command: 'printf replacement' };
    expect(
      (await harness.raw.apply([{ kind: 'update', id: attempt.id, assignee: replacement }])).ok,
    ).toBe(true);
    allowLoad.resolve();

    expect(await settling).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect(rejected).toHaveLength(1);
    expect((await harness.raw.load()).find((item) => item.id === attempt.id)).toMatchObject({
      status: 'in_progress',
      assignee: replacement,
    });
  });

  it('同一指派被新 lifecycle 接管后，旧 attempt 结局不覆盖新一轮执行', async () => {
    const harness = await makeHarness();
    const attempt = { ...job('j1'), lifecycleId: 'life-old' };
    await seed(harness, [root(), attempt]);
    expect(
      (await harness.raw.apply([{ kind: 'update', id: attempt.id, lifecycleId: 'life-new' }])).ok,
    ).toBe(true);
    const rejected: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: harness.store,
      onRejected: (entry) => rejected.push(entry),
    });

    const outcome = await settler.settleJob(attempt, {
      workId: attempt.id,
      status: 'done',
      output: '旧 lifecycle 结果',
      exitCode: 0,
    });

    expect(outcome).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect(rejected).toHaveLength(1);
    expect((await harness.raw.load()).find((item) => item.id === attempt.id)).toMatchObject({
      status: 'in_progress',
      lifecycleId: 'life-new',
    });
  });

  it('未记 lifecycle 的旧 attempt 不覆盖后来补记的新运行', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    expect(
      (await harness.raw.apply([{ kind: 'update', id: attempt.id, lifecycleId: 'life-new' }])).ok,
    ).toBe(true);
    const rejected: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: harness.store,
      onRejected: (entry) => rejected.push(entry),
    });

    const outcome = await settler.settleJob(attempt, {
      workId: attempt.id,
      status: 'done',
      output: '旧运行结果',
      exitCode: 0,
    });

    expect(outcome).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect(rejected).toHaveLength(1);
    expect((await harness.raw.load()).find((item) => item.id === attempt.id)).toMatchObject({
      status: 'in_progress',
      lifecycleId: 'life-new',
    });
  });

  it('同 lifecycle 同负责人的旧 generation 结局不覆盖新尝试', async () => {
    const harness = await makeHarness();
    const attempt = { ...job('j1'), attempt: 1 };
    await seed(harness, [root(), attempt]);
    expect(
      (await harness.raw.apply([{ kind: 'update', id: attempt.id, status: 'cancelled' }])).ok,
    ).toBe(true);
    expect((await harness.raw.apply([{ kind: 'reopen', id: attempt.id }])).ok).toBe(true);
    expect(
      (await harness.raw.apply([{ kind: 'update', id: attempt.id, status: 'in_progress' }])).ok,
    ).toBe(true);
    const settler = createWorkSettler({ store: harness.store, onRejected: () => undefined });

    const outcome = await settler.settleJob(attempt, {
      workId: attempt.id,
      status: 'done',
      output: '旧尝试结果',
      exitCode: 0,
    });

    expect(outcome).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect((await harness.raw.load()).find((item) => item.id === attempt.id)).toMatchObject({
      status: 'in_progress',
      attempt: 2,
    });
  });

  it('读取后状态已变化时，迟到结局不绕过新前态', async () => {
    const harness = await makeHarness();
    const attempt = job('j1');
    await seed(harness, [root(), attempt]);
    let interleaved = false;
    const racing: WorkStore = {
      async load() {
        const snapshot = await harness.raw.load();
        if (!interleaved) {
          interleaved = true;
          expect(
            (
              await harness.raw.apply([
                {
                  kind: 'update',
                  id: 'j1',
                  status: 'blocked',
                  blockReason: { kind: 'awaiting-user', requestId: 'approval-1' },
                },
              ])
            ).ok,
          ).toBe(true);
        }
        return snapshot;
      },
      apply: (operations) => harness.raw.apply(operations),
    };
    const rejected: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: racing,
      onRejected: (entry) => rejected.push(entry),
    });

    const outcome = await settler.settleMember(attempt, { status: 'failed', reason: '迟到' });

    expect(outcome).toMatchObject({ kind: 'rejected', code: 'stale-write' });
    expect(rejected).toHaveLength(1);
    expect((await harness.raw.load()).find((item) => item.id === 'j1')).toMatchObject({
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'approval-1' },
    });
  });

  it('树上根本没有这一项时如实报出来，而不是把结局悄悄丢掉', async () => {
    const harness = await makeHarness();
    await seed(harness, [root()]);
    const seen: WorkSettlementRejection[] = [];
    const settler = createWorkSettler({
      store: harness.store,
      onRejected: (rejection) => {
        seen.push(rejection);
      },
    });

    const outcome = await settler.settleMember(member('ghost'), { status: 'completed' });

    expect(outcome.kind).toBe('rejected');
    expect(seen.map((entry) => [entry.workId, entry.code])).toEqual([['ghost', 'not-found']]);
    expect(harness.batches).toEqual([]);
  });
});

describe('执行体结局到工作项终态的映射', () => {
  it('成员三种终态各归各位：撤回记 cancelled，不与 failed 合并', () => {
    expect(memberSettlement('m1', { status: 'completed' })).toEqual({
      workId: 'm1',
      status: 'done',
    });
    expect(memberSettlement('m1', { status: 'failed', reason: '炸了' })).toEqual({
      workId: 'm1',
      status: 'failed',
      reason: '炸了',
    });
    // 被团长撤回不是一次失败（与 `subagent/registry.ts` 的 STATUS_TO_WORK 逐字对齐）。
    expect(memberSettlement('m1', { status: 'interrupted', reason: '团长撤回' })).toEqual({
      workId: 'm1',
      status: 'cancelled',
      reason: '团长撤回',
    });
  });

  it('原因没有就是没有，不编一个占位的出来', () => {
    expect(memberSettlement('m1', { status: 'failed' })).toEqual({
      workId: 'm1',
      status: 'failed',
    });
    expect(jobSettlement({ workId: 'j1', status: 'done', output: '跑完了', exitCode: 0 })).toEqual({
      workId: 'j1',
      status: 'done',
    });
  });
});
