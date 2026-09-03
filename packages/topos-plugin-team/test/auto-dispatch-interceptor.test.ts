/**
 * **步首那条自动派发拦截器本身**：它真的被装上了，它那两道守卫真的在守。
 *
 * `test/auto-dispatch.test.ts` 那条接线用例证明的是"团长建完项就有人开工"，而它只有
 * **一次运行**、身份只有**团长**一档——两道守卫删掉它照样绿。这里补的正是那两档：
 *
 *  1. **认自己那次运行**（`payload.runId`）。拦截器挂在**进程级**总线上，不认的话，
 *     同进程里并发的另一次运行的每一步都会替本运行跑一遍派发。判据落在**树上到底动没动**，
 *     不是"源码里那一行还在"——`@topos/plugin-work` 的 `injection-isolation.test.ts`
 *     守同一条性质，用的是同一种判据（它守的是日志里写没写）。
 *  2. **成员身份下一条都不装**。成员运行顺着配置继承同一个名册池子与同一棵树，
 *     装上去就是让成员替团长派活——而「成员不许派活」是编排权的硬规矩。
 *
 * 外加四组：**这条拦截器的 id 就是那个导出的常量**（那句"导出给用例钉住"此前没有任何
 * 东西守着，本仓点名过这个形状）、**树没动过就整趟跳过**、**用户按停之后整趟不做**，
 * 以及**那个指纹只在"确实没得可派"时才坐实**。
 *
 * 最后一组是第七轮评审补的，因为前面那些读盘计数用例**对它完全免疫**：把
 * `quiet = dispatched?.length === 0 ? print : undefined` 改成无条件 `quiet = print`，
 * 那两条照样全绿（实证）。判据因此换成**树到底动没动**——读盘次数分不开这两种实现。
 *
 * ## 替身有四样，以及这里**没有**验到什么
 *
 * 上一版这段写的是「真组合根、真运行、真拦截器；只有存储是内存里的一份」——**那句话
 * 夸大了**，而这个文件存在的一半理由正是"不许留一句谁都不会发现的假话"，同一把尺子
 * 要量到自己身上。逐样列清楚：
 *
 *  - `WorkStore`：内存一份，因为这里要**数读了几次盘**（"跳过"唯一的现象）；
 *  - `MemberRegistryPool`：手搭的三个方法，每次交一份空名册；
 *  - `AgentConfig`：`as AgentConfig` 拼的，只有本包读的那几个键是真的；
 *  - `AgentExtensionContext`：`as unknown as`，`suite` 给的是 `undefined`
 *    （本包这条扩展一个字都不读它）。
 *
 * **真运行、真会话、真进程级事件总线是真的**（`createProcessContext` 一路装到
 * `beginRun`），拦截点也是真的走总线派发。
 *
 * 下面「座次」那一节补的是上一版**整块没验**的那一半：它走
 * `attachRunInterceptors`（组合根真正用的那条挂载路径，含 `seatedInterceptors` 的重名闸
 * 与按 order 排序），而不是手工 `attach`。手工那条只证明得了"扩展的返回值长这样"，
 * 证明不了"组合根真的把它坐进了链子"——尤其是这一期新导出的
 * `PLUGIN_INTERCEPTOR_ORDER_RANGE` 那条通道**不做区间校验**（`interceptors.ts` 自己
 * 写着），`order >= 100` 只是代理指标，不是这件事本身。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@core/composition/index';
import type { AgentConfig } from '@core/composition/agent';
import { attachRunInterceptors, registerRunInterceptor } from '@core/extension/index';
import type { AgentExtensionContext, RunInterceptor } from '@core/extension/index';
import { AGENT_PRE_STEP } from '@core/loop/events';
import { applyWorkOperations } from '@topos/plugin-work';
import type { WorkApplyResult, WorkItem, WorkStore } from '@topos/plugin-work';

import { createMemberRegistry } from '@/member-registry';
import {
  AUTO_DISPATCH_ACTION,
  TEAM_AUTO_DISPATCH_INTERCEPTOR_ID,
  teamAgentExtension,
  type MemberRegistryPool,
} from '@/runtime';
import { memberAssignee, type TeamActor, type TeamConfig } from '@/types';

import { dropHome, makeHome } from './support/composition';
import { wiring } from './support/wiring';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer', writable: true }],
};

const LEADER: TeamActor = { team: TEAM.name, role: 'leader' };
const MEMBER: TeamActor = { team: TEAM.name, role: 'member', member: '撰稿' };

function pendingItem(id: string): WorkItem {
  return {
    id,
    title: `${id} 这一项`,
    status: 'pending',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, '撰稿'),
    origin: { kind: 'model' },
  };
}

interface Bench {
  readonly interceptors: readonly RunInterceptor[];
  /** 每次 `load` 记一笔。**它是"这一趟到底扫没扫"的唯一证据**（见文件末那一节）。 */
  loads(): number;
  items(): readonly WorkItem[];
  /** 从用例这一侧改树，走的是**同一条写入出口**。 */
  apply(operations: Parameters<WorkStore['apply']>[0]): Promise<WorkApplyResult>;
  /** 这次装配对用户说过的那几句话，按序。 */
  notices(): readonly string[];
  /** 冒充某一次运行的一步。 */
  fireStep(runId: string): Promise<void>;
  /** 掐掉这次运行（用户按停走的就是这一下）。 */
  abort(): void;
  /**
   * 走**另一个挂点**：让一位成员收场，再跑一遍那条认领源（`memberAwareClaim`）。
   *
   * 这条路与步首那条各有各的入口，因此两条都要各自被守住——它此前一条用例都没有。
   */
  settleMemberThroughClaim(): Promise<void>;
  detach(): void;
}

