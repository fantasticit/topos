/**
 * **派生运行的注册点**（`topos-pluggable-core` TaskList #12）。
 *
 * ## 它解开的那个"环"
 *
 * `RunInterceptorContext.subagents` 从落地那天起就写着自己是过渡字段：「子代理外置
 * 之后它会自己注册一条拦截器，这个字段随之消失」。而子代理注册不了那条拦截器——
 * 它的收件箱钩子要一个只有 `createAgent` 里才造得出来的 suite，那个 suite 的**工具**
 * 又必须并回 `createAgent` 的工具表，而工具表要在 `expertScoped` 之前定型。
 *
 * **这不是循环依赖，是求值时机。** 数据上它是一条直线：
 *
 *     createToolSuite ─→ subagentSuite ─┬─→ tools（并回工具表，在 expertScoped 之前）
 *                                       ├─→ 收件箱钩子（拦截器）
 *                                       └─→ registry.waitFor（收场时等）
 *
 * 一条边都没有指回去。真正的问题是：**一个扩展要在这条直线的中间那个点上被求值一次，
 * 同时交出上游要的东西（工具）与下游要的东西（钩子）**，而今天的两个扩展面各自钉死在
 * 那个点的两侧——`toolExtensions` 在 `createToolSuite` **内部**求值（还没有 suite，
 * 返回类型也只是 `readonly Tool[]`），`attachRunInterceptors` 在 `start()` 里求值
 * （工具表早就定型了）。
 *
 * 于是解法是**两阶段装配**：第一阶段（`createAgent` 里、`expertScoped` 之前）把扩展
 * 求值一次，拿回一份"安装结果"；第二阶段各条钩子在自己该响的时候响。
 * **`toolExtensions` 的返回类型不是不够宽，它是站错了位置**——把它改成也能返回钩子
 * 一样解不开，因为那时候 suite 还不存在。
 *
 * ## 为什么判据全部落在"模型请求里的那张表"上
 *
 * `composition/agent.ts` 记着那次事故：子代理工具只并进了转出的 `agent.tools`，
 * 而循环收的是原始 suite——宿主自查看得见，模型请求里一条都没有。断言落在
 * `agent.tools` 上的话，那个形态照样绿。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentExtension } from '@/composition/agent-extensions';
import { registerRunInterceptor } from '@/composition/interceptors';
import { AGENT_PRE_STEP } from '@/loop/events';
import type { ClaimSource } from '@/loop/index';
import { createDisposer, type Disposer } from '@/registry/disposer';
import type { ModelVisibleEvent } from '@/session/types';
import type { Tool } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import { textStep } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const PROBE_TOOL: Tool = {
  name: 'ext_probe',
  description: '扩展贡献的工具',
  inputSchema: { type: 'object', properties: {} },
  async execute() {
    return { ok: true, output: '' };
  },
};

/** 请求里那张工具表的名字。**这是唯一有区分力的那一层**（见文件头）。 */
function requestedTools(one: AgentFixture, index = 0): readonly string[] {
  return (one.transport.requests[index]?.tools ?? []).map((tool) => tool.name);
}

/** 一条把自己每一次被调用都记下来的扩展。**只记不判**，判定留给各条用例。 */
function probe(
  log: string[],
  extra: { readonly claim?: boolean; readonly interceptor?: boolean } = {},
): AgentExtension {
  return () => ({
    tools: [PROBE_TOOL],
    ...(extra.interceptor !== true
      ? {}
      : {
          interceptors: [
            {
              id: 'topos-test.probe-hook',
              order: 1,
              attach: (context): Disposer => {
                const off = context.run.session.workspace.process.registry.events.use(
                  AGENT_PRE_STEP,
                  async (_payload, next) => {
                    log.push('hook');
                    return next();
                  },
                );
                return createDisposer(() => {
                  log.push('detach');
                  off();
                });
              },
            },
          ],
        }),
    prepare: async (): Promise<void> => {
      log.push('prepare');
    },
    ...(extra.claim !== true
      ? {}
      : {
          claim: (base: ClaimSource): ClaimSource => {
            let woke = false;
            return async (): Promise<readonly ModelVisibleEvent[]> => {
              const claimed = await base();
              if (claimed.length > 0) {
                log.push('claim:base');
                return claimed;
              }
              if (woke) {
                return [];
              }
              woke = true;
              log.push('claim:wake');
              return [{ type: 'user.message', text: '还有人在替你干活，他回来了' }];
            };
          },
        }),
    settle: async (): Promise<void> => {
      log.push('settle');
    },
  });
}

