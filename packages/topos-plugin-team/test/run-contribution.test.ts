import type { AgentConfig } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { SUBAGENT_CONFIG_KEY } from '@topos/plugin-subagent';

import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_CONFIG_KEY,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
} from '@/runtime.js';
import { TeamPromptProjectionError, teamRunContribution } from '@/run-contribution.js';

const config = {
  name: '审阅团队',
  description: '审阅交付',
  leader: '主理人',
  charter: '先核对事实，再给结论。',
  memberCharter: '只完成收到的审阅任务。',
  members: [{ name: '审阅员', expert: 'reviewer' }],
} as const;

function attachmentContext(extensions: Readonly<Record<string, unknown>>) {
  return {
    config: {
      extensions,
      promptContext: {
        flags: {
          retainedFlag: true,
          [TEAM_PROMPT_FLAG]: false,
          [TEAM_MEMBER_PROMPT_FLAG]: false,
          [TEAM_ADMIN_PROMPT_FLAG]: false,
          [TEAM_SUBAGENT_PROMPT_FLAG]: false,
        },
        vars: { retainedVar: '保留' },
      },
    },
  } as never;
}

describe('Team 运行提示投影', () => {
  it.each([
    {
      // 带着团队时管理面即使残留在配置里也不投影：换团队是用户在界面上做的事。
      name: 'leader',
      extensions: {
        [TEAM_CONFIG_KEY]: { actor: { team: config.name, role: 'leader' }, config },
        [TEAM_ADMIN_CONFIG_KEY]: {},
      },
      flags: { leader: true, member: false, admin: false, subagent: false },
    },
    {
      name: 'leader-with-subagent',
      extensions: {
        [TEAM_CONFIG_KEY]: { actor: { team: config.name, role: 'leader' }, config },
        [SUBAGENT_CONFIG_KEY]: {},
      },
      flags: { leader: true, member: false, admin: false, subagent: true },
    },
    {
      name: 'member',
      extensions: {
        [TEAM_CONFIG_KEY]: {
          actor: { team: config.name, role: 'member', member: '审阅员' },
          config,
        },
        [TEAM_ADMIN_CONFIG_KEY]: {},
        [SUBAGENT_CONFIG_KEY]: {},
      },
      flags: { leader: false, member: true, admin: false, subagent: false },
    },
    {
      name: 'admin',
      extensions: {
        [TEAM_ADMIN_CONFIG_KEY]: { roster: { teams: ['审阅团队'], experts: ['reviewer'] } },
      },
      flags: { leader: false, member: false, admin: true, subagent: false },
    },
    {
      name: 'unselected',
      extensions: {},
      flags: { leader: false, member: false, admin: false, subagent: false },
    },
  ])('原子投影 $name 的角色标志与团队变量', async ({ extensions, flags }) => {
    const contribution = teamRunContribution();
    const attachment = await contribution.attach?.(attachmentContext(extensions));
    const roster = (
      extensions[TEAM_ADMIN_CONFIG_KEY] as { roster?: { teams: string[]; experts: string[] } }
    )?.roster;

    expect(attachment?.config.promptContext).toEqual({
      flags: {
        retainedFlag: true,
        [TEAM_PROMPT_FLAG]: flags.leader,
        [TEAM_MEMBER_PROMPT_FLAG]: flags.member,
        [TEAM_ADMIN_PROMPT_FLAG]: flags.admin,
        [TEAM_SUBAGENT_PROMPT_FLAG]: flags.subagent,
      },
      vars: {
        retainedVar: '保留',
        teamName: TEAM_CONFIG_KEY in extensions ? config.name : '',
        teamCharter: TEAM_CONFIG_KEY in extensions ? config.charter : '',
        teamMemberCharter: TEAM_CONFIG_KEY in extensions ? config.memberCharter : '',
        teamMembers: TEAM_CONFIG_KEY in extensions ? '- 审阅员 —— reviewer；不可写；内置成员' : '',
        teamAdminTeams: roster === undefined ? '（尚未登记）' : roster.teams.join(' / '),
        teamAdminExperts: `${String(roster?.experts.length ?? 0)} 位`,
      },
    });
    await attachment?.ready?.({ tools: [] }, attachment.config as AgentConfig);
    await attachment?.close();
    await attachment?.close();
  });

  it.each([
    { promptContext: { flags: { [TEAM_PROMPT_FLAG]: true } } },
    { promptContext: { vars: { teamName: '伪造团队' } } },
  ])('拒绝覆盖 Team 自己的提示投影 %#', async (base) => {
    const contribution = teamRunContribution();

    expect(() => contribution.attach?.({ config: { ...base, extensions: {} } } as never)).toThrow(
      expect.objectContaining({ code: 'TEAM_PROMPT_PROJECTION_CONFLICT' }),
    );
  });

  it('ready 用最终 AgentConfig 重算并拒绝后续附件造成的漂移', async () => {
    const contribution = teamRunContribution();
    const attachment = await contribution.attach?.(
      attachmentContext({
        [TEAM_CONFIG_KEY]: { actor: { team: config.name, role: 'leader' }, config },
      }),
    );
    const drifted = {
      ...attachment?.config,
      promptContext: {
        ...attachment?.config.promptContext,
        flags: { ...attachment?.config.promptContext?.flags, [TEAM_PROMPT_FLAG]: false },
      },
    } as AgentConfig;

    expect(() => attachment?.ready?.({ tools: [] }, drifted)).toThrow(
      expect.objectContaining({
        code: 'TEAM_PROMPT_PROJECTION_DRIFT',
      }) satisfies Partial<TeamPromptProjectionError>,
    );
  });

  it('ready 拒绝后续附件只换 Team 身份却保留旧投影', async () => {
    const contribution = teamRunContribution();
    const attachment = await contribution.attach?.(
      attachmentContext({
        [TEAM_CONFIG_KEY]: { actor: { team: config.name, role: 'leader' }, config },
      }),
    );
    const drifted = {
      ...attachment?.config,
      extensions: {
        ...attachment?.config.extensions,
        [TEAM_CONFIG_KEY]: {
          actor: { team: config.name, role: 'member', member: '审阅员' },
          config,
        },
      },
    } as AgentConfig;

    expect(() => attachment?.ready?.({ tools: [] }, drifted)).toThrow(
      expect.objectContaining({ code: 'TEAM_PROMPT_PROJECTION_DRIFT' }),
    );
  });

  it('ready 拒绝后续附件只篡改 Team 模板变量', async () => {
    const contribution = teamRunContribution();
    const attachment = await contribution.attach?.(
      attachmentContext({
        [TEAM_CONFIG_KEY]: { actor: { team: config.name, role: 'leader' }, config },
      }),
    );
    const drifted = {
      ...attachment?.config,
      promptContext: {
        ...attachment?.config.promptContext,
        vars: {
          ...attachment?.config.promptContext?.vars,
          teamCharter: '被篡改',
          teamMembers: '- 伪造成员',
        },
      },
    } as AgentConfig;

    expect(() => attachment?.ready?.({ tools: [] }, drifted)).toThrow(
      expect.objectContaining({ code: 'TEAM_PROMPT_PROJECTION_DRIFT' }),
    );
  });
});