interface BenchOptions {
  /** 读盘就抛。用在"同一句不重复、不同的都说"那一节。 */
  readonly broken?: (() => never) | undefined;
  /**
   * 怎么把拦截器挂上去。
   *
   * `direct` = 逐条 `attach`，只涉及本包交出来的那几条，读盘次数因此可数；
   * `root` = 走组合根真正用的 `attachRunInterceptors`（含重名闸与按 order 排序，
   * 并且会把**全局注册的那些**一起挂上）——座次那一节要的正是它。
   */
  readonly seat?: 'direct' | 'root' | undefined;
  /**
   * **写入这一刻的故障**，可开可关（返回 `undefined` 即这次不注入）。
   *
   * 两档对应两种真实处境，且**不能合并**：`reject` 是树把这一批拒了（写入出口回了
   * `ok:false`），`throw` 是存储自己炸了。前者此前被整个咽掉——那正是要修的那个洞。
   */
  readonly applyFault?: (() => 'reject' | 'throw' | undefined) | undefined;
}

/**
 * 一条真运行 + 真事件总线，外加**四样替身**（逐样列在文件头，别在这里再写一遍）。
 *
 * 存储做成替身不是图省事：这几条用例要数**读了几次盘**，而那正是"整趟跳过"唯一的现象。
 */
