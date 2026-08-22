/**
 * **接线：名单不在系统提示词里，而模型手上有一条把它拿到的路。**
 *
 * ## 这一刀改了什么
 *
 * `66-subagent.md` 从前把 `expertCatalogOf` 的整份输出插进 `{{expertCatalog}}`——名字连
 * 描述逐条列出，随仓那批 35 位实测 **7,762 字符**，占整份系统提示词的四成以上，而且
 * **每一轮请求都发**，绝大多数轮次一个专家都不派。判据换成：**提示词里只留「不知道
 * 就会做错事」的策略，「有什么可用」一律改成按需检索。**
 *
 * ## 撤掉之后唯一真正的代价，以及这一条为什么必须走到模型那一层
 *
 * 代价是**模型可能压根不去查**。只证明「`expertCatalogOf` 能返回名单」不够——那是函数
 * 对不对，不是模型够不够得着。这一条因此走完整条链：模型发出的那张工具表里有
 * `subagent_experts` 且**不要一个入参**；它真的调了一次；**下一次请求的历史里**逐字
 * 带着那份名单。
 *
 * ## 为什么不靠 `subagent_start` 拼错名字那条报错
 *
 * 那条路曾经是一次**假成功**（返回"已起子代理 #…"、可选项要等一整轮、树上还落一条
 * failed 的工作项）；缺陷已经修掉，见 `subagent-unknown-expert.test.ts`。但它的前提
 * 始终是"先猜一个名字"，而这里要答的是"不知道任何名字时怎么办"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ExpertSource } from '@core/expert/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const SCOUT = JSON.stringify({
  name: 'scout',
  description: '大范围检索，读完给一份结论。',
  tools: ['Read'],
  mode: 'read-only',
});

const EXPERTS: ExpertSource = {
  list: async () => ['scout'],
  load: async (name: string) => (name === 'scout' ? SCOUT : null),
};

function subagentConfig() {
  return { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' } as never;
}

/** 取模型这一次收到的**全部**消息（含上一轮的工具返回）。 */
function historyOf(one: AgentFixture, index: number): string {
  return JSON.stringify(one.transport.requests[index]?.messages ?? []);
}

describe('模型手上有一条把专家名单拿到的路', () => {
  /**
   * **模型不必先知道任何一个专家名。** 判据落在它发出去的那张工具表上：
   * `subagent_experts` 在表里，且一个必填入参都没有——空着手调一次就是合法调用。
   */
  it('工具表里有 subagent_experts，且一个入参都不要', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture
      .agent(wiring({ subagent: subagentConfig() }))
      .start({ input: [{ type: 'user.message', text: '干点活' }] });

    const declared = (fixture.transport.requests[0]?.tools ?? []).find(
      (tool) => tool.name === 'subagent_experts',
    );

    expect(declared).toBeDefined();
    expect((declared?.schema as { required?: string[] })?.required ?? []).toEqual([]);
  });

  /**
   * **这一条是整刀的验收**：名单没有消失，只是从"每轮都发"变成"要了才发"。
   *
   * 断言落在**下一次请求的历史**上，而不是工具的返回值上——后者只证明函数对，
   * 前者证明那份名单真的到了模型手里。
   */
  it('模型调一次 subagent_experts，下一次请求的历史里就带着名字与适用时机', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'c1', name: 'subagent_experts', input: {} }]), textStep('好')],
    });

    await fixture
      .agent(wiring({ subagent: subagentConfig() }))
      .start({ input: [{ type: 'user.message', text: '找个人去查' }] });

    // 第一轮：模型手上只有工具表，没有任何一个专家名。
    expect(historyOf(fixture, 0)).not.toContain('大范围检索');
    // 第二轮：它自己问出来了，名字与适用时机都在。
    expect(historyOf(fixture, 1)).toContain('scout');
    expect(historyOf(fixture, 1)).toContain('大范围检索');
  });
});
