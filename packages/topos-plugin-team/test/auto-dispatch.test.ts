/**
 * **自动派发**（`topos-team-activity` 二期）：一位成员收场之后，前置已经齐了的下一项
 * 自己往下推，而不是停在待办上等团长再问一次。
 *
 * 本文件分两层，缺一不可：
 *
 *  - **判定那一层**（前半）走真存储、真树、真闸门、假执行体，逐条钉四道闸；
 *  - **接线那一层**（后半）走 `makeAgentFixture` + 真的 `teamAgentExtension`，钉的是
 *    **落点的那条前提**：动手那一刻，刚收场那一项在树上**已经是终态**。
 *
 * 第二层不能省，而且它的判据必须落在"派 t2 的那一刻树长什么样"上，不能落在"最后
 * t1 是 done"——后者对一个**永远落空**的自动派发完全免疫（t1 迟早会是 done，
 * 只是那时已经没人去看它的后继了）。这正是 proposal §二 点名 `member-claim.ts`
 * 那个位置不成立的原因：`ticket.settle` 是成员 `finally` 的最后一句，而终态写回还要
 * 再过一次 `.then` + 一次 `store.load()`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { AgentConfig } from '@core/composition/agent';
import {
  WORK_EXECUTOR_SLOT,
  applyWorkOperation,
  createWorkExecutorRegistry,
  createWorkSettler,
  createWorkStore,
  dispatchingWorkStore,
  workRunContribution,
  workStoreFor,
  type WorkItem,
  type WorkOperation,
  type WorkStore,
} from '@topos/plugin-work';

import { autoDispatchReady, awaitTerminal } from '@/auto-dispatch';
import { createMemberRegistry, type MemberRegistry } from '@/member-registry';
import {
  AUTO_DISPATCH_ACTION,
  AUTO_DISPATCH_WHAT_HAPPENED,
  AUTO_DISPATCH_DETAIL_PREFIX,
  autoDispatchFailedMessage,
  TEAM_AUTO_DISPATCH_FAILED_CODE,
  teamWorkContribution,
  type MemberRegistryPool,
} from '@/runtime';
import { MEMBER_ASSIGNEE_KIND, memberAssignee, memberParamsOf, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import type { ScriptedAttempt } from './support/model';
import { wiring } from './support/wiring';

const roots: string[] = [];
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer', writable: true },
    { name: '核查', expert: 'fact-checker' },
    // 第三位是三期加的：**「三个人同时开工」要三个人才测得出来**——两个人的话，
    // 一个"最多同时派两项"的实现照样绿。
    { name: '复核', expert: 'reviewer' },
    // 第四位专供「压着的那一项不动」：`hold` 要落在一个**本来就派得出去**的人身上，
    // 否则"没动"分不清是压着的功劳，还是那位刚好忙着。
    { name: '校对', expert: 'proofreader' },
  ],
};

const ROSTER = TEAM.members.map((one) => one.name);

function itemOf(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `${id} 这一项`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...patch,
  } as WorkItem;
}

/** 派给某位成员的一项。 */
function forMember(id: string, member: string, patch: Partial<WorkItem> = {}): WorkItem {
  return itemOf(id, { assignee: memberAssignee(TEAM.name, member), ...patch });
}

/** 挡到条件成立。轮询 tick，**不是"睡 N 毫秒然后直接断言"**。 */
async function until<T>(probe: () => Promise<T | undefined>, budgetMs = 20_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：条件一直没成立');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// ── 判定那一层 ────────────────────────────────────────────────────────────

interface Bench {
  readonly store: WorkStore;
  readonly members: MemberRegistry;
  /** 被执行体真的接手的那些项，按顺序。 */
  readonly started: string[];
  /** 接手那一刻拿到的那一份项（正文要断言）。 */
  readonly handed: WorkItem[];
  /**
   * 经这份存储发出去的**写入次数**。
   *
   * 它是"这道闸真的在挑选那一刻拦住了"与"挑中了、写下去、被树拒了"的**唯一分界**：
   * 两者的落盘结果一模一样（被拒的一批一个字节都不落盘），只有写入次数分得开。
   * 变异检验逼出来的——只断言"没派出去"的版本，对一个根本不问闸门的实现完全免疫。
   */
  writes(): number;
  seed(items: readonly WorkItem[]): Promise<void>;
  itemOf(id: string): Promise<WorkItem | undefined>;
}

/** 真存储、真树、真闸门、真名册；只有成员执行体是假的（它只记账）。 */
async function makeBench(): Promise<Bench> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-auto-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const started: string[] = [];
  const handed: WorkItem[] = [];
  const registry = createWorkExecutorRegistry({
    onStalled: (one) => {
      throw new Error(`不该停摆：${one.kind} / ${one.workId}`);
    },
    executors: {
      [MEMBER_ASSIGNEE_KIND]: {
        start: (item) => {
          started.push(item.id);
          handed.push(item);
        },
      },
    },
  });
  const dispatching = dispatchingWorkStore({ store: raw, registry });
  let writes = 0;
  const store: WorkStore = {
    load: () => dispatching.load(),
    apply: (operations) => {
      writes += 1;
      return dispatching.apply(operations);
    },
  };
  return {
    store,
    members: createMemberRegistry(),
    started,
    handed,
    writes: () => writes,
    async seed(items): Promise<void> {
      const result = await store.apply(items.map((item) => ({ kind: 'create', item }) as const));
      if (!result.ok) {
        throw new Error(`铺设失败：${result.message}`);
      }
    },
    async itemOf(id): Promise<WorkItem | undefined> {
      return (await store.load()).find((item) => item.id === id);
    },
  };
}

