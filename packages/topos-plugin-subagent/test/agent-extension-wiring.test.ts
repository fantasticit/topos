/**
 * 子代理面**经派生运行的注册点装上**（`topos-pluggable-core` TaskList #12）。
 *
 * 这三条此前住在 core 的 `test/composition/agent-extensions.test.ts` 的
 * 「core 自己的三块改用了这个注册点」那一段——三块外置之后 core 一条都不带了，
 * 判据跟着实现搬过来，一个字没改。
 *
 * 注册点本身（求值时机、五样交出什么、order 怎么排）仍由 core 那个文件守，
 * 它测的是**机制**；这里测的是**本包真的用对了那个机制**。
 *
 * ## 为什么判据全部落在"模型请求里的那张表"上
 *
 * `composition/agent.ts` 记着那次事故：子代理工具只并进了转出的 `agent.tools`，
 * 而循环收的是原始 suite——宿主自查看得见，模型请求里一条都没有。断言落在
 * `agent.tools` 上的话，那个形态照样绿。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@core/composition/agent';
import { installAgentExtensions } from '@core/composition/agent-extensions';
import { RUN_INTERCEPTOR_ORDERS } from '@core/composition/interceptors';
import { createToolSuite } from '@core/composition/tools';
import { WORK_DELTA_EVENT, type WorkDeltaEvent } from '@topos/plugin-work';

import { subagentAgentExtension } from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 一个白名单只有三样的只读专家。用来看"裁剪源交对了没有"。 */
const SCOUT_SOURCE = {
  load: async (name: string) =>
    name === 'scout'
      ? JSON.stringify({
          name: 'scout',
          description: '只读调研',
          tools: ['Read', 'Glob', 'Grep'],
          tier: 'fast',
          mode: 'read-only',
        })
      : null,
  list: async () => ['scout'],
};

/**
 * **专家来源必须真有 `scout`。**
 *
 * 它从前是一份空来源（`load` 恒为 `null`），而下面那条用例照样派得出 `scout`——
 * 靠的正是 `subagent_start` 那个已经修掉的"假成功"：名字解析在异步执行里，工具当场
 * 返回成功、工作项照建。现在解析排在建容器之前，空来源等于一条都派不出去，
 * 而这条用例要看的恰恰是**子代理那次写入经哪条发布路径出去**。
 */
