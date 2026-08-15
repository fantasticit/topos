/**
 * 团队身份要**真的走到工具面**（P7 `topos-workflow-team` §7.7）。
 *
 * 这条接线有一个特别的失效方式：`work-tools.ts` 的编排权闸门是**可选参数**
 * （`WorkToolsOptions.team`）。组合根不传它，闸门永远拿到 `undefined`，于是
 * `team/authority.ts` 那一整套判定连同它三十多条用例**全部照常绿**，而装配出来的
 * agent 里编排权是死的。单元测试在这种失效下一条都不会红——它们直接调判定函数，
 * 根本不经过组合根。
 *
 * 所以本文件的判据一律是**装配出来的东西**：工具表里有什么、经工具面发一次调用
 * 得到什么。不调 `authorize`、不调 `createWorkTools`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@/composition/agent';
import { createToolSuite } from '@/composition/tools';
import { SUBAGENT_TOOL_NAMES, TEAM_TOOL_NAMES } from '@/tools/index';
import type { TeamConfig } from '@/team/types';
import type { Tool } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import { textStep } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'tech-lead',
  members: [
    { name: 'fe', expert: 'frontend-expert' },
    { name: 'be', expert: 'backend-expert' },
  ],
  charter: '把这次交付做完',
};

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as const;

function memberConfig() {
  return {
    ...BASE,
    work: {},
    team: { actor: { team: 'delivery', role: 'member', member: 'fe' }, config: TEAM },
  } as const;
}

function leaderConfig() {
  return {
    ...BASE,
    work: {},
    team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
  } as const;
}

function toolNamed(tools: readonly Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`工具表里没有 ${name}：${tools.map((tool) => tool.name).join(' / ')}`);
  }
  return found;
}

describe('团队身份真的走到了工具面', () => {
  it('成员经装配好的 work_create 指派他人 → 被编排权拒掉', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, memberConfig());

    const result = await toolNamed(suite.tools, 'work_create').execute(
      { id: 'out-1', title: '让后端去做', assignee: 'member', member: 'be' },
      suite.context,
    );

    // 判据是**结构化的码**：工具自判的入参错误从不把它写进正文，只有编排权的
    // 拒绝会。这一条同时证明了判定发生在 `team/authority.ts` 那一侧。
    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-authorized');
  });

  it('不给 team 就一次编排权判定都不做——同一次调用照常成功', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, { ...BASE, work: {} });

    const result = await toolNamed(suite.tools, 'work_create').execute(
      { id: 'out-1', title: '让后端去做', assignee: 'member', member: 'be' },
      suite.context,
    );

    // 没有这条对照，上一条在"work_create 整个坏了"时也成立。
    expect(result.ok).toBe(true);
  });

  it('黑板跟着团队走：给了才有，不给一个都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const withTeam = createToolSuite(fixture.run, memberConfig()).tools.map((tool) => tool.name);
    const solo = createToolSuite(fixture.run, { ...BASE, work: {} }).tools.map((tool) => tool.name);

    for (const name of TEAM_TOOL_NAMES) {
      expect(withTeam).toContain(name);
      expect(solo).not.toContain(name);
    }
  });
});

describe('成员装不上子代理工具面', () => {
  /**
   * 一份**确实配了子代理**的配置。禁令要挡的正是它，而不是"本来就没配"——
   * 少了这一层，四条用例在"子代理整个没装配"时也全绿。
   */
  const SUBAGENT = {
    experts: { load: async () => null, list: async () => [] },
    lifecycleId: 'life-1',
    newId: () => 'sub-1',
  } as const;

  it('成员的工具表里没有 subagent_start / subagent_ask，哪怕子代理配置给全了', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, { ...memberConfig(), subagent: SUBAGENT }).tools.map(
      (tool) => tool.name,
    );

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).not.toContain(name);
    }
  });

  it('团长照常有——禁的是成员的扇出，不是子代理这件事本身', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, { ...leaderConfig(), subagent: SUBAGENT }).tools.map(
      (tool) => tool.name,
    );

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });

  it('单人会话照常有——没有团队就没有编排权可言', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, { ...BASE, work: {}, subagent: SUBAGENT }).tools.map(
      (tool) => tool.name,
    );

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });
});