interface Pass {
  /** 真的被推进去的那些。 */
  readonly pushed: readonly string[];
  /** 这一趟发出去的写入次数。**挑选那一刻就被拦住的话，这里是 0**。 */
  readonly writes: number;
}

async function dispatch(bench: Bench): Promise<Pass> {
  const before = bench.writes();
  const pushed = await autoDispatchReady({
    store: bench.store,
    roster: ROSTER,
    inFlight: () => bench.members.inFlight(),
  });
  return { pushed, writes: bench.writes() - before };
}

describe('前置齐了就自动往下推', () => {
  it('前置落 done 之后，等着它的那一项被推进进行中，成员真的被叫起来', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    const pass = await dispatch(bench);

    expect(pass.pushed).toEqual(['t2']);
    expect(bench.started).toEqual(['t2']);
    expect((await bench.itemOf('t2'))?.status).toBe('in_progress');
    // 一趟只写一次：挑中的那一项是**挑出来的**，不是挨个试出来的。
    expect(pass.writes).toBe(1);
  });

  /** 判据是 `done` **不是终态**（D1）：一条失败的前置挡住后继，出路是显式豁免。 */
  it('前置是 failed 时一项都不推——输入不存在的活不许放出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'failed' }]);

    // **一次写入都不许发**：拦在挑选那一刻，不是挑中了再让树把它拒回来。
    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
    expect(bench.started).toEqual([]);
  });

  it('前置还没收场时一项都不推', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);

    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
  });

  /**
   * **名额那道闸不能靠"写进去被拒"来兑现**：那样每一次收场都会往盘上打一次被拒的
   * 操作，而挑中的那一项从此再也轮不到（本轮只试一次）。判据落在"一项都没派出去"。
   *
   * **三期换了占位者**：闸门的并发单位从"层"改成"人"（D4），因此这里占着位的必须是
   * **同一位**在跑的另一件活——换成同层的另一位，新判据本来就该放行。
   */
  it('那一位手上还有活在跑时不推，且不是靠写入被拒兜住的', async () => {
    const bench = await makeBench();
    await bench.seed([
      forMember('t1', '撰稿'),
      forMember('busy', '核查'),
      forMember('t2', '核查', { dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([
      { kind: 'update', id: 't1', status: 'done' },
      { kind: 'update', id: 'busy', status: 'in_progress' },
    ]);

    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
    expect((await bench.itemOf('t2'))?.status).toBe('pending');
  });

  /** 标了 `parallelChildren` 的父项下两条同时就绪，两个人就真的同时起来。 */
  it('可并行的一层里两条同时就绪时两条都推得出去', async () => {
    const bench = await makeBench();
    await bench.seed([
      itemOf('p', { parallelChildren: true }),
      forMember('t1', '撰稿', { parentId: 'p' }),
      forMember('a', '撰稿', { parentId: 'p', dependsOn: ['t1'] }),
      forMember('b', '核查', { parentId: 'p', dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    expect(await dispatch(bench)).toEqual({ pushed: ['a', 'b'], writes: 2 });
    expect(bench.started).toEqual(['a', 'b']);
  });
});

describe('本进程还在飞的成员不碰', () => {
  it('一位成员还在飞时，它名下那条就绪的项不被抢；它一收场就轮到了', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);
    const ticket = bench.members.begin({ workId: 'other', member: '核查' });

    const held = await dispatch(bench);
    ticket.settle({ status: 'completed' });
    const released = await dispatch(bench);

    expect(held).toEqual({ pushed: [], writes: 0 });
    expect(released.pushed).toEqual(['t2']);
  });

  /** 一次派发里同一个人**最多拿一项**：执行体登不登记名册是别人家的事，不该假定它做了。 */
  it('同一次派发里一个人最多拿一项，哪怕执行体没往名册上登记', async () => {
    const bench = await makeBench();
    await bench.seed([
      itemOf('p', { parallelChildren: true }),
      forMember('t1', '撰稿', { parentId: 'p' }),
      forMember('a', '核查', { parentId: 'p', dependsOn: ['t1'] }),
      forMember('b', '核查', { parentId: 'p', dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    expect(await dispatch(bench)).toEqual({ pushed: ['a'], writes: 1 });
  });
});

/**
 * **自动派发只改状态，一个字都不往正文里添。**
 *
 * 这一节此前测的是相反的事：派发时把「用 `blackboard_read` 按 `topic=t1` 取结论」
 * 那句话接进 `detail`。那条路是错的，而且是**面向用户的错**——`detail` 会经
 * `member.started.task` 原样画到团队看板上（`TeamBoard.tsx` 的 `MarkdownBody`），
 * 于是工具名与 `topic=` 这类内部键直接上屏（`rules/user-facing-copy.md` 禁令一）。
 *
 * 那句话本身没有取消，只是换了通道：它现在由成员执行体在起跑时拼进模型请求
 * （`member.ts` 的 `dependencyBriefing` / `startTextOf`），**不进工作项**。
 * 「模型真的收到了它、而看板上没有它」由 `test/member.test.ts` 的
 * 「前置结论去哪儿取：只进模型请求，不进看板」那一组钉。
 */
describe('自动派发不改写团长写下的正文', () => {
  it('执行体接到的那一份，正文与团长写下的逐字相同', async () => {
    const bench = await makeBench();
    await bench.seed([
      forMember('t1', '撰稿'),
      forMember('t2', '核查', { detail: '核到能发为止', dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    await dispatch(bench);

    // 判据落在**执行体真的接到的那一份**上，且是**相等**不是"包含"：
    // "包含"对一个往后面接了一段机器指令的实现完全免疫，而那正是本次要根治的形态。
    expect(bench.handed[0]?.detail).toBe('核到能发为止');
  });

  it('反复派同一项也不会长出第二段——因为它压根不动正文', async () => {
    const bench = await makeBench();
    await bench.seed([
      forMember('t1', '撰稿'),
      forMember('t2', '核查', { detail: '核到能发为止', dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);
    await dispatch(bench);
    await bench.store.apply([{ kind: 'update', id: 't2', status: 'cancelled' }]);
    await bench.store.apply([{ kind: 'reopen', id: 't2' }]);

    await dispatch(bench);

    expect((await bench.itemOf('t2'))?.detail).toBe('核到能发为止');
  });
});

/**
 * **缺省即开工**（三期，D5）。
 *
 * 上一版这里的裁决是「只推有 `dependsOn` 声明的项」，理由是"一个没声明前置的待办恒为
 * 就绪，自动推等于替团长做了他还没做的编排决定"。**那条理由反过来才对**：
 * `work_create` 带上 `assignee: member` 这个动作本身就是编排意图，再要求一次
 * `work_update` 是让模型替运行时记账——而实测的现象是团长建完三项就停在那里等，
 * 因为它以为自己已经把活派出去了。
 *
 * 「先摆好、想清楚再一起交出去」这个意图不是没了，是**换成了显式的一格**（`hold`）。
 */
describe('派得出去的一律推', () => {
  /** **这一条是三期的主张本身**：三个人同时开工，不必先建一个并行容器。 */
  it('三项互不依赖、派给三个人的待办，一趟全推出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('a', '撰稿'), forMember('b', '核查'), forMember('c', '复核')]);

    expect(await dispatch(bench)).toEqual({ pushed: ['a', 'b', 'c'], writes: 3 });
    expect(bench.started).toEqual(['a', 'b', 'c']);
  });

  /**
   * **压着的那一项不动**（D5 的另一半）。少了它，"先摆好再一起交出去"就再也表达不出来。
   *
   * 判据同时钉住"别的项照常推"——只断言 `hold` 那项没动的话，一个把整趟派发关掉的
   * 实现照样绿。
   */
  it('带 hold 的那一项停在原地，同一趟里别的项照常推出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('a', '撰稿'), forMember('held', '核查', { hold: true })]);

    expect(await dispatch(bench)).toEqual({ pushed: ['a'], writes: 1 });
    expect((await bench.itemOf('held'))?.status).toBe('pending');
  });

  /** `hold` 撤掉之后它就该轮到了——否则那是一个上得去下不来的闩。 */
  it('hold 一撤，下一趟就把它推出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('held', '核查', { hold: true })]);
    await dispatch(bench);

    await bench.store.apply([{ kind: 'update', id: 'held', hold: false }]);

    expect((await dispatch(bench)).pushed).toEqual(['held']);
  });

  /**
   * **受阻的项一条都不自动推。**
   *
   * 这是去掉 `dependsOn` 那道过滤之后**新开的口子**，必须当场堵上：`entryProblem` 对
   * 一条 `awaiting-user` 的受阻项一句话都不说（它只判名额、必经、前置、审批），
   * 于是"等用户拍板"这个决定会被一次自动派发直接推翻——而那正是上一版裁决唯一
   * 真正说对了的那半句。
   *
   * **判据是状态本身，不是"哪几种受阻原因不算数"**：受阻原因是一张会长的枚举，
   * 逐条列举等于每加一种就多一个漏判的机会。而"条件满足了"这件事在树上**只有一种
   * 表达**——`resumeBlocked` 把它挪回 `pending`（前置完成、用户答了、配额回来了走的
   * 都是这一条）。于是 `pending` 是完整且诚实的判据，下一条用例钉的就是它。
   */
  it('受阻在"等人应答"上的项不会被自动推出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '核查')]);
    await bench.store.apply([
      {
        kind: 'update',
        id: 't1',
        status: 'blocked',
        blockReason: { kind: 'awaiting-user', requestId: 'q1' },
      },
    ]);

    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
  });

  /**
   * 反面，也是上一条那个判据的支点：**受阻在"等前置"上的项，前置一落 `done` 就被树
   * 自己挪回 `pending`**（`tree.ts` 的 `withDependentsResumed`），随后照常被派出去。
   * 收窄到 `pending` 因此一条真实路径都没堵掉。
   */
  it('受阻在"等前置"上的项，前置完成之后自动接上', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([
      {
        kind: 'update',
        id: 't2',
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: 't1' },
      },
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    expect((await bench.itemOf('t2'))?.status).toBe('pending');
    expect((await dispatch(bench)).pushed).toContain('t2');
  });
});

describe('团长的编排权不被自动派发夺走', () => {
  it('名单上没有的人，它名下的项一条都不派', async () => {
    const bench = await makeBench();
    await bench.seed([
      forMember('t1', '撰稿'),
      forMember('t2', '早就离队的人', { dependsOn: ['t1'] }),
    ]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
  });
});

describe('读 → 挑 → 写在同一个临界区', () => {
  /**
   * `store.ts` 的队列只串行化**单次 `apply`**，而"读全表 → 挑就绪项 → 写进行中"这段
   * 决策整个在锁外面。刻意让 `load` 让出一次宏任务把交错造出来——没有锁的话两个派发点
   * 会各自挑中同一项，于是**另一条本该被派的项这一轮就丢了**。
   */
  it('两个并发的派发点不会挑中同一项', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查', { dependsOn: ['t1'] })]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);
    const slow: WorkStore = {
      load: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return bench.store.load();
      },
      apply: (operations) => bench.store.apply(operations),
    };
    const race = (): Promise<readonly string[]> =>
      autoDispatchReady({ store: slow, roster: ROSTER, inFlight: () => bench.members.inFlight() });

    const [left, right] = await Promise.all([race(), race()]);

    expect([...left, ...right]).toEqual(['t2']);
  });

  it.each([
    {
      name: '改派',
      operation: {
        kind: 'update',
        id: 'candidate',
        assignee: memberAssignee(TEAM.name, '核查'),
      } satisfies WorkOperation,
      expected: { status: 'pending', assignee: memberAssignee(TEAM.name, '核查') },
    },
    {
      name: '加 hold',
      operation: { kind: 'update', id: 'candidate', hold: true } satisfies WorkOperation,
      expected: { status: 'pending', hold: true },
    },
    {
      name: '更换运行时持有者',
      operation: {
        kind: 'update',
        id: 'candidate',
        lifecycleId: 'other-life',
      } satisfies WorkOperation,
      expected: { status: 'pending', lifecycleId: 'other-life' },
    },
    {
      name: '改为受阻',
      operation: {
        kind: 'update',
        id: 'candidate',
        status: 'blocked',
        blockReason: { kind: 'awaiting-user', requestId: 'request-1' },
      } satisfies WorkOperation,
      expected: {
        status: 'blocked',
        blockReason: { kind: 'awaiting-user', requestId: 'request-1' },
      },
    },
  ])('扫描后外部$name时 stale claim 保守跳过', async ({ operation, expected }) => {
    const bench = await makeBench();
    await bench.seed([forMember('candidate', '撰稿')]);
    let firstLoad = true;
    const rejections: string[] = [];
    const interleaved: WorkStore = {
      load: async () => {
        const snapshot = [...(await bench.store.load())];
        if (firstLoad) {
          firstLoad = false;
          expect((await bench.store.apply([operation])).ok).toBe(true);
        }
        return snapshot;
      },
      apply: (operations) => bench.store.apply(operations),
    };

    const pushed = await autoDispatchReady({
      store: interleaved,
      roster: ROSTER,
      inFlight: () => bench.members.inFlight(),
      onRejected: (_item, rejection) => rejections.push(rejection.code),
    });

    expect(pushed).toEqual([]);
    expect(bench.started).toEqual([]);
    expect(await bench.itemOf('candidate')).toMatchObject(expected);
    expect(rejections).toEqual([]);
  });
});

describe('等终态', () => {
  it('解析不到的标识当作不必等——一条不在树上的记录永远等不到终态', async () => {
    const bench = await makeBench();

    expect(await awaitTerminal(bench.store, [{ workId: '查无此项' }], { budgetMs: 0 })).toBe(true);
  });

  it('还在进行中的项等不到，预算用完如实交出 false', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);

    expect(
      await awaitTerminal(bench.store, [{ workId: 't1' }], { budgetMs: 0, tick: async () => {} }),
    ).toBe(false);
  });

  /**
   * **预算是墙钟，不是轮数。**
   *
   * 上一版是「400 轮 × 5ms ≈ 2 秒」，而那个约等号随会话长度整体失真——一轮
   * `store.load()` 要把会话事件流整条读回来重放。判据因此落在**注入的钟**上：
   * 一趟等待里读了几次盘不重要，越过那条墙钟线之后必须停。
   */
  it('墙钟到点就停，与轮数无关', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);
    let clock = 0;
    let ticks = 0;

    const settled = await awaitTerminal(bench.store, [{ workId: 't1' }], {
      budgetMs: 100,
      now: () => clock,
      tick: async (waitMs) => {
        ticks += 1;
        clock += waitMs;
      },
    });

    expect(settled).toBe(false);
    // 退避真的在退：定频 5ms 要 20 次才走完 100ms，退避（5/10/20/40/80…）只要 5 次。
    expect(ticks).toBeLessThan(10);
  });

  /**
   * **逃生舱三：在树上、不是终态、但已经不归刚收场的那一位。**
   *
   * 这正是 Team 的成员执行器发现工作项已改派时的形状——它**整个跳过**终态写回，
   * 于是那一项继续停在 `in_progress`。前两条出路都认不出它，
   * 少了这一条，每一次改派收场都要把整份预算烧光（长会话上是十几秒的满负荷读盘）。
   */
  it('这一项已经改派给别人时立刻返回，不为一条永远不来的写回耗预算', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);
    await bench.store.apply([
      { kind: 'update', id: 't1', assignee: memberAssignee(TEAM.name, '核查') },
    ]);
    let ticks = 0;

    const settled = await awaitTerminal(bench.store, [{ workId: 't1', member: '撰稿' }], {
      budgetMs: 10_000,
      tick: async () => {
        ticks += 1;
      },
    });

    expect(settled).toBe(true);
    // 一次都不该等：它此刻就已经说得出"这份写回不会来了"。
    expect(ticks).toBe(0);
  });

  /** 对照：**还归它**的时候照旧等——不然上一条对一个"从不等待"的实现也免疫。 */
  it('仍然归那一位时照旧等到预算用完', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);

    expect(
      await awaitTerminal(bench.store, [{ workId: 't1', member: '撰稿' }], {
        budgetMs: 0,
        tick: async () => {},
      }),
    ).toBe(false);
  });
});

/**
 * **用户按停之后，一个人都不许再起**（`auto-dispatch.ts` 文件头第 5 条）。
 *
 * 这条路不需要任何并发巧合：成员收场 → `awaitTerminal` 开始等 → 用户按停（此刻在飞
 * 名册**恰好是空的**，`cancelAll` 扫了个寂寞）→ 等待返回 → 派发照跑 → 起一位全新的、
 * 没被中止的成员 → `runTurns` 的 `finally` 要等它，上限 30 分钟。
 *
 * 两道各挡一半，**两条用例分开钉**：信号那道挡"中止已经到了才开始的那一趟"，
 * 名册那道挡"这一趟已经开始、中止在中途到达"。
 */
describe('中止之后不再起新的人', () => {
  it('中止信号已经到了，这一趟一个人都不起', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('a', '撰稿'), forMember('b', '核查')]);
    const controller = new AbortController();
    controller.abort('用户按停');

    const pushed = await autoDispatchReady({
      store: bench.store,
      roster: ROSTER,
      inFlight: () => bench.members.inFlight(),
      signal: controller.signal,
    });

    expect(pushed).toEqual([]);
    expect(bench.started).toEqual([]);
  });

  /**
   * **中止落在两次写入之间**：第一位已经起来了，第二位一个都不许再起。
   *
   * 判据不是"只起了一位"——那对一个每趟只派一项的实现也成立；而是"第一位起来了
   * **并且**第二项仍停在待办"。
   */
  it('中止在一趟派发的中途到达时，后面的一个都不起', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('a', '撰稿'), forMember('b', '核查')]);
    const controller = new AbortController();
    const store: WorkStore = {
      load: () => bench.store.load(),
      apply: async (operations) => {
        const result = await bench.store.apply(operations);
        controller.abort('用户按停');
        return result;
      },
    };

    const pushed = await autoDispatchReady({
      store,
      roster: ROSTER,
      inFlight: () => bench.members.inFlight(),
      signal: controller.signal,
    });

    expect(pushed).toEqual(['a']);
    expect((await bench.itemOf('b'))?.status).toBe('pending');
  });

  /**
   * **名册那道关停闩**：`cancelAll` 之后 `begin` 交出的是一张**已经中止**的票，
   * 而且它**不进在飞名册**——后者是那 30 分钟的来源（`settleMembers` 会去等它）。
   *
   * 这条与上面两条不重复：信号那道挡不住"派发已经在锁里跑着、中止在中途到达"这一段，
   * 而 `cancelAll` 本身只是一次性扫描，对后来者一无所知。
   */
  it('名册关停之后登记的人一出生就是中止的，且不进在飞名册', () => {
    const members = createMemberRegistry();
    members.cancelAll('用户按停');

    const ticket = members.begin({ workId: 'late', member: '撰稿' });

    expect(ticket.signal.aborted).toBe(true);
    expect(members.inFlight()).toEqual([]);
  });

  /** 闩不是永久的：下一次运行装配时松开，否则这条会话此后永远派不出人。 */
  it('松闩之后照常起得来', () => {
    const members = createMemberRegistry();
    members.cancelAll('用户按停');
    members.reopen();

    const ticket = members.begin({ workId: 'next', member: '撰稿' });

    expect(ticket.signal.aborted).toBe(false);
    expect(members.inFlight().map((one) => one.workId)).toEqual(['next']);
  });
});

