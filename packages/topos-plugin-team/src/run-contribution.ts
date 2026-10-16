import type { AgentConfig, Tool } from '@topos/core';
import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import { teamDerivedRunProjector } from './derived-run.js';
import { teamRunFactsOf } from './node/runtime-facts.js';
import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  teamPromptFlags,
  teamPromptVarsOf,
  type TeamHostConfig,
} from './runtime.js';

const FLAG_NAMES = [
  TEAM_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
] as const;
const VAR_NAMES = [
  'teamName',
  'teamCharter',
  'teamMemberCharter',
  'teamMembers',
  'teamAdminTeams',
  'teamAdminExperts',
] as const;

export type TeamPromptProjectionErrorCode =
  'TEAM_PROMPT_PROJECTION_CONFLICT' | 'TEAM_PROMPT_PROJECTION_DRIFT';

export class TeamPromptProjectionError extends Error {
  readonly code: TeamPromptProjectionErrorCode;

  constructor(code: TeamPromptProjectionErrorCode, message: string) {
    super(message);
    this.name = 'TeamPromptProjectionError';
    this.code = code;
  }
}

function assertProjectionAvailable(config: Readonly<Partial<AgentConfig>>): void {
  const flags = config.promptContext?.flags ?? {};
  const conflictingFlag = FLAG_NAMES.find(
    (name) => Object.hasOwn(flags, name) && flags[name] !== false,
  );
  const vars = config.promptContext?.vars ?? {};
  const conflictingVar = VAR_NAMES.find((name) => Object.hasOwn(vars, name));
  if (conflictingFlag === undefined && conflictingVar === undefined) {
    return;
  }
  throw new TeamPromptProjectionError(
    'TEAM_PROMPT_PROJECTION_CONFLICT',
    `Team 提示投影已被其他装配占用：${conflictingFlag ?? conflictingVar}`,
  );
}

function projectedConfig(config: Readonly<Partial<AgentConfig>>): Readonly<Partial<AgentConfig>> {
  assertProjectionAvailable(config);
  return Object.freeze({
    ...config,
    /*
     * 派生运行（团长派出的子代理等）由派生方调 core 的 `projectDerivedRunConfig`，团队那份
     * 配置键与角色标志在那里由本包摘掉（`derived-run.ts`）。挂在附件上而不是 `materialize`：
     * 投影器是运行配置的一部分，要随 `...base` 传给派生运行。
     */
    derivedRunProjectors: Object.freeze([
      ...(config.derivedRunProjectors ?? []),
      teamDerivedRunProjector,
    ]),
    promptContext: Object.freeze({
      ...config.promptContext,
      flags: Object.freeze({
        ...config.promptContext?.flags,
        ...teamPromptFlags(config as TeamHostConfig),
      }),
      vars: Object.freeze({
        ...config.promptContext?.vars,
        ...teamPromptVarsOf(config as TeamHostConfig),
      }),
    }),
  });
}

function assertProjectionStable(config: AgentConfig): void {
  const expectedFlags = teamPromptFlags(config as TeamHostConfig);
  const expectedVars = teamPromptVarsOf(config as TeamHostConfig);
  const flags = config.promptContext?.flags ?? {};
  const vars = config.promptContext?.vars ?? {};
  const driftedFlag = FLAG_NAMES.find((name) => flags[name] !== expectedFlags[name]);
  const driftedVar = VAR_NAMES.find((name) => vars[name] !== expectedVars[name]);
  if (driftedFlag === undefined && driftedVar === undefined) {
    return;
  }
  throw new TeamPromptProjectionError(
    'TEAM_PROMPT_PROJECTION_DRIFT',
    `Team 提示投影在 agent 就绪前发生漂移：${driftedFlag ?? driftedVar}`,
  );
}

/**
 * Team 的运行贡献：从通用运行事实（召唤引用、工作区、专家、专家包、可写根、环境）物化本轮的
 * 团队与管理面配置，再对最终运行配置投影角色提示。组合根不解释任何团队语义（硬切 C6-4）。
 */
export function teamRunContribution(): PluginRunContribution {
  return runContribution({
    platformNeeds: { delegatedWritableRoots: true },
    materialize: async (context) => {
      const facts = await teamRunFactsOf(context);
      return {
        extensions: {
          ...(facts.team === undefined ? {} : { [TEAM_CONFIG_KEY]: facts.team }),
          ...(facts.admin === undefined ? {} : { [TEAM_ADMIN_CONFIG_KEY]: facts.admin }),
        },
      };
    },
    attach: (context) => {
      const config = projectedConfig(context.config);
      return Object.freeze({
        config,
        ready: (_agent: { readonly tools: readonly Tool[] }, finalConfig: AgentConfig) =>
          assertProjectionStable(finalConfig),
        close() {},
      });
    },
  });
}
