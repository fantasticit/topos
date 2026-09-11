/**
 * 拦截器的**显式 order**（`topos-pluggable-core` D6）。
 *
 * 此前这份顺序是一个数组字面量：`outputCollector → spill → context → work → memory
 * → subagent`。数组字面量当作定序机制有两个毛病，一个已经咬人了：
 *
 *  1. **能力块外置之后，顺序会变成"谁先 import"**——那不是一个可以审查的东西；
 *  2. **今天就已经错了**：记忆注入排在上下文估算**之后**，于是本步注入进去的记忆
 *     不计入本步的预算，要等下一步才被算进去。压缩因此可能晚触发一整步，
 *     而"晚一步"恰恰发生在最接近上限的时候。
 *
 * 裁决是显式 `order` 数字段（与 `prompt/section.ts` 同一形态）。core 这一侧守的是
 * **定序机制本身**（order 说了算、id 不许撞、跑完摘干净）与那张公示表上的相对次序；
 * 上面第 2 条 bug 的**端到端复现**要记忆与上下文估算两块能力同时在场，已随它们
 * 搬去插件包，理由写在下面第二节原地。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import type { AgentConfig } from '@/composition/agent';
import {
  CORE_INTERCEPTOR_ORIGIN,
  PLUGIN_INTERCEPTOR_ORDER_RANGE,
  RUN_INTERCEPTOR_ORDERS,
  attachRunInterceptors,
  registerRunInterceptor,
  runInterceptors,
  type RunInterceptorContext,
} from '@/composition/interceptors';
import { AGENT_PRE_STEP } from '@/loop/events';
import { createDisposer, type Disposer } from '@/registry/disposer';

import { dropHome, makeHome } from './support';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

async function fixture(label: string) {
  const home = await makeHome(label);
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  return { runtime, session, run };
}

/** 直接把请求前拦截点跑一遍。不起模型、不跑主循环。 */
async function fireStep(
  runtime: ReturnType<typeof createProcessContext>,
  payload: { readonly runId: string; readonly sessionId: string },
): Promise<void> {
  await runtime.registry.events.run(
    AGENT_PRE_STEP,
    {
      runId: payload.runId,
      sessionId: payload.sessionId,
      turnIndex: 0,
      stepIndex: 0,
      claim: { inputs: [{ type: 'user.message', text: '公司的报销流程是什么' }] },
      owesTools: false,
    },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

// ── 一、order 说了算，注册顺序不说了算 ────────────────────────────────────

describe('拦截器按显式 order 展开', () => {
  it('后注册但 order 更小的先跑——定序权在数字上，不在 import 顺序上', async () => {
    const seen: string[] = [];
    const spy = (id: string, order: number): Disposer =>
      registerRunInterceptor({
        id,
        order,
        attach: (context) =>
          context.run.session.workspace.process.registry.events.use(
            AGENT_PRE_STEP,
            async (_payload, next) => {
              seen.push(id);
              return next();
            },
          ),
      });
    /*
     * **故意反着注册**：先注册的 order 大、后注册的 order 小。两者必须相反，
     * 否则"按 order 排"与"按注册顺序排"给出同一个答案，这条用例就杀不死变异
     * ——第一版正是这么写的，把 `sort` 整个删掉照样绿。
     */
    const offFirst = spy('topos-test.registered-first-order-999', 999);
    const offSecond = spy('topos-test.registered-second-order-1', 1);
    const { runtime, run } = await fixture('interceptor-order');
    const detach = attachRunInterceptors({ run, config: {} as AgentConfig, cache: undefined });

    await fireStep(runtime, { runId: 'r1', sessionId: 's1' });

    expect(seen).toEqual([
      'topos-test.registered-second-order-1',
      'topos-test.registered-first-order-999',
    ]);
    detach();
    offFirst();
    offSecond();
    run.dispose();
  });

  it('同一个 id 不许注册两次——两份同名拦截器谁在跑是答不出来的问题', () => {
    const entry = {
      id: 'topos-test.dup',
      order: 500,
      attach: () => createDisposer(() => undefined),
    };
    const off = registerRunInterceptor(entry);

    expect(() => registerRunInterceptor(entry)).toThrow(/topos-test\.dup/);
    off();
  });

  it('三条注入排在**估算**之前、**压缩**之后——上下文管理的两半位置恰好相反', () => {
    const builtin = runInterceptors().map((one) => one.id);
    /*
     * **`language-reminder` 不在这张表上，故意的。**
     *
     * 下面两条约束都只对"同一个事件上的注入"成立：估算挂 `agent/request`、压缩与注入
     * 挂 `agent/pre-step`，而语言提醒挂 `agent/pre-step`——它与估算之间的 order 数字
     * 不产生任何先后关系（同一步里 pre-step 永远先跑，事件早已落盘）。把它加进来的话，
     * 这条跳闸就会钉住一个**不存在的**不变量：哪天把提醒挪到 order 80（完全合法）会
     * 无理由地红。它真实存在的那条约束断在本用例末尾（必须排在三条注入之后）。
     */
    const injections = ['work-injection', 'memory-injection', 'subagent-inbox'] as const;

    for (const injection of injections) {
      // 估算报的是"这一步即将发出去的历史有多大"，因此必须看得到本步的注入。
      expect(RUN_INTERCEPTOR_ORDERS[injection]).toBeLessThan(
        RUN_INTERCEPTOR_ORDERS['context-pressure'],
      );
      // 压缩反过来：它遮蔽历史，而注入的幂等判据是"这一行现在还看得见吗"。
      // 排在注入之后的话，一条刚判定"还看得见所以不重发"的记忆会被它当场遮蔽掉，
      // 这一步发给模型的历史里就没有它了。
      expect(RUN_INTERCEPTOR_ORDERS['context-compaction']).toBeLessThan(
        RUN_INTERCEPTOR_ORDERS[injection],
      );
    }
    /*
     * **core 自己不装任何一块能力。**
     *
     * 表有九行，其中八行的实现分属五个插件包：`spill` / `context-compaction` /
     * `context-pressure`（`@topos/plugin-context`）、`memory-injection` / `memory-organizer`
     * （`-memory`）、`work-injection`（`-work`）、`output-collector`（`-artifact`）、
     * `subagent-inbox`（`-subagent`，且它是一条**运行级**拦截器，由派生运行扩展在
     * 安装时交出来）。表留在 core 是因为**上面那两条相对次序是跨包约束**，
     * 放进任一包都会立刻变成几份可以各自漂移的真相。
     *
     * ## 这条断言从"空表"收窄成了"白名单"（2026-09-10）
     *
     * 原来断的是 `[]`，理由写着"core 不许自带拦截器"。**那句话的本意是"core 不认识
     * 任何一块能力"**——被它挡住的八条实现，每一条都是一块能力（记忆、工作项、子代理、
     * 产物、上下文）。
     *
     * `language-reminder` 不是能力：它是**运行时对模型的基本约束**，与
     * `prompts/90-language.md` 同源，而那一节也在 core、也没人主张把它外置。把它塞进
     * 任意一个插件的后果是明确的——**没装那个插件的部署静默失去这条约束**，
     * 而语言是所有部署都要的。
     *
     * **牙齿一颗没掉**：名单是穷举的，任何人把某个插件的实现搬回 core 图省事，
     * 这一条当场红；往名单里加一行则必须在这里写明"它为什么不是一块能力"。
     */
    expect(builtin).toEqual(['language-reminder']);
    /*
     * **语言提醒排在三条注入之后**，这是它唯一真实存在的座次约束：提醒要贴着这一轮的
     * 用户消息，而先后由"谁最后写事件"决定。此前这条没有任何断言——独立评审实测
     * 55→15 与 55→65 都红 0 条，而 55→15 会让提醒投影到工作项与记忆注入之前，
     * 再也不贴着用户消息，也就是把整条改动的意义抽掉。
     */
    for (const injection of ['work-injection', 'memory-injection', 'subagent-inbox'] as const) {
      expect(RUN_INTERCEPTOR_ORDERS['language-reminder']).toBeGreaterThan(
        RUN_INTERCEPTOR_ORDERS[injection],
      );
    }
  });

  /**
   * **整张表都必须留在插件区间之下。**
   *
   * 此前没有任何断言：独立评审实测把 `language-reminder` 改成 150 红 0 条，而那会让
   * `kernel-plugin-contrib.ts` 拒插件时那句错误信息（「插件拦截器必须让出 order < 100
   * 给内置那几条」）当场变成假话——插件被拒的理由是"那一段留给内置"，而内置自己跑进了
   * 插件那一段。
   *
   * 这是九行共同的口子，不属于某一条，所以单独一条用例：挂在上面那条里的话，
   * 失败名会报成"三条注入排在估算之前"，把人带往一个毫不相干的不变量。
   */
  it('内置座次全部留在插件区间之下', () => {
    for (const order of Object.values(RUN_INTERCEPTOR_ORDERS)) {
      expect(order).toBeLessThan(PLUGIN_INTERCEPTOR_ORDER_RANGE.min);
    }
  });
});

// ── 二、那个 bug 的端到端复现搬走了 ───────────────────────────────────────
//
// 原本这里有一条「本步注入的记忆计入本步的上下文估算（D6 的第一个验证案例）」：
// 写一条记忆 → 跑一次请求前拦截点 → 断言 `context.pressure` 报出来的用量等于
// **注入之后**那份历史的估算，而不是注入之前那份。
//
// **它要两块能力同时在场**：记忆注入（`@topos/plugin-memory`）与上下文估算
// （`@topos/plugin-context`）。两块都已经外置，core 里连 `createMemoryStoreFor` 与
// `estimateContextTokens` 这两个符号都不存在了，`AgentConfig` 上的 `memory` /
// `context` 两个字段也一并摘掉。
//
// 硬要留在这里的话，它会退化成一张**空头支票**：core 单独跑时那两条拦截器一条都没
// 注册，于是这一步既不注入也不估算，`emitted` 里根本不会有 `context.pressure`——
// 断言拿 `-1` 去比，永远红；改成"有就比、没有就算了"则永远绿。两种写法都不再守着
// 任何东西。
//
// 座次这一半（压缩 < 三条注入 < 估算）仍由上面第一节那条 order 断言、以及跨包的
// `packages/topos-plugin-context/test/interceptor-seating.test.ts` 守着。

// ── 三、撤销：跑完就摘，一个都不许留在总线上 ──────────────────────────────

describe('撤销句柄', () => {
  it('摘掉之后总线上不留任何本次运行的拦截器', async () => {
    const { runtime, run } = await fixture('interceptor-dispose');
    const before = runtime.registry.events.listenerCount(AGENT_PRE_STEP);
    /*
     * 样本换成一条**当场造的运行级拦截器**。
     *
     * 此前用的是 `context: {...}`（临近提醒），后来换成 `work: {}`——两块能力现在
     * 分别住在 `@topos/plugin-context` 与 `@topos/plugin-work`，core 单独跑时请求前
     * 拦截点上一条都不会挂上（core 自己只剩挂在轮次终止上的收录器）。
     *
     * 本用例问的是"`attachRunInterceptors` 跑完摘干净没有"，样本来自哪块能力无关
     * 紧要——要紧的是 `during > before` 这个前提真的成立，否则"摘干净了"在一条都
     * 没挂上时也是真的。用运行级那条通道给样本，比依赖某个插件装没装更直接。
     */
    const config = { modelName: 'test-model' } as unknown as AgentConfig;
    const sample = {
      id: 'topos-test.dispose-probe',
      order: 1,
      attach: (context: RunInterceptorContext) =>
        context.run.session.workspace.process.registry.events.use(
          AGENT_PRE_STEP,
          async (_payload, next) => next(),
        ),
    };

    const detach = attachRunInterceptors({ run, config, cache: undefined }, [sample]);
    const during = runtime.registry.events.listenerCount(AGENT_PRE_STEP);
    detach();

    expect(during).toBeGreaterThan(before);
    expect(runtime.registry.events.listenerCount(AGENT_PRE_STEP)).toBe(before);
    run.dispose();
  });
});

// ── 四、插件贡献的拦截器：order 也要有区间 ─────────────────────────────────
//
// `registerRunInterceptor` 此前只查重名，不查 order。第三方插件即将能注册拦截器，
// 一个 `order: 26` 会插进上下文压缩（25）与工作项注入（30）之间、`order: 0` 会抢在
// output-collector（10）之前——没有任何一处会报错。拦截器比提示词节危险得多：
// 它改写每一条进模型的消息。做法与 `prompt/section.ts` 的 `PLUGIN_ORDER_RANGE` 同一
// 形态：用 origin 区分"内置"与"插件贡献"，只有插件贡献的那一份受这道闸约束。

describe('插件贡献的拦截器：order 区间闸', () => {
  it('内置八条不受这道闸约束——不传 origin（缺省即核心）时，order 落在 10–70 也照常注册', () => {
    const entry = {
      id: 'topos-test.builtin-like',
      order: RUN_INTERCEPTOR_ORDERS['context-compaction'],
      attach: () => createDisposer(() => undefined),
    };

    const off = registerRunInterceptor(entry);
    off();
  });

  it('内置八条不受这道闸约束——显式传 core 来源，order 落在 10–70 也照常注册', () => {
    const entry = {
      id: 'topos-test.builtin-explicit-core',
      order: RUN_INTERCEPTOR_ORDERS['output-collector'],
      attach: () => createDisposer(() => undefined),
    };

    const off = registerRunInterceptor(entry, CORE_INTERCEPTOR_ORIGIN);
    off();
  });

  it('插件贡献的拦截器落在允许区间内（>= 100）时通过', () => {
    const entry = {
      id: 'topos-test.plugin-in-range',
      order: PLUGIN_INTERCEPTOR_ORDER_RANGE.min,
      attach: () => createDisposer(() => undefined),
    };

    const off = registerRunInterceptor(entry, { kind: 'plugin', plugin: 'topos-test-plugin' });
    off();
  });

  it('插件贡献的拦截器越界（插进内置八条中间）被拒，错误信息含插件 id 与允许区间', () => {
    const entry = {
      id: 'topos-test.plugin-out-of-range-low',
      // 故意选 26：正好落在压缩（25）与工作项注入（30）之间，这正是设计里点名的事故现场。
      order: 26,
      attach: () => createDisposer(() => undefined),
    };

    expect(() =>
      registerRunInterceptor(entry, { kind: 'plugin', plugin: 'topos-test-plugin' }),
    ).toThrow(/topos-test-plugin/);
    expect(() =>
      registerRunInterceptor(entry, { kind: 'plugin', plugin: 'topos-test-plugin' }),
    ).toThrow(/topos-test\.plugin-out-of-range-low/);
    expect(() =>
      registerRunInterceptor(entry, { kind: 'plugin', plugin: 'topos-test-plugin' }),
    ).toThrow(/100/);
    // 越界的拦截器不许留在总线上——注册必须在校验失败时整体失败，不留半条腿。
    expect(runInterceptors().some((one) => one.id === entry.id)).toBe(false);
  });

  it('插件贡献的拦截器抢在 output-collector 之前（order: 0）同样被拒', () => {
    const entry = {
      id: 'topos-test.plugin-out-of-range-zero',
      order: 0,
      attach: () => createDisposer(() => undefined),
    };

    expect(() =>
      registerRunInterceptor(entry, { kind: 'plugin', plugin: 'topos-test-plugin' }),
    ).toThrow(/topos-test-plugin/);
  });

  /**
   * **这道闸的失效形态不是"拒错了"，是"根本没拒"。**
   *
   * `registerRunInterceptor(entry, origin = CORE_INTERCEPTOR_ORIGIN)` 的默认参数落回
   * 内置——那是照抄 `prompt/section.ts` 的既有形状（`register(section, origin = CORE_ORIGIN)`）。
   * 但提示词节那侧的补救不在这一层：`prompt/watch.ts` 的 `assertOriginDeclared` 在
   * **贡献路径**上强制 `PromptDirectory.origin` 必须显式声明，错误原文写着"不声明的话
   * order 区间约束**形同虚设**"。
   *
   * 拦截器这侧没有那个数据结构，origin 是一个带默认值的调用参数。于是接线处
   * （`addRunInterceptor`）一旦忘了传，插件拦截器会**静默注册成内置、闸完全不响**，
   * 而没有任何一处会报错。这条用例把那个失效形态本身钉住：同一条越界的拦截器，
   * 显式声明插件来源要被拒，而漏传 origin 会被放行——**后者一旦成立，接线就必须传**。
   */
  it('漏传 origin 会让越界的插件拦截器被静默放行——这正是接线处必须显式传来源的理由', () => {
    const outlaw = { id: 'plugin-outlaw', order: 26, attach: () => undefined };

    // 显式声明插件来源：闸响。
    expect(() => registerRunInterceptor(outlaw, { kind: 'plugin', plugin: '@acme/thing' })).toThrow(
      TypeError,
    );

    // 同一条，漏传 origin：默认落回内置，闸不响。
    const off = registerRunInterceptor(outlaw);
    expect(runInterceptors().map((one) => one.id)).toContain('plugin-outlaw');
    off();
  });

  it('重名仍然被拒——插件贡献但落在区间内的两条同 id 拦截器，第二次注册照样报错', () => {
    const first = {
      id: 'topos-test.plugin-dup',
      order: PLUGIN_INTERCEPTOR_ORDER_RANGE.min,
      attach: () => createDisposer(() => undefined),
    };
    const second = {
      id: 'topos-test.plugin-dup',
      order: PLUGIN_INTERCEPTOR_ORDER_RANGE.min + 1,
      attach: () => createDisposer(() => undefined),
    };
    const origin = { kind: 'plugin', plugin: 'topos-test-plugin' } as const;

    const off = registerRunInterceptor(first, origin);
    expect(() => registerRunInterceptor(second, origin)).toThrow(/topos-test\.plugin-dup/);
    off();
  });
});

/** 类型侧的守卫：上下文的形状写错一个字母立即编译失败。 */
const _contextCheck: (context: RunInterceptorContext) => void = () => undefined;
void _contextCheck;

/**
 * **那个自述为"过渡"的字段真的消失了**，而且不许悄悄回来。
 *
 * `RunInterceptorContext.subagents` 的原注释写着：「子代理外置之后它会自己注册一条
 * 拦截器，这个字段随之消失」。它消失了，靠的不是外置，而是 `agent-extensions.ts`
 * 那个注册点——子代理面在装配点被造出来一次，顺手交出一条闭着那个实例的运行级拦截器。
 *
 * 用 `@ts-expect-error` 而不是一条运行时断言：这件事的全部内容就是"这张表上不许再有
 * 只为某一块能力开的洞"，而那是类型层的事实。字段一旦回来，下面这行的
 * `@ts-expect-error` 自己会变成错误。
 */
const _noCapabilityHole = (): void => {
  const context = {
    run: undefined as never,
    config: undefined as never,
    // @ts-expect-error 过渡字段 `subagents` 已删除；能力块的钩子走派生运行的注册点。
    subagents: undefined,
  } satisfies RunInterceptorContext;
  void context;
};
void _noCapabilityHole;
