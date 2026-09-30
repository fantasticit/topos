/**
 * **接线：清单不在系统提示词里，而模型手上有一条把它拿到的路。**
 *
 * ## 这一刀补的是什么
 *
 * 在 `workflow_list` 之前，发现流程的**唯一**路是「随便给一个名字调 `workflow_load`，
 * 看它把可用清单列在错误里」。那是一条**事后**的路：要先猜对一个名字的形状、以一次
 * 失败为代价，而且它答不了"不知道任何名字时怎么办"。同期 `56-skills` / `66-subagent`
 * 两节已经把目录从提示词里撤走、改成按需检索（不给 `name` 的 `Skill`、零入参的
 * `subagent_experts`），流程这一档没跟上。
 *
 * ## 为什么这一条必须走到模型那一层
 *
 * 「`createWorkflowTools` 返回了一个会列清单的函数」只证明那个函数对，不证明**模型
 * 够不够得着**。这一条因此走完整条链：
 *
 *  1. 模型发出的那张工具表里**有** `workflow_list`，且**一个必填入参都没有**
 *     ——空着手调一次就是合法调用，它不必先知道任何一个流程名；
 *  2. 它真的调了一次，**下一次请求的历史里**逐字带着名字与适用时机。
 *
 * 第 2 条是验收：清单确实到了模型手里，而不是停在某个函数的返回值上。
 *
 * ## 装的是产线那一份贡献
 *
 * 工具经 `workflowToolExtension` 装（两个组合根都是这么装的），不是用例自己
 * `createWorkflowTools` 一份塞进去——后者绕过了"没有工作项存储就整块不装"那道降级，
 * 而那正是接线最容易断的地方。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { WORK_CONFIG_KEY, workToolExtension } from '@topos/plugin-work';

import { WORKFLOW_LIST_TOOL_NAME } from '@/tools';
import { WORKFLOW_CONFIG_KEY, workflowToolExtension } from '@/plugin';
import type { WorkflowSource } from '@/types';

import { makeAgentFixture, type AgentFixture } from './fixture/agent-fixture';
import { textStep, toolStep } from './fixture/steps';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const AUDIT = `---
description: 上线前把改动走查一遍
whenToUse: 要把一个改动放到生产上时
---

# 看一遍变更
`;

/** 只登记一份流程。名字与描述里的词都刻意不与提示词正文重合，断言才分得清来源。 */
const SOURCE: WorkflowSource = {
  list: async () => [
    { name: 'audit', description: '上线前把改动走查一遍', whenToUse: '要把一个改动放到生产上时' },
  ],
  load: async (name) => (name === 'audit' ? AUDIT : null),
};

/** 取模型这一次收到的**全部**消息（含上一轮的工具返回）。 */
function historyOf(one: AgentFixture, index: number): string {
  return JSON.stringify(one.transport.requests[index]?.messages ?? []);
}

/** 照组合根该做的两件事装一遍：工作项那一份存储 + 本包的工具贡献。 */
async function runWithWorkflows(attempts: Parameters<typeof makeAgentFixture>[0]['attempts']) {
  const one = await makeAgentFixture({ attempts });
  const agent = one.agent({
    extensions: { [WORK_CONFIG_KEY]: {}, [WORKFLOW_CONFIG_KEY]: { source: SOURCE } },
    toolExtensions: [workToolExtension(), workflowToolExtension()],
  });
  await agent.start({ input: [{ type: 'user.message', text: '帮我把这个改动发出去' }] });
  return one;
}

describe('模型手上有一条把流程清单拿到的路', () => {
  /**
   * **模型不必先知道任何一个流程名。** 判据落在它发出去的那张工具表上：
   * `workflow_list` 在表里，且一个必填入参都没有——空着手调一次就是合法调用。
   */
  it('工具表里有 workflow_list，且一个入参都不要', async () => {
    fixture = await runWithWorkflows([textStep('好')]);

    const declared = (fixture.transport.requests[0]?.tools ?? []).find(
      (tool) => tool.name === WORKFLOW_LIST_TOOL_NAME,
    );

    expect(declared).toBeDefined();
    expect((declared?.schema as { required?: string[] })?.required ?? []).toEqual([]);
  });

  /**
   * **这一整刀的验收**：清单从"要先猜一个名字才问得出来"变成"空着手就问得出来"。
   *
   * 断言落在**下一次请求的历史**上，而不是工具的返回值上——后者只证明函数对，
   * 前者证明那份清单真的到了模型手里。
   */
  it('模型调一次 workflow_list，下一次请求的历史里就带着名字与适用时机', async () => {
    fixture = await runWithWorkflows([
      toolStep([{ callId: 'c1', name: WORKFLOW_LIST_TOOL_NAME, input: {} }]),
      textStep('照这份流程来'),
    ]);

    // 第一轮：模型手上只有工具表，没有任何一个流程名。
    expect(historyOf(fixture, 0)).not.toContain('上线前把改动走查一遍');
    // 第二轮：它自己问出来了，名字与适用时机都在。
    expect(historyOf(fixture, 1)).toContain('audit');
    expect(historyOf(fixture, 1)).toContain('上线前把改动走查一遍');
    expect(historyOf(fixture, 1)).toContain('要把一个改动放到生产上时');
  });
});