const SUBAGENT = {
  experts: SCOUT_SOURCE,
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

/**
 * 等一个条件成立。**到点大声失败**，不能悄悄返回——那会把"事件根本没来"伪装成
 * "事件来了但内容不对"。`setTimeout` 在这里只当轮询的 tick，不是"睡一会儿再断言"。
 */
async function until(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 20_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** 请求里那张工具表的名字。**这是唯一有区分力的那一层**（见文件头）。 */
function requestedTools(one: AgentFixture, index = 0): readonly string[] {
  return (one.transport.requests[index]?.tools ?? []).map((tool) => tool.name);
}

describe('子代理面经派生运行的注册点装上', () => {
  /**
   * 子代理的收件箱钩子**随本次运行来去**，order 仍取自那张公示表。
   *
   * 这是那个"环"解开之后的直接可观测形态：钩子不再来自进程级注册表里一条
   * `context.subagents?.attach()` 的转发，而是由装配点把**同一个 suite 实例**
   * 闭进去的一条运行级拦截器。座次没变——变的是它从哪来。
   */
  it('子代理面经这个注册点装上，收件箱钩子的 order 取自公示表', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const config = {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      ...wiring({ subagent: SUBAGENT as never }),
    } as AgentConfig;
    const installed = installAgentExtensions(
      { run: fixture.run, config, suite: createToolSuite(fixture.run, config) },
      [subagentAgentExtension()],
    );

    expect(installed.tools.map((tool) => tool.name)).toContain('subagent_start');
    expect(installed.interceptors.map((one) => ({ id: one.id, order: one.order }))).toEqual([
      { id: 'subagent-inbox', order: RUN_INTERCEPTOR_ORDERS['inject-late'] },
    ]);
  });

  /**
   * **判据的第一行：同一性有语义。**
   *
   * 注册点存在的头号理由是「重新造一份就会错」。子代理面就是那个例子——它必须拿到
   * `createToolSuite` 那一份**包过发布层的** `WorkStore`。发布层握着一份可变的
   * `previous` 基线，两份互不知情；各造一份的话，子代理账本那次写入会走它自己那份
   * **全新**的发布器，于是发出来的是**第二帧基线**（把主工具面早就写过的项一并重报），
   * 而不是一帧只说新增的增量。
   *
   * 变异检验发现这条此前**全仓无人守**（把 `workStore: suite.workStore` 拆掉，
   * 3118 条用例全绿）。判据落在"有没有补发一帧基线"上——那是两份发布器唯一
   * 说得出口的差别。
   *
   * 外置之后这份存储改由 `workStoreFor(run, config)` 按运行记忆一份交出来，
   * **同一性的要求与判据都一字未变**：`createSubagentSuite` 不去问它，就会走
   * `publishedWorkStore` 现造一份，于是补发一帧基线。
   */
  it('子代理账本与主工具面共用同一份工作项存储：不会补发第二帧基线', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent(wiring({ subagent: SUBAGENT as never }));
    const call = async (name: string, input: unknown): Promise<void> => {
      const tool = agent.tools.find((one) => one.name === name);
      await tool?.execute(input, agent.toolContext);
    };

    // 先经主工具面落一条项：这一次发的是基线（消费者手里本来什么都没有）。
    await call('work_create', { id: 'w1', title: '先有一条项', scope: 'session' });
    // 再经子代理账本落一条：共用同一份存储时，它只该发得出增量。
    await call('subagent_start', { expert: 'scout', task: '去查一下' });

    const frames = fixture.events.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === WORK_DELTA_EVENT
        ? [event.payload as WorkDeltaEvent]
        : [],
    );

    /*
     * 基线帧就是带 `reset`（"先忘掉你手里的"）的那一种。共用同一份发布器时它一帧都
     * 不该有——主工具面第一次写时前态是空树（空树不发基线），此后 `baselineSent`
     * 就为真了。各造一份的话，子代理那份发布器是全新的：它第一次写时前态里已经有
     * `w1`，于是**补发一帧基线**，把主工具面早就报过的项当"你之前就有的"再说一遍。
     */
    expect(frames.filter((frame) => frame.reset === true)).toEqual([]);
    // 防空头支票：子代理那次写入确实经这条发布路径出去了。
    expect(JSON.stringify(frames)).toContain('sub-1');
  });

  /**
   * **子代理那次运行真的把工具装进了模型请求里。**
   *
   * 这条注释改写过一次，改的理由本身值得留着：它曾经写的是「裁剪源必须是这次装配
   * 真的装着的那批工具」，并说变异检验证明过"把 `inheritedTools: suite.tools` 换成
   * `[]` 全核心包全绿"。那个变异体**已经不存在**——派生运行不再从父运行接工具表，
   * 它自己装（`child.ts` 那段写了长的）。照抄旧注释的话，下一个人会去找一个不在的字段。
   *
   * 它现在守的是**接线**：子代理那次运行装出来的工具，真的进了它自己那次模型请求。
   * 判据落在**请求**上而不是配置上——父运行本轮一次模型都没调，所以第一条请求
   * 就是它的。装配那条链断在任何一处（专家没解析出来、白名单空转、工具没装上），
   * 这里都会红。
   */
  it('子代理那次运行的模型请求里，真的带着它该有的工具', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('结论：30 秒。')] });
    const agent = fixture.agent(
      wiring({ subagent: { ...SUBAGENT, experts: SCOUT_SOURCE } as never }),
    );
    const start = agent.tools.find((one) => one.name === 'subagent_start');

    await start?.execute({ expert: 'scout', task: '去查一下' }, agent.toolContext);
    await until('子代理发出第一次模型请求', () => (fixture?.transport.requests.length ?? 0) > 0);

    expect(requestedTools(fixture)).toContain('Read');
  });
});