async function makeBench(
  actor: TeamActor,
  seed: readonly WorkItem[] = [],
  options: BenchOptions = {},
): Promise<Bench> {
  const { broken, applyFault } = options;
  const seat = options.seat ?? 'direct';
  const home = await makeHome('team-dispatch-interceptor');
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });

  let items: readonly WorkItem[] = seed;
  let loads = 0;
  const store: WorkStore = {
    load: async (): Promise<readonly WorkItem[]> => {
      loads += 1;
      broken?.();
      return items;
    },
    apply: async (operations): Promise<WorkApplyResult> => {
      const fault = applyFault?.();
      if (fault === 'throw') {
        throw new Error('这块盘写不动了');
      }
      if (fault === 'reject') {
        // 形状照真的那道闸：写入出口回一条**结构化**的拒绝，一个字节都不落盘。
        return { ok: false, code: 'layer-busy', message: '执行者「撰稿」此刻正在进行别的工作项' };
      }
      const result = applyWorkOperations(items, operations);
      if (result.ok) {
        items = result.items;
      }
      return result;
    },
  };
  // **一份共享的名册**：用例要握住它，才驱动得了"某位成员收场"那条挂点。
  const registry = createMemberRegistry();
  const pool: MemberRegistryPool = {
    of: () => registry,
    cancel: () => [],
    drop: () => undefined,
  };
  const notices: string[] = [];
  const config = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    /*
     * **只在坏存储那几条上接事件汇**：接了它 `workStoreFor` 会再包一层发布器，
     * 而那一层自己也读盘——数读盘次数的那几条会被它带偏。
     */
    ...(broken === undefined && applyFault === undefined
      ? {}
      : {
          /*
           * **只收通知帧**：同一个事件汇上还走着工作项快照与增量（`publishingWorkStore`
           * 在配了 `events` 时接上来的那一层），它们没有 `message`。不筛的话，
           * "说了几句话"会把一堆空串也数进去。
           */
          events: (event: { type?: string; message?: string }): void => {
            if (event.type === 'notice') {
              notices.push(event.message ?? '');
            }
          },
        }),
    ...wiring({ team: { actor, config: TEAM, members: pool }, work: { store } }),
  } as AgentConfig;
  const installed = teamAgentExtension()({
    run,
    config,
    suite: undefined,
  } as unknown as AgentExtensionContext);
  const interceptors = installed?.interceptors ?? [];
  const detachers =
    seat === 'root'
      ? [attachRunInterceptors({ run, config, cache: undefined }, interceptors)]
      : interceptors
          .map((one) => one.attach({ run, config, cache: undefined }))
          .filter((one): one is NonNullable<typeof one> => one !== undefined);

  return {
    interceptors,
    loads: () => loads,
    items: () => items,
    apply: (operations) => store.apply(operations),
    notices: () => notices,
    fireStep: async (runId): Promise<void> => {
      await runtime.registry.events.run(
        AGENT_PRE_STEP,
        {
          runId,
          sessionId: 's1',
          turnIndex: 0,
          stepIndex: 0,
          claim: { inputs: [] },
          owesTools: false,
        },
        async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
      );
    },
    abort: (): void => {
      run.abort('用户按停');
    },
    settleMemberThroughClaim: async (): Promise<void> => {
      registry.begin({ workId: 'earlier', member: '撰稿' }).settle({ status: 'completed' });
      // 原来那一份交空表，于是"等成员"这一档才轮得到（`memberAwareClaim` 先问原来那份）。
      await installed?.claim?.(async () => [])();
    },
    detach: (): void => {
      for (const one of detachers) {
        one();
      }
      run.dispose();
      workspace.dispose();
      runtime.dispose();
    },
  };
}

function statusOf(bench: Bench, id: string): string | undefined {
  return bench.items().find((one) => one.id === id)?.status;
}

describe('这条拦截器真的被装上了', () => {
  /**
   * **钉住那个导出的常量。** `TEAM_AUTO_DISPATCH_INTERCEPTOR_ID` 的注释写着"导出给用例
   * 钉住"，而在这条用例之前全仓没有任何测试引用它——那正是本仓点名过的形状
   * （有实现、有导出、零调用者），只是更糟：连注释都在说假话。
   */
  it('团长这一轮交出一条拦截器，id 就是那个导出的常量', async () => {
    const bench = await makeBench(LEADER);

    expect(bench.interceptors.map((one) => one.id)).toEqual([TEAM_AUTO_DISPATCH_INTERCEPTOR_ID]);

    bench.detach();
  });

  /** 座次要落在插件区间里：内置那八条挤在 10–70，插进它们中间没有任何一处会报错。 */
  it('座次在插件区间内，插不到内置那几条中间去', async () => {
    const bench = await makeBench(LEADER);

    expect(bench.interceptors[0]?.order).toBeGreaterThanOrEqual(100);

    bench.detach();
  });
});

/**
 * **组合根真的把它按 order 坐进了链子。**
 *
 * 上面那两条只看得到**扩展的返回值**——它们对一条"造出来了但组合根根本没挂"的实现
 * 完全免疫。这一节因此走 `attachRunInterceptors`：那是组合根唯一的挂载路径，它把
 * 运行级的这一条与**全局注册的那些**合成一队、过重名闸、按 order 排序之后逐个挂上。
 *
 * 座次用两条**探针**钉死，探针本身不读任何文案——一条坐在本条前面、一条坐在后面，
 * 各自记下自己跑的那一刻树长什么样。本条夹在中间，两条探针看到的树就必然不同。
 * 这同时把源码里如实写下的那条滞后（每步注入坐在 30，排在本条**之前**，因此模型这一步
 * 看到的仍是旧状态）变成一条会红的用例。
 */
