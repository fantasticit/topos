/**
 * **本包四个提示词标志之间的关系**（`teamPromptFlags`，`src/runtime.ts`）。
 *
 * 三个角色标志（团长 / 成员 / 管理面）任意两个不同时为真。从前 `teamAdmin` 只排除成员，
 * 于是团长同时拿到 `64-team-admin.md`（教何时组队、怎么召集）与 `68-team.md`（禁止重新
 * 判断是否需要团队）——两节同一轮进提示词，必有一节是错的；工具表那一侧同病
 * （`teamToolExtension` 给团长装了 `team_start`）。
 *
 * 第四个标志 `teamSubagent` 不是角色，是「团长手上同时有子代理工具」这一事实，判据与
 * `subagentAgentExtension` 装不装 `subagent_start` 同一个键。
 */
import { SUBAGENT_CONFIG_KEY } from '@topos/plugin-subagent';
import { describe, expect, it } from 'vitest';

import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_CONFIG_KEY,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  teamPromptFlags,
} from '@/runtime';

const TEAM = { name: 'squad', charter: '把活干完', leader: 'planner', members: [] };
const LEADER = { actor: { team: 'squad', role: 'leader' }, config: TEAM };
const MEMBER = { actor: { team: 'squad', role: 'member', member: '审阅' }, config: TEAM };
const ADMIN = { teams: {}, select: async () => {} };

const ROLE_FLAGS = [TEAM_PROMPT_FLAG, TEAM_MEMBER_PROMPT_FLAG, TEAM_ADMIN_PROMPT_FLAG] as const;

/** 四种装配 × 有无子代理 × 有无管理面，一个都不漏。 */
const CASES = [undefined, LEADER, MEMBER].flatMap((team) =>
  [false, true].flatMap((subagent) =>
    [false, true].map((admin) => ({
      name: `${team?.actor.role ?? 'solo'}/subagent=${String(subagent)}/admin=${String(admin)}`,
      extensions: {
        ...(team === undefined ? {} : { [TEAM_CONFIG_KEY]: team }),
        ...(admin ? { [TEAM_ADMIN_CONFIG_KEY]: ADMIN } : {}),
        ...(subagent ? { [SUBAGENT_CONFIG_KEY]: {} } : {}),
      },
      team,
      subagent,
      admin,
    })),
  ),
);

describe('团队提示词标志', () => {
  it.each(CASES)('$name：三个角色标志至多一个为真', ({ extensions }) => {
    const flags = teamPromptFlags({ extensions });

    expect(ROLE_FLAGS.filter((name) => flags[name] === true).length).toBeLessThanOrEqual(1);
  });

  it.each(CASES)('$name：管理面标志只在没有团队时为真', ({ extensions, team, admin }) => {
    const flags = teamPromptFlags({ extensions });

    expect(flags[TEAM_ADMIN_PROMPT_FLAG]).toBe(admin && team === undefined);
  });

  it.each(CASES)('$name：成员一个标志都拿不到，团长只拿团长那一枚', ({ extensions, team }) => {
    const flags = teamPromptFlags({ extensions });

    expect(flags[TEAM_MEMBER_PROMPT_FLAG]).toBe(team?.actor.role === 'member');
    expect(flags[TEAM_PROMPT_FLAG]).toBe(team?.actor.role === 'leader');
  });

  it.each(CASES)(
    '$name：子代理标志 = 团长 且 这次运行配了子代理',
    ({ extensions, team, subagent }) => {
      const flags = teamPromptFlags({ extensions });

      expect(flags[TEAM_SUBAGENT_PROMPT_FLAG]).toBe(team?.actor.role === 'leader' && subagent);
    },
  );

  it('四个标志每次都声明——`when` 引用一个没声明的标志会让整份提示词装不出来', () => {
    expect(Object.keys(teamPromptFlags({})).sort()).toEqual(
      [...ROLE_FLAGS, TEAM_SUBAGENT_PROMPT_FLAG].sort(),
    );
  });
});