describe('派生运行的注册点', () => {
  it('扩展还在收尾时不得提前记下运行终态与耗时', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    let clock = 1_000;
    let release = (): void => undefined;
    let entered = (): void => undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const settling = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const extension: AgentExtension = () => ({
      async settle(): Promise<void> {
        entered();
        await waiting;
      },
    });

    const running = fixture
      .agent({ agentExtensions: [extension], now: () => clock })
      .start({ input: [{ type: 'user.message', text: '开工' }] });
    await settling;

    expect(fixture.events.some((event) => event.type === 'run.finished')).toBe(false);
    expect((await fixture.records()).some((event) => event.type === 'run.settled')).toBe(false);

    clock = 7_000;
    release();
    const result = await running;
    const finished = fixture.events.find((event) => event.type === 'run.finished');
    const settled = (await fixture.records()).find((event) => event.type === 'run.settled');

    expect(result.usage.wallMs).toBe(6_000);
    expect(finished?.usage.wallMs).toBe(6_000);
    expect(settled?.usage.wallMs).toBe(6_000);
    expect(settled?.at).toBe(7_000);
  });

  it('贡献的工具进的是**模型请求**里那张表，不只是 agent.tools', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];

    await fixture.agent({ agentExtensions: [probe(log)] }).start({
      input: [{ type: 'user.message', text: '开工' }],
    });

    expect(requestedTools(fixture)).toContain('ext_probe');
  });

  /**
   * **它并在 `expertScoped` 之前**，因此专家白名单裁得到它。
   *
   * 反过来（并在出口之后）正是 `agent.ts` 里记着的那个缺口的形状：白名单只裁了
   * 前面几个槽，后追加的那些整批绕过去。这条用例把注册点钉在闸门的**上游**。
   */
  it('贡献的工具受专家白名单裁剪——它并在出口那一遍之前', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];

    await fixture
      .agent({ agentExtensions: [probe(log)], expert: { toolNames: ['Read'] } })
      .start({ input: [{ type: 'user.message', text: '开工' }] });

    expect(requestedTools(fixture)).toEqual(['Read']);
  });

  it('`prepare` 在第一次模型请求之前跑完——它是"起跑前"的那个位置', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const agent = fixture.agent({ agentExtensions: [probe(log, { interceptor: true })] });

    await agent.start({ input: [{ type: 'user.message', text: '开工' }] });

    // `hook` 是请求前拦截点，因此它就是"第一次模型请求"的位置标尺。
    expect(log.indexOf('prepare')).toBeLessThan(log.indexOf('hook'));
  });

  /**
   * **收场先等人，再摘钩子**——`agent.ts` 的 `finally` 里那句注释写着不这么排的后果：
   * 「摘了之后就再没有人排空收件箱了」。注册点必须把这个顺序一起继承过来，
   * 否则一条搬出去的能力块会在自己毫不知情的情况下丢掉最后一次投递。
   */
  it('`settle` 排在摘钩子之前', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];

    await fixture
      .agent({ agentExtensions: [probe(log, { interceptor: true })] })
      .start({ input: [{ type: 'user.message', text: '开工' }] });

    expect(log.indexOf('settle')).toBeLessThan(log.indexOf('detach'));
  });

  /**
   * **认领源是装饰器，且先问原来那一份**：起始输入、宿主排的队仍然是它说了算。
   *
   * 判据落在"模型真的又被请求了一次"上（`transport.requests.length`），而不是
   * "装饰器被调过"——后者在装饰器把 base 整个丢掉时照样绿，而那正是要防的形态。
   */
  it('`claim` 装饰器包住宿主那一份：先交起始输入，交不出东西时才轮到它', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('第一轮'), textStep('第二轮')] });
    const log: string[] = [];

    await fixture
      .agent({ agentExtensions: [probe(log, { claim: true })] })
      .start({ input: [{ type: 'user.message', text: '开工' }] });

    expect(log.filter((one) => one.startsWith('claim:'))).toEqual(['claim:base', 'claim:wake']);
    expect(fixture.transport.requests).toHaveLength(2);
  });

  /**
   * 贡献的拦截器与**全局注册的那些**排进同一份 order，而不是自成一队。
   *
   * 不合并的话，"链上谁在外层"这件事就退回 D6 之前的形态——一半由数字定、
   * 一半由"是谁贡献的"定，而后者没有任何地方写着。
   */
  it('贡献的拦截器与全局注册的那些按同一份 order 排开', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    // 全局那条 order 更大 → 必须排在贡献那条（order 1）**之后**。
    const off = registerRunInterceptor({
      id: 'topos-test.global-hook',
      order: 900,
      attach: (context) =>
        context.run.session.workspace.process.registry.events.use(
          AGENT_PRE_STEP,
          async (_payload, next) => {
            log.push('global');
            return next();
          },
        ),
    });

    try {
      await fixture
        .agent({ agentExtensions: [probe(log, { interceptor: true })] })
        .start({ input: [{ type: 'user.message', text: '开工' }] });
    } finally {
      off();
    }

    expect(log.filter((one) => one === 'hook' || one === 'global')).toEqual(['hook', 'global']);
  });

  /**
   * 同名照样拒——**运行级那一路不许绕开这条纪律**。
   *
   * 「两份同名拦截器谁在跑是答不出来的问题」这句话此前只由全局注册表守着；
   * 多开一条进场通道而不把它带过去，等于把那道闸变成一句自愿遵守的建议。
   */
  it('贡献的拦截器与已注册的同名时当场拒绝', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    /*
     * **先往全局表里登记一条**：core 自己已经一条拦截器都不带了（七条实现全部
     * 外置），因此这条用例必须自己造出"已注册"这一侧，否则它测的是空表里撞不撞名，
     * 而空表永远撞不上——那会让这道闸变成一句自愿遵守的建议。
     */
    const id = 'topos-test.contributed-dup';
    const off = registerRunInterceptor({
      id,
      order: 1,
      attach: () => createDisposer(() => undefined),
    });
    const contribute: AgentExtension = () => ({
      interceptors: [{ id, order: 2, attach: () => createDisposer(() => undefined) }],
    });

    try {
      await expect(
        fixture
          .agent({ agentExtensions: [contribute] })
          .start({ input: [{ type: 'user.message', text: '开工' }] }),
      ).rejects.toThrow(new RegExp(id));
    } finally {
      off();
    }
  });
});