describe('走组合根那条挂载路径', () => {
  it('经 attachRunInterceptors 挂上之后照常派发，且座次真的在两条探针之间', async () => {
    const seen: Record<string, string | undefined> = {};
    /** 被观察的那棵树。**先注册探针、后建 bench**，所以这里必须是个可改的引用。 */
    let tree: () => readonly WorkItem[] = () => [];
    const probe = (id: string, order: number): RunInterceptor => ({
      id,
      order,
      attach: ({ run }) =>
        run.session.workspace.process.registry.events.use(
          AGENT_PRE_STEP,
          async (_payload, next) => {
            seen[id] = tree().find((one) => one.id === 't1')?.status;
            return next();
          },
        ),
    });

    // 先建一份只用来问座次的 bench（它自己那条链里没有探针）。
    const probed = await makeBench(LEADER, [], { seat: 'root' });
    const order = probed.interceptors[0]?.order ?? 0;
    probed.detach();
    const offs = [
      registerRunInterceptor(probe('probe-before', order - 1)),
      registerRunInterceptor(probe('probe-after', order + 1)),
    ];
    const seated = await makeBench(LEADER, [pendingItem('t1')], { seat: 'root' });
    tree = seated.items;

    await seated.fireStep('r1');

    // 它真的被叫到了——挂载路径换成组合根那一条之后仍然成立。
    expect(statusOf(seated, 't1')).toBe('in_progress');
    // 坐在它前面的那条看到的是派发之前，后面那条看到的是之后。
    expect(seen['probe-before']).toBe('pending');
    expect(seen['probe-after']).toBe('in_progress');

    for (const off of offs) {
      off();
    }
    seated.detach();
  });
});

describe('两道承重的守卫', () => {
  /**
   * **成员身份下一条都不装。**
   *
   * 判据落在"装没装"而不是"装了但没干活"：成员运行拿到的是同一棵树，装上去之后哪怕
   * 这一次恰好没得可派，下一次也会派——「成员不许派活」这条规矩不该靠运气兑现。
   */
  it('成员那一轮一条拦截器都不装', async () => {
    const bench = await makeBench(MEMBER, [pendingItem('t1')]);

    expect(bench.interceptors).toEqual([]);

    bench.detach();
  });

  /**
   * **别人那一步：这棵树一个字都不许动。**
   *
   * 拦截器挂在进程级总线上，同进程并发的另一次运行的每一步都会把它叫一遍。不认 `runId`
   * 的话，那次运行的节奏会驱动**本运行**的派发——而两次运行手里的名册、身份、名单
   * 都不是同一份。
   */
  it('并发的另一次运行触发同一个拦截点时，一项都不推', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    await bench.fireStep('r-other');

    expect(statusOf(bench, 't1')).toBe('pending');
    // 连盘都不该读一次：早退发生在指纹那一步之前。
    expect(bench.loads()).toBe(0);

    bench.detach();
  });

  /** 对照：**自己那一步**照常派——不然上一条对一个整块坏掉的实现也免疫。 */
  it('自己那一步照常把待办推出去', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    await bench.fireStep('r1');

    expect(statusOf(bench, 't1')).toBe('in_progress');

    bench.detach();
  });
});

/**
 * **树没动过就整趟跳过。**
 *
 * 步首挂点每一步都跑，而一趟派发要读一次盘加一轮对每一项问闸门的扫描。团长连说几句话、
 * 一个字都没改树的那些步，每一步都在白扫整棵树。
 *
 * 判据是**读了几次盘**：跳过的那一步只读一次（算指纹），没跳过的那一步读两次
 * （指纹一次、锁里决策一次）。断"树没变"是断不出来的——一个每步都全扫的实现同样
 * 不会改变树。
 */
describe('树没动过就不再扫一遍', () => {
  it('连着三步不改树：第三步只为算指纹读一次盘，不再进那一趟扫描', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    await bench.fireStep('r1'); // 第一步：派出去了，指纹是"改之前"的那一份，不坐实
    const afterFirst = bench.loads();
    await bench.fireStep('r1'); // 第二步：树变了 → 扫一遍 → 没得可派 → 指纹坐实
    const afterSecond = bench.loads();
    await bench.fireStep('r1'); // 第三步：指纹没变 → 整趟跳过

    expect(statusOf(bench, 't1')).toBe('in_progress');
    // 第二步真的扫了（指纹 + 锁内决策两次读盘）。
    expect(afterSecond - afterFirst).toBe(2);
    // 第三步只算了指纹。
    expect(bench.loads() - afterSecond).toBe(1);

    bench.detach();
  });

  /**
   * **树又变了就得重新扫。**
   *
   * 这一条守的是那个幂等判据没有滑成"第一次之后再也不扫"——那种实现在上一条里同样
   * 全绿（它也只读一次盘），只有这一条分得开。
   */
  it('树再变一次，下一步照常把新的那一项推出去', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);
    await bench.fireStep('r1');
    await bench.fireStep('r1');
    await bench.fireStep('r1'); // 到这里指纹已经坐实、后续步会跳过

    // 走同一条写入出口把树改掉：t1 收场，同一个人手上换一件新的。
    await bench.apply([
      { kind: 'update', id: 't1', status: 'done' },
      { kind: 'create', item: pendingItem('t2') },
    ]);
    await bench.fireStep('r1');

    expect(statusOf(bench, 't2')).toBe('in_progress');

    bench.detach();
  });
});

