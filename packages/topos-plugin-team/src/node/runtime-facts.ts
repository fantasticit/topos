/**
 * **这一轮的团队运行事实**：带着哪个团队、名单上每位由谁在跑、成员的执行体与可写根，以及
 * 管理面（召集 / 组建）。自宿主 `run-wiring-team.ts` / `team-source.ts` 迁入（硬切 C6-4）——
 * 组合根只交通用运行事实（工作区、专家来源、专家包、召唤引用、可写根、环境），不再认识团队。
 *
 * 团队来源 = 工作区 `TEAM.md` 叠在带名单的专家包之上（同名时工作区那一份赢）。
 */
import type { AgentConfig, ExpertSource, LoadedExpertPackage, WorkspaceContext } from '@topos/core';
import { EXPERT_PACKAGE_SUMMON_PROVIDER, type SummonRef } from '@topos/core/protocol';
import { PLUGIN_EXTENSION_SLOTS_CONFIG_KEY, type PluginRunContext } from '@topos/plugin-node-api';

import type { AgentProfile } from '../agent-profile.js';
import { expertPackageTeams, overlayTeams } from '../from-package.js';
import { assertTeamMembersExist } from '../parse.js';
import type { MemberRuntimeLabels } from '../prompt.js';
import {
  TEAM_PLUGIN_ID,
  type TeamAdminRoster,
  type TeamAdminRuntimeConfig,
  type TeamRuntimeConfig,
} from '../runtime.js';
import { TeamError, type TeamConfig, type TeamSource } from '../types.js';
import {
  definedEnvironment,
  memberDelegateFor,
  memberRuntimeLabelOf,
  type MemberRuntimeSlots,
} from './member-delegates.js';
import { createNodeTeamSource, TEAM_FILE_NAME, teamsDirOf } from './source.js';
import { workspaceAgentProfiles } from './summon-catalog.js';

/** 工作区 `TEAM.md` 叠在带名单的专家包之上。 */
export function teamSourceOf(
  workspace: WorkspaceContext,
  packages: readonly LoadedExpertPackage[],
): TeamSource {
  return overlayTeams(
    createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) }),
    expertPackageTeams(packages.map((one) => one.roster)),
  );
}

/** 「没有这个团队」那一句（发生了什么 + 下一步）。 */
export function teamNotFoundMessage(name: string, available: readonly string[]): string {
  const tail =
    available.length === 0
      ? '当前工作区尚未登记任何团队。可在对话中说明您需要的团队与成员，让助手代为创建；' +
        `也可自行在工作区的 teams/<团队名>/${TEAM_FILE_NAME} 中写一份。`
      : `请改用已登记的团队之一：${available.join(' / ')}。`;
  return `没有名为 ${name} 的团队，无法继续。${tail}`;
}

/** 召唤引用指到的团队名：本插件自己的条目，或带名单的专家包。其余一律不是团队。 */
export function summonedTeamNameOf(
  ref: SummonRef | undefined,
  packages: readonly LoadedExpertPackage[],
): string | undefined {
  if (ref === undefined) {
    return undefined;
  }
  if (ref.provider === TEAM_PLUGIN_ID) {
    return ref.id;
  }
  if (ref.provider !== EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return undefined;
  }
  const pkg = packages.find((one) => one.manifest.id === ref.id);
  return pkg?.manifest.kind === 'team' ? ref.id : undefined;
}

/**
 * 名单上那一列「谁在跑」。**按稳定专家标识索引**；读不到档案就一格都不写（明确的降级，不猜）。
 */
function memberRuntimesOf(
  profiles: readonly AgentProfile[],
  config: TeamConfig,
): MemberRuntimeLabels {
  const wanted = new Set(config.members.map((member) => member.expert));
  const labels: Record<string, string> = {};
  for (const profile of profiles) {
    const label = memberRuntimeLabelOf(profile);
    if (label !== undefined && wanted.has(profile.expert)) {
      labels[profile.expert] = label;
    }
  }
  return labels;
}

export interface TeamRunFacts {
  readonly team?: TeamRuntimeConfig | undefined;
  readonly admin?: TeamAdminRuntimeConfig | undefined;
}

function profileOfMember(
  profiles: readonly AgentProfile[],
  member: TeamConfig['members'][number],
): AgentProfile | null {
  return (
    profiles.find((one) => one.id === member.expert) ??
    profiles.find((one) => one.expert === member.expert) ??
    null
  );
}

