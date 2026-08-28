/**
 * **成员那条路同样不许把 `toolExtensions` 再跑一遍。**
 *
 * ## 为什么它必须自己有一份用例
 *
 * `member.ts` 与 `child.ts` 是**两段各写各的代码**，只是形状相同。子代理那份用例
 * （`@topos/plugin-subagent` 的同名文件）一个字都管不到这里——实测过：只修
 * `child.ts` 时，宿主里走成员那条路的七条集成用例仍然全红。
 *
 * ## 现象比子代理那条更难查
 *
 * 子代理失败时会回报一句「专家执行时出错：DUPLICATE_TOOL_NAME……」，成员那条
 * **根本不回来**——那次装配抛在起步阶段，结论永远不上黑板，工作项停在进行中，
 * 一直等到墙钟上限才被掐掉。屏幕上看到的是"它卡住了"，而不是"它失败了"。
 *
 * ## 判据落在装配出来的那张表上
 *
 * `memberAgentConfig` 自己交出的那份是对的（裁过白名单、只有一个 `Skill`）。
 * 会炸的是下一步：把那份配置装成一个真 agent 的时候。
 */
import { describe, expect, it } from 'vitest';

import { memberAgentConfig } from '@/member';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';
import type { Tool } from '@core/tools/types';
import { afterEach } from 'vitest';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 由**扩展**贡献的那个工具。名字取真实那个，因为它就是撞车的那一个。 */
const CONTRIBUTED = 'Skill';

const contributed: Tool = {
  name: CONTRIBUTED,
  description: '替身：由 toolExtensions 贡献',
  inputSchema: { type: 'object', properties: {} },
  execute: () => Promise.resolve({ ok: true, output: '' }),
};

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '审阅', expert: 'reviewer' }],
  charter: '把这次交付做完',
};

const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

/** 白名单里点了那个由扩展贡献的工具——内置专家把 `Skill` 写在可选工具里。 */
const EXPERT: ResolvedExpert = {
  name: 'reviewer',
  description: '只读审阅',
  mode: 'read-only',
  tier: 'balanced',
  toolNames: ['Read', CONTRIBUTED],
};

/**
 * 一份**经 `toolExtensions` 装着那个工具**的团长配置。
 *
 * 走扩展而不是 `extraTools`，是因为**只有扩展会被重跑**——`extraTools` 摆进
 * `baseTools` 之后就不再参与贡献，用它写这条用例会恒绿。产线里 `Skill` 正是经
 * 扩展进来的（`@topos/plugin-skill` 的 `skillToolExtension`）。
 */
function baseOf(home: string): AgentConfig {
  const wired = wiring({
    team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
    subagent: SUBAGENT as never,
  });
  return {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    runtimeWritableRoots: [`${home}/desktop/themes`],
    ...wired,
    // **排在 `wiring()` 之后**：那个夹具自己也给 `toolExtensions`，写前面会被整键覆盖。
    toolExtensions: [...wired.toolExtensions, () => [contributed]],
  } as never as AgentConfig;
}

describe('成员装配里的扩展贡献', () => {
  it('团长自己装一次，正常', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);

    const names = fixture.agent(base as never).tools.map((one) => one.name);

    // 先证明夹具真的把它装进来了：装不进来的话下面那条断言什么都不守。
    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  it('成员装得起来，且那个工具只有一个', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);
    const leader = fixture.agent(base as never);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {
      inheritedTools: leader.tools,
    } as never);
    const names = fixture.agent(config as never).tools.map((one) => one.name);

    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  /**
   * **能力没有因此少掉。** 把 `tools` 清空也能让上一条绿，而那会让成员拿不到技能——
   * 现象从"卡住"变成"跑完了但不会用技能"，更难查。
   */
  it('那个工具确实还在成员手里，不是被一起裁没了', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);
    const leader = fixture.agent(base as never);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {
      inheritedTools: leader.tools,
    } as never);
    const names = fixture.agent(config as never).tools.map((one) => one.name);

    expect(names).toContain(CONTRIBUTED);
  });
});