/**
 * **用户按停之后，这条挂点一个人都不许再起**（`auto-dispatch.ts` 文件头第 5 条）。
 *
 * 判定落在**这一趟做没做**上，而不是"源码里那一行还在"。少了它，按停之后团长这一轮
 * 每一步都还在派人，而 `runTurns` 的 `finally` 会去等这些刚起来的人——上限是名册那个
 * 墙钟（缺省 30 分钟）。用户按下的那一下于是变成"再等半小时"。
 */
describe('中止之后这挂点整趟不做', () => {
  it('运行被掐之后，步首那一趟一项都不派、盘都不读', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    bench.abort();
    await bench.fireStep('r1');

    expect(statusOf(bench, 't1')).toBe('pending');
    // 早退发生在指纹那一步之前：一次读盘都不该发生。
    expect(bench.loads()).toBe(0);

    bench.detach();
  });

  /**
   * **收场钩子那条路要单独守。** 它与步首那条各有各的入口——评审复现出来的那条路走的
   * 正是这一条：成员收场 → `awaitTerminal` 开始等 → 用户按停（此刻在飞名册恰好是空的，
   * `cancelAll` 扫了个寂寞）→ 等待返回 → 派发照跑 → 起一位**全新的、没被中止的**成员。
   *
   * 判据除了"没派出去"还要加上**一次盘都没读**：只断前者的话，一个「等完了才发现被中止」
   * 的实现照样绿，而那个实现要把 `awaitTerminal` 整份预算烧完才轮到那句判断。
   */
  it('运行被掐之后，成员收场那一趟同样整趟不做', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    bench.abort();
    await bench.settleMemberThroughClaim();

    expect(statusOf(bench, 't1')).toBe('pending');
    expect(bench.loads()).toBe(0);

    bench.detach();
  });

  /** 对照：**没被掐**的时候，成员收场那一趟照常把下一项派出去。 */
  it('没被掐时，成员收场那一趟照常派出下一项', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    await bench.settleMemberThroughClaim();

    expect(statusOf(bench, 't1')).toBe('in_progress');

    bench.detach();
  });
});

/**
 * **那个指纹只在"这一趟确实什么都没得派"时才坐实。** 两条讲究，各一条用例。
 *
 * 上一版这一整节只有读盘计数那两条，而它们对
 * `quiet = dispatched?.length === 0 ? print : undefined` 改成无条件 `quiet = print`
 * **完全免疫**（实证：改了全绿）。也就是说这两条讲究此前一个守护者都没有。
 * 判据因此换成**树到底动没动**——读盘次数分不开它们，这一档能。
 */