function slotsOf(parent: AgentConfig): MemberRuntimeSlots | undefined {
  const slots = parent.extensions?.[PLUGIN_EXTENSION_SLOTS_CONFIG_KEY];
  return typeof (slots as Partial<MemberRuntimeSlots> | undefined)?.consumers === 'function'
    ? (slots as MemberRuntimeSlots)
    : undefined;
}

async function teamRuntimeOf(
  context: PluginRunContext,
  name: string,
  teams: TeamSource,
): Promise<TeamRuntimeConfig> {
  const config = await teams.load(name);
  if (config === null) {
    throw new TeamError('team-not-found', teamNotFoundMessage(name, await teams.list()));
  }
  /*
   * 成员引用了不存在的专家绝不能静默通过：召集出来的团队会少一个人。**不查团长**：专家团包的
   * 团长是被召唤的那一位，刻意不在可派出的专家来源里。
   */
  assertTeamMembersExist(config, await context.experts.list());
  const profiles = await workspaceAgentProfiles(context.workspace);
  const env = definedEnvironment(context.environment ?? {});
  return {
    actor: { team: name, role: 'leader' },
    config,
    memberRuntimes: memberRuntimesOf(profiles, config),
    experts: context.experts as ExpertSource,
    execution: {
      delegate: async (member, parent) => {
        const profile = profileOfMember(profiles, member);
        return profile === null
          ? undefined
          : memberDelegateFor({
              profile,
              cwd: context.workspace.scope.root,
              env,
              credentialEnv: env,
              fetcher: fetch,
              slots: slotsOf(parent),
              sessionId: context.sessionId,
              workspaceId: context.workspace.workspaceId,
            });
      },
      instructions: async (member) => profileOfMember(profiles, member)?.instructions,
    },
    extraWritableRootsByMode: context.delegatedWritableRootsByMode,
  };
}

async function adminRosterOf(
  teams: TeamSource,
  context: PluginRunContext,
): Promise<TeamAdminRoster> {
  const [teamNames, expertNames] = await Promise.all([
    teams.list().catch((): readonly string[] => []),
    context.experts.list().catch((): readonly string[] => []),
  ]);
  return { teams: teamNames, experts: expertNames };
}

/**
 * 物化本轮的团队事实。召唤引用不指向团队时没有 `team`；组合根不支持召唤（没有改选入口）时
 * 没有管理面——模型召集了也落不了状态。**已经带着团队时也没有管理面**：团队在用户发消息前
 * 已经选定，换团队是用户在界面上做的事（`teamPromptFlags` 与 `teamToolExtension` 同一判据，
 * 这里不给是让三处对同一件事只有一个答案）。
 */
export async function teamRunFactsOf(context: PluginRunContext): Promise<TeamRunFacts> {
  const teams = teamSourceOf(context.workspace, context.expertPackages);
  const summon = context.summon;
  let name = summonedTeamNameOf(summon?.current, context.expertPackages);
  if (name !== undefined && summon?.current?.provider === TEAM_PLUGIN_ID) {
    const profiles = await workspaceAgentProfiles(context.workspace);
    const ownTeams = await createNodeTeamSource({
      dir: teamsDirOf(context.workspace.scope.paths),
    }).list();
    // 同一提供方同时管理单个 Agent 与小队，实际定义形状决定是否装配协作运行。
    if (profiles.some((profile) => profile.id === name) && !ownTeams.includes(name)) {
      name = undefined;
    }
  }
  const team = name === undefined ? undefined : await teamRuntimeOf(context, name, teams);
  const admin: TeamAdminRuntimeConfig | undefined =
    summon === undefined || team !== undefined
      ? undefined
      : {
          teams,
          // 读一次来源渲染进 64 节；读失败不拖垮这次运行，名单退成「尚未登记」。
          roster: await adminRosterOf(teams, context),
          select: async (chosen: string) => {
            const isPackage = context.expertPackages.some(
              (one) => one.manifest.id === chosen && one.manifest.kind === 'team',
            );
            const own = (
              await createNodeTeamSource({
                dir: teamsDirOf(context.workspace.scope.paths),
              }).list()
            ).includes(chosen);
            await summon.select({
              provider: own || !isPackage ? TEAM_PLUGIN_ID : EXPERT_PACKAGE_SUMMON_PROVIDER,
              id: chosen,
            });
          },
        };
  return {
    ...(team === undefined ? {} : { team }),
    ...(admin === undefined ? {} : { admin }),
  };
}
