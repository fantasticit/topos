/**
 * **团长派出的子代理不是团队的一员。**
 *
 * 子代理插件造派生配置用的是 `{ ...base, … }`，团队配置键、管理面配置键与本包四枚角色标志
 * 原样顺下去：`68-team.md` 渲染给一个不是团长的运行，黑板工具按团长身份装进它的工具池。
 * 本包在运行附件里挂上投影器，派生方经 core 的 `projectDerivedRunConfig` 调它，团队那一份
 * 在子运行身上摘掉；成员运行（本包自己的派生）保留团队身份、换成成员角色。
 *
 * 判据全是结构的：子运行配置口袋里还剩哪些键、`teamPromptFlags` 对它算出来的角色、
 * 配置里递下去的标志取值。对照组不经附件（没挂投影器），证明断言不是恒真。
 */
import type { AgentConfig, ResolvedExpert } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { SUBAGENT_CONFIG_KEY, childAgentConfig } from '@topos/plugin-subagent';

import { memberAgentConfig } from '@/member.js';
import { teamRunContribution } from '@/run-contribution.js';
import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_CONFIG_KEY,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  teamPromptFlags,
} from '@/runtime.js';
import type { TeamConfig } from '@/types.js';

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '审阅', expert: 'reviewer' }],
  charter: '把这次交付做完',
};

const EXPERT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read'],
  tier: 'fast',
  mode: 'read-only',
};

const TEAM_FLAGS = [
  TEAM_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
] as const;

const LEADER_EXTENSIONS = {
  [TEAM_CONFIG_KEY]: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM },
  [SUBAGENT_CONFIG_KEY]: { lifecycleId: 'life-1', newId: () => 'sub-1' },
  'other.config': { kept: true },
};

const SOLO_EXTENSIONS = {
  [TEAM_ADMIN_CONFIG_KEY]: { roster: { teams: [TEAM.name], experts: ['reviewer'] } },
  'other.config': { kept: true },
};

/** 走真的运行附件，得到宿主交给 `createAgent` 的那份主运行配置。 */
async function attached(extensions: Readonly<Record<string, unknown>>): Promise<AgentConfig> {
  const attachment = await teamRunContribution().attach?.({
    config: {
      modelName: 'test-model',
      extensions,
      promptContext: { flags: { otherFlag: true }, vars: {} },
    },
  } as never);
  return attachment?.config as AgentConfig;
}

function teamFlagsOf(config: AgentConfig): readonly (boolean | undefined)[] {
  return TEAM_FLAGS.map((name) => config.promptContext?.flags?.[name]);
}

describe('派生运行里的团队那一份', () => {
  it('团长派出的子代理：团队键摘掉、四枚角色标志全假，别人家的键与标志原样', async () => {
    const leader = await attached(LEADER_EXTENSIONS);
    expect(teamFlagsOf(leader)).toContain(true);

    const child = childAgentConfig(leader, EXPERT);

    expect(Object.keys(child.extensions ?? {})).not.toContain(TEAM_CONFIG_KEY);
    expect(Object.keys(child.extensions ?? {})).toContain('other.config');
    expect(teamFlagsOf(child)).toEqual([false, false, false, false]);
    expect(Object.values(teamPromptFlags(child))).toEqual([false, false, false, false]);
    expect(child.promptContext?.flags?.otherFlag).toBe(true);
  });

  it('单人会话派出的子代理：管理面键也摘掉，组队那一节不渲染给它', async () => {
    const solo = await attached(SOLO_EXTENSIONS);
    expect(solo.promptContext?.flags?.[TEAM_ADMIN_PROMPT_FLAG]).toBe(true);

    const child = childAgentConfig(solo, EXPERT);

    expect(Object.keys(child.extensions ?? {})).not.toContain(TEAM_ADMIN_CONFIG_KEY);
    expect(child.promptContext?.flags?.[TEAM_ADMIN_PROMPT_FLAG]).toBe(false);
  });

  it('子代理再派一层：投影器随配置传下去，孙辈同样没有团队那一份', async () => {
    const leader = await attached(LEADER_EXTENSIONS);
    const dispatcher: ResolvedExpert = {
      ...EXPERT,
      toolNames: ['Read', 'subagent_start', 'subagent_wait', 'subagent_experts'],
    };

    const grandchild = childAgentConfig(childAgentConfig(leader, dispatcher), EXPERT);

    expect(Object.keys(grandchild.extensions ?? {})).not.toContain(TEAM_CONFIG_KEY);
    expect(teamFlagsOf(grandchild)).toEqual([false, false, false, false]);
  });

  it('成员运行是本包自己的派生：保留团队、角色换成成员', async () => {
    const leader = await attached(LEADER_EXTENSIONS);
    const member = TEAM.members[0];
    if (member === undefined) {
      throw new Error('fixture 缺成员');
    }

    const config = memberAgentConfig(leader, member, EXPERT, {});

    expect(Object.keys(config.extensions ?? {})).toContain(TEAM_CONFIG_KEY);
    expect(teamPromptFlags(config)[TEAM_MEMBER_PROMPT_FLAG]).toBe(true);
    expect(config.promptContext?.flags?.[TEAM_MEMBER_PROMPT_FLAG]).toBe(true);
  });

  it('对照：不经附件（没挂投影器）时子代理身上仍带着团长那一份', () => {
    const bare = {
      modelName: 'test-model',
      extensions: LEADER_EXTENSIONS,
      promptContext: { flags: { [TEAM_PROMPT_FLAG]: true } },
    } as never as AgentConfig;

    const child = childAgentConfig(bare, EXPERT);

    expect(Object.keys(child.extensions ?? {})).toContain(TEAM_CONFIG_KEY);
    expect(child.promptContext?.flags?.[TEAM_PROMPT_FLAG]).toBe(true);
  });
});