describe('指纹只在"没得可派"时才坐实', () => {
  /**
   * **讲究一：派出去了的那一步不许记指纹。**
   *
   * 手里那份指纹是**改之前**的树，记下它等于用旧照片认新树。真实后果：树一旦回到某个
   * 被坐实过的形状（一项被撤回待办、被 reopen），那一步会整趟跳过，该项**再无人派**。
   */
  it('派出去之后树被改回原样，下一步照样重新派——不是拿旧照片认新树', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')]);

    await bench.fireStep('r1');
    expect(statusOf(bench, 't1')).toBe('in_progress');
    // 走同一条写入出口把它撤回待办：树因此回到**第一步开头**那个形状。
    await bench.apply([{ kind: 'update', id: 't1', status: 'pending' }]);
    await bench.fireStep('r1');

    expect(statusOf(bench, 't1')).toBe('in_progress');

    bench.detach();
  });

  /**
   * **讲究二：这一趟出了错，同样不许记指纹**——否则一次读不动盘之后，这条路会
   * 自己把自己关掉。
   *
   * 故障点选在**写入**而不是读盘：唯一的那个错误夹具是在 `load` 里抛，它先炸在指纹
   * 那一步上、`pass` 根本没被调到，于是"load 成功但派发失败"这条路全仓没有夹具。
   * 这里把故障放到 `store.apply` 上，树因此**一个字节都没变**——指纹与上一步完全相同，
   * 一个无条件记指纹的实现会在下一步整趟跳过。
   */
  it('一趟里写入炸了，下一步照样重新扫——哪怕树一个字都没变', async () => {
    let failing = true;
    const bench = await makeBench(LEADER, [pendingItem('t1')], {
      applyFault: () => (failing ? 'throw' : undefined),
    });

    await bench.fireStep('r1');
    expect(statusOf(bench, 't1')).toBe('pending');
    failing = false;
    await bench.fireStep('r1');

    expect(statusOf(bench, 't1')).toBe('in_progress');

    bench.detach();
  });
});

/**
 * **写入被树拒回来，必须说出口，而且不许坐实指纹。**
 *
 * 这条路此前被整个咽掉（`result.ok` 为假时只是跳过那一项），而它是**可达**的：
 * 挑选用的索引是 `store.load()` 交出来的**可见项**，而写入那一刻真正裁决的那道闸拿的是
 * **未过滤的全集**（`store.ts` 的 `applyBatch`）。一次 `rescope` 把工作区级的项降回
 * 会话级之后，别的会话就再也看不见它，而闸门仍然看得见——于是"挑选说就绪、写入说不行"。
 * 那时用户端的现象是：待办不动、**一个字的提示都没有**。
 */
describe('写入被拒：说出口，且这一趟不算数', () => {
  it('拒绝被如实报给用户，且下一步照常重试', async () => {
    let refusing = true;
    const bench = await makeBench(LEADER, [pendingItem('t1')], {
      applyFault: () => (refusing ? 'reject' : undefined),
    });

    await bench.fireStep('r1');
    const said = [...bench.notices()];
    refusing = false;
    await bench.fireStep('r1');

    // 说了一句，且那句话里带着可执行的下一步（三段式那一段）。
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(AUTO_DISPATCH_ACTION);
    // 而且指纹没被坐实——树一个字没变，下一步仍然重新扫，这一次派得出去。
    expect(statusOf(bench, 't1')).toBe('in_progress');

    bench.detach();
  });

  /** **同一条拒绝不刷屏**：步首挂点每一步都跑，不去重就是同一句话铺满对话。 */
  it('同一条拒绝连撞三步，只说一句', async () => {
    const bench = await makeBench(LEADER, [pendingItem('t1')], { applyFault: () => 'reject' });

    await bench.fireStep('r1');
    await bench.fireStep('r1');
    await bench.fireStep('r1');

    expect(bench.notices()).toHaveLength(1);

    bench.detach();
  });
});

/**
 * **同一个故障不说两遍，不同的故障都要说出口。**
 *
 * 去重按"报过没有"写起来省一行，代价是第二种故障从此永远说不出口：专家名拼错报了
 * 一句（用户去改配置）→ 改好继续 → 稍后盘写不动，每一步都失败而**一个字都不报**，
 * 现象是"团队安静地停了"。而步首挂点每一步都跑，不去重就是同一句话刷屏。
 *
 * 判据落在**说了哪几句**上，不落在条数：只数条数的话，"报两遍同一句"与"报了两种"
 * 都是 2。
 */
describe('对用户说的那几句：同一句不重复，不同的都说', () => {
  it('同一个故障连撞三步，只说一句；换一个故障，再说一句', async () => {
    let reason = '这块盘读不动了';
    const bench = await makeBench(LEADER, [pendingItem('t1')], {
      broken: () => {
        throw new Error(reason);
      },
    });

    await bench.fireStep('r1');
    await bench.fireStep('r1');
    await bench.fireStep('r1');
    const sameFault = [...bench.notices()];
    reason = '工作区目录不见了';
    await bench.fireStep('r1');

    expect(sameFault).toHaveLength(1);
    expect(new Set(bench.notices()).size).toBe(2);
    expect(bench.notices()[1]).toContain('工作区目录不见了');

    bench.detach();
  });
});