// ── 接线那一层 ────────────────────────────────────────────────────────────

interface Wired {
  readonly store: WorkStore;
  readonly members: MemberRegistry;
  /** 每次执行体接手时记一笔：接的是哪一项，**以及那一刻树长什么样**。 */
  readonly handed: { readonly id: string; readonly tree: readonly WorkItem[] }[];
  /** 放这一位成员收场。 */
  release(workId: string): void;
  start(): Promise<unknown>;
}

/** 把一份名册包成池子：不管问哪条会话都交出它（与 `member-lifecycle.test.ts` 同形）。 */
function poolOf(members: MemberRegistry): MemberRegistryPool {
  return { of: () => members, cancel: () => [], drop: () => undefined };
}

/**
 * 真的团长运行：真扩展（`teamAgentExtension`）、真名册、真存储。
 *
 * 成员执行体是替身，但**时序与 `member.ts` 逐字同序**：先 `ticket.settle` 把名册划掉，
 * 再由 `.then` 去写工作项终态。本文件要证的那条前提，成立与否全看这个顺序。
 */
async function makeWired(
  attempts: readonly ScriptedAttempt[] = [textStep('已经交代下去了')],
): Promise<Wired> {
  fixture = await makeAgentFixture({ attempts });
  const members = createMemberRegistry();
  const handed: { id: string; tree: readonly WorkItem[] }[] = [];
  const gates = new Map<string, () => void>();
  const team = {
    actor: { team: TEAM.name, role: 'leader' as const },
    config: TEAM,
    members: poolOf(members),
  };
  const state = {} as {
    store: WorkStore;
    settler: ReturnType<typeof createWorkSettler>;
  };
  const provider = {
    create: () => ({
      executors: {
        [MEMBER_ASSIGNEE_KIND]: {
          /*
           * `store` / `settler` 在下面才声明——**这不是笔误**：执行体要拿到的正是那一份
           * 包过派发层的存储，而那一份只有在配置拼好之后才取得到，两者互相需要对方。
           * 闭包体在装配之后才跑，因此引用一个后声明的 `const` 是安全的。
           */
          start: async (item: WorkItem) => {
            handed.push({ id: item.id, tree: await state.store.load() });
            const ticket = members.begin({
              workId: item.id,
              member: memberParamsOf(item.assignee) ?? '(不是成员)',
            });
            const done = new Promise<void>((resolve) => gates.set(item.id, resolve)).then(() => {
              // **与 `member.ts` 的 finally 逐字同序**：划名册是最后一句。
              ticket.settle({ status: 'completed' });
            });
            void done.then(() => state.settler.settleMember(item, { status: 'completed' }));
          },
        },
      },
      coordination: teamWorkContribution(team),
      dispose() {},
    }),
  };
  const contribution = workRunContribution();
  const materialized = await contribution.materialize({
    workspace: fixture.workspace,
    experts: fixture.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const teamWiring = wiring({ team, work: false });
  const base = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...teamWiring,
    extensions: {
      ...teamWiring.extensions,
      ...materialized.extensions,
    },
  } as AgentConfig;
  const attachment = await contribution.attach?.({
    run: fixture.run,
    config: base,
    environment: {},
    input: async () => ({ outcome: 'cancelled' }),
    events: base.events ?? (() => undefined),
    extensionSlots: {
      consumers: (slot) =>
        slot === WORK_EXECUTOR_SLOT
          ? [
              {
                owner: { id: '@topos/plugin-team', version: '0.0.1', generation: 1 },
                value: () => provider,
                release() {},
              },
            ]
          : [],
    },
  });
  if (attachment === undefined) {
    throw new Error('Work 运行贡献没有装配附件');
  }
  const config = attachment.config as AgentConfig;
  // **同一份存储**：`workStoreFor` 按运行记一份，扩展与本用例问到的是同一个实例。
  const resolved = workStoreFor(fixture.run, config);
  if (resolved === undefined) {
    throw new Error('这次装配没有工作项面');
  }
  state.store = resolved;
  state.settler = createWorkSettler({
    store: state.store,
    onRejected: (rejection) => {
      throw new Error(`写回被拒：${rejection.message}`);
    },
  });
  const agent = fixture.agent(config);
  await attachment.ready?.(agent, config);
  return {
    store: state.store,
    members,
    handed,
    release: (workId): void => {
      gates.get(workId)?.();
    },
    start: async () => {
      try {
        return await agent.start({ input: [{ type: 'user.message', text: '开工' }] });
      } finally {
        await attachment.close();
      }
    },
  };
}

describe('落点：动手那一刻，刚收场那一项在树上已经是终态', () => {
  /**
   * **这是二期唯一一条真正需要被证明的前提。**
   *
   * `member-claim.ts` 那个位置不满足它：`ticket.settle` 是成员 `finally` 的最后一句，
   * 而工作项终态写回还要再过一次 `.then` + 一次 `store.load()`。认领源醒来那一刻，
   * 刚收场那一项在树上**仍是 `in_progress`**，它的后继算出来永远不就绪——自动派发
   * 每一次都恰好落空，且没有任何一处会报错。
   *
   * 因此判据落在**执行体接手 t2 的那一刻拿到的那份树**上，不落在"最后 t1 是 done"：
   * 后者对一个永远落空的实现完全免疫。
   */
  it('t1 收场把团长叫醒 → t2 被自动派出去，且那一刻 t1 在树上已经是 done', async () => {
    const wired = await makeWired();
    await wired.store.apply([
      { kind: 'create', item: forMember('t1', '撰稿') },
      {
        kind: 'create',
        item: forMember('t2', '核查', { detail: '核到能发为止', dependsOn: ['t1'] }),
      },
    ]);
    await wired.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);
    const run = wired.start();

    await until(async () => (fixture?.transport.requests.length ?? 0) >= 1 || undefined);
    wired.release('t1');
    const second = await until(async () => wired.handed[1]);
    wired.release('t2');
    await run;

    expect(second.id).toBe('t2');
    // **前提本身**：动手那一刻它已经是终态，不是"事后终归会是"。
    expect(second.tree.find((item) => item.id === 't1')?.status).toBe('done');
    // 顺带钉住：接线之后这条路也不改团长写下的正文（它会原样上屏，见上一节）。
    expect(second.tree.find((item) => item.id === 't2')?.detail).toBe('核到能发为止');
  }, 30_000);

  /**
   * **自动派发出问题时，不许把一条已经回来的结论卡在半路。**
   *
   * 这条钩子跑在一次收场的路径上：抛出去只会让一次本来收好的运行变成异常收尾，
   * 而成员的结论早就在黑板上了。所以出口是"咽掉 + 如实说一句"，两半都要断言——
   * 只断言"没炸"的话，一个把错误整个吞掉、屏幕上什么都不说的实现照样绿。
   */
  it('自动派发出错时唤醒照样送到，并且如实说一句"没能自动往下推"', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('收到')] });
    const members = createMemberRegistry();
    const broken: WorkStore = {
      load: () => Promise.reject(new Error('这块盘读不动了')),
      apply: () => Promise.reject(new Error('这块盘写不动了')),
    };
    const agent = fixture.agent({
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      ...wiring({
        team: {
          actor: { team: TEAM.name, role: 'leader' },
          config: TEAM,
          members: poolOf(members),
        },
        work: { store: broken },
      }),
    } as AgentConfig);
    const ticket = members.begin({ workId: 't1', member: '撰稿' });

    const run = agent.start({ input: [{ type: 'user.message', text: '开工' }] });
    await until(async () => (fixture?.transport.requests.length ?? 0) >= 1 || undefined);
    ticket.settle({ status: 'completed' });
    await run;

    // 唤醒变成了第二次模型请求 —— 那条结论没被这次失败卡住。
    expect(fixture.transport.requests.length).toBe(2);
    const said = fixture.events.filter(
      (event) => event.type === 'notice' && event.code === TEAM_AUTO_DISPATCH_FAILED_CODE,
    );
    expect(said).toHaveLength(1);
  }, 30_000);
});

