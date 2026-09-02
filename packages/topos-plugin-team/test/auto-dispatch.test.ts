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
  applyWorkOperation,
  createWorkExecutorRegistry,
  createWorkSettler,
  createWorkStore,
  dispatchingWorkStore,
  workStoreFor,
  type WorkItem,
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
  type MemberRegistryPool,
} from '@/runtime';
import { MEMBER_ASSIGNEE_KIND, memberAssignee, memberParamsOf, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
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
   * **同层名额那道闸不能靠"写进去被拒"来兑现**：那样每一次收场都会往盘上打一次被拒的
   * 操作，而挑中的那一项从此再也轮不到（本轮只试一次）。判据落在"一项都没派出去"。
   */
  it('同层有人占着名额时不推，且不是靠写入被拒兜住的', async () => {
    const bench = await makeBench();
    await bench.seed([
      forMember('t1', '撰稿'),
      forMember('busy', '撰稿'),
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

describe('团长的编排权不被自动派发夺走', () => {
  /**
   * **没声明前置的项不自动推**：那是团长还没做的编排决定（他可能正打算改指派、改细节，
   * 或者在等用户拍板），不是一句已经写下的、等着被兑现的声明。
   */
  it('一条没有 dependsOn 的待办项，不会因为别人收场就被推出去', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿'), forMember('t2', '核查')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'done' }]);

    expect(await dispatch(bench)).toEqual({ pushed: [], writes: 0 });
    expect((await bench.itemOf('t2'))?.status).toBe('pending');
  });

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
});

describe('等终态', () => {
  it('解析不到的标识当作不必等——一条不在树上的记录永远等不到终态', async () => {
    const bench = await makeBench();

    expect(await awaitTerminal(bench.store, ['查无此项'], { attempts: 1 })).toBe(true);
  });

  it('还在进行中的项等不到，预算用完如实交出 false', async () => {
    const bench = await makeBench();
    await bench.seed([forMember('t1', '撰稿')]);
    await bench.store.apply([{ kind: 'update', id: 't1', status: 'in_progress' }]);

    expect(await awaitTerminal(bench.store, ['t1'], { attempts: 2, tick: async () => {} })).toBe(
      false,
    );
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
async function makeWired(): Promise<Wired> {
  fixture = await makeAgentFixture({ attempts: [textStep('已经交代下去了')] });
  const members = createMemberRegistry();
  const handed: { id: string; tree: readonly WorkItem[] }[] = [];
  const gates = new Map<string, () => void>();

  const executors = createWorkExecutorRegistry({
    onStalled: (one) => {
      throw new Error(`不该停摆：${one.kind} / ${one.workId}`);
    },
    executors: {
      [MEMBER_ASSIGNEE_KIND]: {
        /*
         * `store` / `settler` 在下面才声明——**这不是笔误**：执行体要拿到的正是那一份
         * 包过派发层的存储，而那一份只有在配置拼好之后才取得到，两者互相需要对方。
         * 闭包体在装配之后才跑，因此引用一个后声明的 `const` 是安全的。
         */
        start: async (item) => {
          handed.push({ id: item.id, tree: await store.load() });
          const ticket = members.begin({
            workId: item.id,
            member: memberParamsOf(item.assignee) ?? '(不是成员)',
          });
          const done = new Promise<void>((resolve) => gates.set(item.id, resolve)).then(() => {
            // **与 `member.ts` 的 finally 逐字同序**：划名册是最后一句。
            ticket.settle({ status: 'completed' });
          });
          void done.then(() => settler.settleMember(item.id, { status: 'completed' }));
        },
      },
    },
  });

  const config = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wiring({
      team: {
        actor: { team: TEAM.name, role: 'leader' },
        config: TEAM,
        members: poolOf(members),
      },
      work: { executors },
    }),
  } as AgentConfig;
  // **同一份存储**：`workStoreFor` 按运行记一份，扩展与本用例问到的是同一个实例。
  const resolved = workStoreFor(fixture.run, config);
  if (resolved === undefined) {
    throw new Error('这次装配没有工作项面');
  }
  const store = resolved;
  const settler = createWorkSettler({
    store,
    onRejected: (rejection) => {
      throw new Error(`写回被拒：${rejection.message}`);
    },
  });
  const agent = fixture.agent(config);
  return {
    store,
    members,
    handed,
    release: (workId): void => {
      gates.get(workId)?.();
    },
    start: () => agent.start({ input: [{ type: 'user.message', text: '开工' }] }),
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
