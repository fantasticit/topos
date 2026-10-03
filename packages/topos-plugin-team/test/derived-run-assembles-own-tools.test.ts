/**
 * **成员的工具表由这次运行自己装，白名单只在出口裁一次。**
 *
 * 与 `@topos/plugin-subagent` 那份同名用例是**两段各写各的代码**的两个见证：
 * `member.ts` 与 `child.ts` 形状相同但各写一份，只改一处时宿主里走成员路径的
 * 7 条集成用例仍然全红。
 *
 * ## 它守的是什么
 *
 * `memberAgentConfig` 曾经把**团长装配好的工具对象**按白名单裁一遍塞进 `config.tools`。
 * 那一刀带来三样东西，这一份用例盯的是第一样，另两样各有自己的用例：
 *
 *  1. **重复注册**（本文件）：`createToolSuite` 会在 `config.tools` 之上再拼 `ask` /
 *     `extraTools`、再跑一遍 `toolExtensions`，于是"由这三个槽进来且在白名单里"的
 *     工具装两次，`assertUniqueToolNames` 当场抛。成员那条路上黑板两件套
 *     （`teamToolExtension` 贡献、又是 `MEMBER_ALWAYS_TOOL_NAMES` 里的常在工具）
 *     **永远**满足这两条，因此成员派发是无条件失败的。
 *  2. 静默丢掉白名单够不着的 `blob_read`；
 *  3. 工具实例绑在团长那次运行上（黑板署名因此署成团队名，见 `member-blackboard-identity`）。
 *
 * ## 现象比子代理那条更难查
 *
 * 子代理失败时会回报一句「专家执行时出错：DUPLICATE_TOOL_NAME……」，成员那条
 * **根本不回来**——装配抛在起步阶段，结论永远不上黑板，工作项停在进行中，一直等到
 * 墙钟上限才被掐掉。屏幕上看到的是"它卡住了"，而不是"它失败了"。
 *
 * ## 判据落在装配出来的那张表上
 *
 * 断 `memberAgentConfig` 的返回值是不够的——它现在压根不再交工具表。真正会炸的是
 * 下一步：把那份配置装成一个真 agent 的时候。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { memberAgentConfig } from '@/member';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';
import type { Tool } from '@core/tools/types';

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
 * 走扩展而不是 `extraTools`：产线里 `Skill` 正是这么进来的
 * （`@topos/plugin-skill` 的 `skillToolExtension`）。`extraTools` 那一半由
 * `member.test.ts` 的 `runMember('审阅', [], [FAKE_SKILL])` 守着——它把 `Skill` 经
 * `extraTools` 塞进团长配置，同时用 `optionalExpertToolNames` 模拟技能插件自己的
 * 运行贡献，走的是同一条 `assertUniqueToolNames(baseTools)`。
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

    const names = fixture.agent(baseOf(fixture.home) as never).tools.map((one) => one.name);

    // 先证明夹具真的把它装进来了：装不进来的话下面两条断言什么都不守。
    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  it('成员装得起来，且那个工具只有一个', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {});
    const names = fixture.agent(config as never).tools.map((one) => one.name);

    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  /**
   * **能力没有因此少掉。** 让成员的工具表变空同样能让上一条绿，而那会让它拿不到技能
   * ——现象从"卡住"变成"跑完了但不会用技能"，更难查。
   */
  it('那个工具确实还在成员手里，不是被一起裁没了', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {});
    const names = fixture.agent(config as never).tools.map((one) => one.name);

    expect(names).toContain(CONTRIBUTED);
  });

  /**
   * **白名单仍然管用**——出口那一刀是唯一的一刀，得证明它真的在裁。
   *
   * 少了这一条，"把预置去掉"这个改动就没有任何东西守着它没有**放宽**权限：一个
   * 只把白名单当摆设的实现照样能让上面三条全绿。
   */
  it('白名单外的工具，成员一个都拿不到', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = baseOf(fixture.home);
    const leaderNames = fixture.agent(base as never).tools.map((one) => one.name);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {});
    const names = fixture.agent(config as never).tools.map((one) => one.name);

    // 对照：团长确实端着这些，挡的不是本来就不存在的东西。
    expect(leaderNames).toContain('Write');
    expect(names).not.toContain('Write');
    expect(names).not.toContain('Bash');
  });
});
