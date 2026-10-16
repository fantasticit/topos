/**
 * 团队在**被派生**时裁自己的那一份（core 的 `projectDerivedRunConfig` 依次调用）。
 *
 * 派生配置是 `{ ...base, … }`：团长派出的子代理会顺着它继承团队配置键、管理面配置键与
 * 本包的四枚角色标志——于是 `68-team.md` 渲染给一个不是团长的运行，`blackboard_*` 跟着
 * 装进它的工具池，`actor` 还写着团长。派生它的那一方（子代理插件）不认识团队，裁不了；
 * 规矩的主人在这里裁。
 *
 * 只有一种派生保留团队身份：**本包自己的成员运行**（记号 `MEMBER_SESSION_MARK`）。那条路由
 * `memberAgentConfig` 显式换成成员身份，这里原样放行。其余一律摘掉——别的派生运行不是团队
 * 的一员，既不收团章、不写黑板，也不召集或组建团队。
 */
import type { AgentConfig, DerivedRunProjector } from '@topos/core';
import { SUBAGENT_CONFIG_KEY } from '@topos/plugin-subagent';

import {
  teamConfigOf,
  type TeamRuntimeConfig,
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_CONFIG_KEY,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
} from './runtime.js';

/**
 * 本插件登记的派生会话记号（与 `package.json` 的 `toposPlugin.declares.derivedSessions`
 * 一致，由用例逐字比对）。成员会话是**一种派生会话**，标识由平台的 `derivedSessionIdOf`
 * 生成（design §23.10）；宿主按目录把这个记号归给本插件，不再 import 本包去认成员会话。
 * 与子代理的记号分开：两者的日志住在同一个会话目录里，任何一处"把这个目录列出来"的地方
 * 都要分得清它们不是用户开的对话。
 */
export const MEMBER_SESSION_MARK = 'member';

const OWN_KEYS: ReadonlySet<string> = new Set([TEAM_CONFIG_KEY, TEAM_ADMIN_CONFIG_KEY]);

const OWN_FLAGS: readonly string[] = [
  TEAM_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
];

export const teamDerivedRunProjector: DerivedRunProjector = (derived, view) => {
  if (derived.mark === MEMBER_SESSION_MARK) {
    return view;
  }
  return {
    extensions: Object.fromEntries(
      Object.entries(view.extensions).filter(([key]) => !OWN_KEYS.has(key)),
    ),
    flags: { ...view.flags, ...Object.fromEntries(OWN_FLAGS.map((name) => [name, false])) },
  };
};

/**
 * 成员那份 `extensions`：换掉团队身份、删掉子代理。
 *
 * 抽出来是为了它能被单独断言：「只读成员在可写团长运行里仍然只读」那类性质要能真的
 * 测到，而不是靠"我传了什么"间接推断。
 */
export function memberExtensions(
  base: AgentConfig,
  member: string,
): Readonly<Record<string, unknown>> | undefined {
  const extensions = base.extensions;
  if (extensions === undefined) {
    return undefined;
  }
  const rest = Object.fromEntries(
    Object.entries(extensions).filter(([key]) => key !== SUBAGENT_CONFIG_KEY),
  );
  const team = teamConfigOf(base);
  if (team === undefined) {
    return rest;
  }
  const scoped: TeamRuntimeConfig = {
    ...team,
    actor: { team: team.config.name, role: 'member', member },
  };
  return { ...rest, [TEAM_CONFIG_KEY]: scoped };
}