/**
 * **新挂点：团长这一轮工具调用返回之后也跑一遍派发**（三期，D5）。
 *
 * 此前唯一的挂点是"某位成员收场之后"（`MemberSettledHook`）。于是团长一口气建完三项
 * 之后，**一个人都不会动**——要等到某个已经在跑的人收场才轮得到第一位；而团长这一轮
 * 里根本没有人在跑，那一刻永远不会到来。这正是 proposal 第三层描述的现象。
 *
 * 挂在**步首**（`agent/pre-step`）而不是 `store.apply` 里面：在 apply 里递归派发会让
 * 一次写入变成一串写入，而 `withStoreLock` 罩不住那种重入（它锁的是"读→挑→写"整段，
 * 不是单次 apply）。步首这个位置同时满足另外两条——它在**上一步的工具调用全部返回
 * 之后**，且此刻不在任何锁里。
 *
 * ## 判据为什么必须走真的工具
 *
 * 用例里直接 `store.apply` 建项的话，测的是"树变了之后有没有人派"，而这条挂点要证的
 * 恰恰是**模型这一轮说完话之后有没有人派**——两者的区别就是那个永远不会到来的时刻。
 * 所以这里让假模型真的去调 `work_create`，走的是产线上那条链。
 */
describe('新挂点：团长建完项，不必等谁收场就有人开工', () => {
  it('一轮里建三项互不依赖的成员项，三个人同时开工；带 hold 的那一项不动', async () => {
    const wired = await makeWired([
      toolStep([
        {
          callId: 'c1',
          name: 'work_create',
          input: { id: 'a', title: '第一件', assignee: 'member', member: '撰稿' },
        },
        {
          callId: 'c2',
          name: 'work_create',
          input: { id: 'b', title: '第二件', assignee: 'member', member: '核查' },
        },
        {
          callId: 'c3',
          name: 'work_create',
          input: { id: 'c', title: '第三件', assignee: 'member', member: '复核' },
        },
        {
          callId: 'c4',
          name: 'work_create',
          input: {
            id: 'held',
            title: '先摆着这件',
            assignee: 'member',
            member: '校对',
            hold: true,
          },
        },
      ]),
      textStep('已经交代下去了'),
    ]);
    const run = wired.start();

    // 三位同时在跑。**不必先建并行容器**——旧的层锁在这里会只放行第一位。
    await until(async () => (wired.handed.length >= 3 ? wired.handed : undefined));
    const started = wired.handed.map((one) => one.id);
    // 压着的那一项：等到三位都起来之后再看它，此刻同一趟派发早已走完。
    const held = (await wired.store.load()).find((one) => one.id === 'held');
    for (const id of started) {
      wired.release(id);
    }
    await run;

    expect([...started].sort()).toEqual(['a', 'b', 'c']);
    expect(held?.status).toBe('pending');
  }, 30_000);
});

