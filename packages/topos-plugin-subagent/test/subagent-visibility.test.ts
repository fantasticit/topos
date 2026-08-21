/**
 * 子代理工具要**真的出现在模型请求里**。
 *
 * 这条断得极其安静：`createAgent` 把子代理工具并进 `agent.tools`（宿主自查看得见、
 * 转出面上也有），而主循环拿的是 `suite.tools`——**没有合并过的那一份**。
 * 于是一个装了子代理的部署，模型请求的工具表里一条子代理工具都没有，
 * 它只会如实回答"我没有派生子代理的能力"，而宿主那边一切正常。
 *
 * 判据因此必须落在**传输层收到的请求**上，不能落在 `agent.tools` 上——
 * 后者正是那个说了不算的地方。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SUBAGENT_TOOL_NAMES } from '@/tools';

import { wiring } from './support/wiring';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'lifecycle-1',
  newId: () => 'sub-1',
};

function requestedTools(fixture: AgentFixture): readonly string[] {
  return (fixture.transport.requests[0]?.tools ?? []).map((tool) => tool.name);
}

describe('子代理工具的可见性', () => {
  it('装了子代理，模型请求的工具表里就有它们', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture
      .agent(wiring({ subagent: SUBAGENT }))
      .start({ input: [{ type: 'user.message', text: '干活' }] });

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(requestedTools(fixture)).toContain(name);
    }
  });

  it('`agent.tools` 与模型真正收到的那一份是同一个集合', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent(wiring({ subagent: SUBAGENT }));

    await agent.start({ input: [{ type: 'user.message', text: '干活' }] });

    // 两份不一致时，宿主自查（读 `agent.tools`）会得出与模型完全相反的结论。
    expect([...requestedTools(fixture)].sort()).toEqual(
      [...agent.tools.map((tool) => tool.name)].sort(),
    );
  });

  it('不装子代理时两边都没有——对照组，防止上一条靠"总是相等"蒙混过关', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent(wiring()).start({ input: [{ type: 'user.message', text: '干活' }] });

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(requestedTools(fixture)).not.toContain(name);
    }
  });
});
