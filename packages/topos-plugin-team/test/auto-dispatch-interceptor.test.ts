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
 * 外加两条：**这条拦截器的 id 就是那个导出的常量**（那句"导出给用例钉住"此前没有任何
 * 东西守着，本仓点名过这个形状），以及**树没动过就整趟跳过**。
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
    assignee: memberAssignee('撰稿'),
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
  detach(): void;
}

/**
 * 一条真运行 + 真事件总线，外加**四样替身**（逐样列在文件头，别在这里再写一遍）。
 *
 * 存储做成替身不是图省事：这几条用例要数**读了几次盘**，而那正是"整趟跳过"唯一的现象。
 */
async function makeBench(
  actor: TeamActor,
  seed: readonly WorkItem[] = [],
  broken?: () => never,
  /**
   * 怎么把拦截器挂上去。
   *
   * `direct` = 逐条 `attach`，只涉及本包交出来的那几条，读盘次数因此可数；
   * `root` = 走组合根真正用的 `attachRunInterceptors`（含重名闸与按 order 排序，
   * 并且会把**全局注册的那些**一起挂上）——座次那一节要的正是它。
   */
  seat: 'direct' | 'root' = 'direct',
): Promise<Bench> {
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
      const result = applyWorkOperations(items, operations);
      if (result.ok) {
        items = result.items;
      }
      return result;
    },
  };
  const pool: MemberRegistryPool = {
    of: () => createMemberRegistry(),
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
    ...(broken === undefined
      ? {}
      : {
          events: (event: { message?: string }): void => {
            notices.push(event.message ?? '');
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
    const probed = await makeBench(LEADER, [], undefined, 'root');
    const order = probed.interceptors[0]?.order ?? 0;
    probed.detach();
    const offs = [
      registerRunInterceptor(probe('probe-before', order - 1)),
      registerRunInterceptor(probe('probe-after', order + 1)),
    ];
    const seated = await makeBench(LEADER, [pendingItem('t1')], undefined, 'root');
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
    const bench = await makeBench(LEADER, [pendingItem('t1')], () => {
      throw new Error(reason);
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