/**
 * **这条通知是这一轮唯一改动的面向用户错误消息，而它此前一个字都没人守。**
 *
 * 上一条用例只断言 `code` 与"发了一条"，正文完全不看——把它改回上一版那句
 * 「请在工作项列表里手动把下一项设为进行中」不会红任何东西，而那句话恰恰有三处错：
 * 界面上没有叫那个名字的东西、"设为进行中"这个动作根本不存在（那张卡是只读的）、
 * 拿 JS 异常原文冒充"原因"。
 *
 * ## 判据是结构，不是句子
 *
 * `rules/user-facing-copy.md` 结尾写得很清楚：要守的是**结构**。所以这里不钉措辞
 * （钉了的话每一次润色都是一次假红），只钉两件改一个字就塌的事：诊断信息真的带上了，
 * 以及**整句里没有一个内部标识**。
 */
describe('自动派发失败时对用户说的那句话', () => {
  const FAILURE = 'ENOENT: no such file or directory';
  const message = autoDispatchFailedMessage(new Error(FAILURE));

  it('把诊断信息带上了——否则产线上这条通知出现时没人说得出为什么', () => {
    expect(message).toContain(FAILURE);
  });

  /**
   * **内部标识一个都不许上屏**（`rules/user-facing-copy.md` 禁令一）。这几个词是本仓
   * 内部的键名与状态枚举，用户从来没在任何界面上见过它们。
   */
  it('没有把内部标识当名词抛给用户', () => {
    const leaked = ['work', 'team', 'subagent', 'in_progress', 'pending', 'blocked'].filter((one) =>
      message.includes(one),
    );

    expect(leaked).toEqual([]);
  });

  /**
   * **三段都在，而且次序对。**
   *
   * 三段式：出了什么事 → 你可以做什么 → （技术细节：异常原文）。判据把**四个位置**
   * 一起钉住，缺一条就有一种改坏了却不红的写法——下面每一条都是实测能骗过更松版本的：
   *
   *  - 不断言第一段存在：整段删掉，用户读到「您可以要求继续推进」却不知道出了什么事。
   *  - 不断言可执行那一段存在：删掉它，剩下"出错了 + 异常原文"，没有下一步。
   *  - 只钉 `（技术细节：` 这个**抬头**的位置：把**异常原文**原样搬到整句最前面，
   *    抬头还在原处，用例照绿——而这条用例自称守的正是"异常原文不冒充该做什么"。
   *  - `indexOf` 的返回值不判 `>= 0`：找不到时是 `-1`，而 `-1` 小于任何正数，
   *    顺序断言恒真（上一版就栽在这里）。
   *
   * 钉的一律是常量与喂进去的数据，不是句子——措辞怎么润色都不会假红。
   */
  it('整条消息恰好是三段加上异常原文，一段不缺、一段不多、次序不乱', () => {
    const parts = [AUTO_DISPATCH_WHAT_HAPPENED, AUTO_DISPATCH_ACTION, AUTO_DISPATCH_DETAIL_PREFIX];

    /*
     * **每一段得真的说了句话，而不只是够长。**
     *
     * 下面那句全等断言对"把常量掏空"是恒真的——两边同步变，所以这里必须先卡住内容。
     * 但**卡长度是卡不住的**：上一版写 `length < 4`，而 `'。。。。'` 与四个空格都够
     * 四个字符，那一整段在消息里当场蒸发，用例照绿——阈值定在几，就有几个字符的缩写
     * 能钻过去。所以判据换成**剥掉标点、符号与空白之后还剩几个实义字**。
     */
    expect(parts.filter((one) => one.replace(/[\p{P}\p{S}\p{Z}\s]/gu, '').length < 2)).toEqual([]);

    /*
     * **三段互不相同。**
     *
     * 把可执行那一段的字面值改成第一段的原文，消息就变成同一句话说两遍、没有任何
     * 下一步——而它每一段都很长（长度关过得去）、全等拼接也是两边同步变。
     *
     * **只挡"逐字相同"这一格，不是这一族。** 把那一段改写成另一句同义的"出错了"，
     * 三段仍然互不相同、仍然够长——那一格见下面「守不住的」。
     */
    expect(new Set(parts).size).toBe(parts.length);

    /*
     * **恰好是这几段按这个次序拼起来的。**
     *
     * 换掉 `indexOf` 那一套是因为它验错了对象：`indexOf` 只找**首次**匹配，命中的位置
     * 不必是那一段真正被拼进去的位置。实测——把可执行段缩成 `'。'` 之后，
     * `indexOf('。')` 命中的是第一段末尾那个句号，位置校验校的是别人，全绿。
     *
     * 这条用例被连续三轮打穿，三次都是同一个错误的不同姿势（恒真藏在比较里 / 藏在
     * 空串里 / 藏在首次匹配里）。全等拼接一次性堵掉整族：删段、重排、句首塞一份异常
     * 原文的副本，都会红。
     *
     * **守不住的三样，如实列出来。** 都需要判断"这句话说的是不是它该说的那件事"，
     * 也就是断言词句——与本仓禁止断言文案那条直接冲突，因此不追：
     *
     *  1. 把 `（技术细节：` 改成 `（今天天气：`；
     *  2. 把第一段与可执行段两个常量的字面值对调（次序在用户眼里颠倒）；
     *  3. **把可执行段改写成另一句"出错了"**——两句都在说出了什么事、一个下一步都没有，
     *     而三段照旧够长、互不相同、拼接全等。这一样是这里防护力的真实上限。
     */
    expect(message).toBe(`${parts.join('')}${FAILURE}）`);
  });
});
