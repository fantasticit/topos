/**
 * **接线：清单要出现在模型真正收到的那份系统提示词里。**
 *
 * `catalogOf` 自己全绿不说明任何事——它得被装配点调到，且结果得进系统消息。
 * 判据因此落在**传输层收到的请求**上，那是模型真正看见的那一份；断言 `catalogOf`
 * 的返回值只能证明那个函数是对的。
 *
 * ## 这一条防的是什么
 *
 * 在此之前，`28-skills.md` 让模型"先看清单里的名字与适用时机"，而**根本没有清单**。
 * 模型唯一能看到技能名的时机是它已经拼错了一个名字之后那条报错。于是包里预制
 * 多少技能都是死的：它不知道有什么，也就永远不会去取。
 */
import { describe, expect, it, afterEach } from 'vitest';

import { textStep } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 取模型这一次真正收到的系统消息正文。 */
function systemTextOf(one: AgentFixture): string {
  const request = one.transport.requests[0];
  const system = request?.messages.find((message) => message.role === 'system');
  return JSON.stringify(system ?? {});
}

describe('系统提示词里的技能清单', () => {
  it('列出名字**和**适用时机——只有名字模型只能靠猜', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({});

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
    const text = systemTextOf(fixture);

    // 包自带的那批（`assets/skills/`）在一个全新工作区里就该看得见。
    expect(text).toContain('research');
    expect(text).toContain('reviewing');
    // 光有名字不够：模型据以判断"该不该取"的是这句描述。
    expect(text).toContain('模糊问题');
  });

  it('专家清单同样在——派子代理之前得先知道有谁可派', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({
      subagent: {
        experts: fixture.workspace.experts,
        newId: () => 'sa-1',
        lifecycleId: 'lc-1',
      },
    });

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
    const text = systemTextOf(fixture);

    expect(text).toContain('researcher');
    expect(text).toContain('只读');
  });

  it('技能正文不进提示词——那会让按名加载这套机制失去意义', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({});

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });

    // `research/SKILL.md` 正文里的句子。进了提示词，每个技能都会挤占上下文，
    // 而"匹配了再取"这一步就没有存在的理由了。
    expect(systemTextOf(fixture)).not.toContain('二手来源之间互相印证');
  });
});
