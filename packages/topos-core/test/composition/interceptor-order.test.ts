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
     * **core 自己一条都不装了。**
     *
     * 表有七行，七行的实现今天分属五个插件包：`spill` / `context-compaction` /
     * `context-pressure`（`@topos/plugin-context`）、`memory-injection`
     * （`-memory`）、`work-injection`（`-work`）、`output-collector`（`-artifact`）、
     * `subagent-inbox`（`-subagent`，且它是一条**运行级**拦截器，由派生运行扩展在
     * 安装时交出来）。表留在 core 是因为**上面那两条相对次序是跨包约束**，
     * 放进任一包都会立刻变成几份可以各自漂移的真相。
     *
     * 于是"表里每一行都注册上了"这句话在 core 单独跑时是**恒假**的，在装了插件的
     * 进程里才成立——那条跨包不变量由
     * `packages/topos-plugin-context/test/interceptor-seating.test.ts` 守着。
     *
     * **这里断言的是空表，而空表是有牙的**：它钉住"core 不许自带拦截器"。加一条
     * 回来（哪怕只是把某个插件的实现搬回来图省事）当场红——那正是本次改造的验收点，
     * `agent.ts` 与本文件从此都不认识任何一块能力。
     */
    expect(builtin).toEqual([]);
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
