/**
 * **本插件的召唤目录**（G4，硬切 C6-3；自宿主 `summon.ts` 迁入）。
 *
 * 两类条目，同一个提供方（本插件 id）：
 *  - 工作区里写的 Agent 小队（`<ws>/teams/<名>/TEAM.md`）——形状 `group`，可删；
 *  - 工作区里自建的 Agent（`<ws>/agents/<id>.json` 档案）——形状 `agent`。
 * 两类共用一个标识空间：同名时小队赢（档案那一张不列、也不解释），平台据此不会收到重复标识。
 *
 * 另有一条专家包投影：带名单的专家包（资产格式 `expertType: team`）在召唤目录里的名单由本插件
 * 算（`members`），平台只转交。
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { ExpertPackageManifest, LoadedExpertPackage, WorkspaceContext } from '@topos/core';
import { isSafePathSegment } from '@topos/core';
import type {
  PluginSummonListing,
  PluginSummonProviderContribution,
  PluginSummonResolution,
} from '@topos/plugin-node-api';
import { summonProviderContribution } from '@topos/plugin-node-api';

import type { AgentProfile } from '../agent-profile.js';
import { teamDisplayOf } from '../display.js';
import { teamFromExpertPackage } from '../from-package.js';
import type { MemberExecutionRuntime } from '../protocol/member-frames.js';
import type { TeamConfig } from '../types.js';
import { createNodeAgentProfileSource } from './agent-profile-source.js';
import { createNodeTeamSource, teamsDirOf } from './source.js';
import {
  summonTakeoverMessage,
  takeoverNotRoutedCopy,
  transitionSummonTakeover,
} from './summon-takeover.js';

/** 名单上的一位（客户端字段，平台原样转交）。 */
export interface SummonMemberListing {
  readonly id: string;
  readonly expert: string;
  readonly displayName: string;
  readonly profession: string;
  /** 是不是被召唤之后说话的那一位（团长）。平台与界面只认这个中性布尔，不认团队角色。 */
  readonly lead: boolean;
  readonly avatar?: string;
  /** 这位成员按当前 Agent 档案配置的运行环境；仅供选择前辨认，不替代启动帧事实。 */
  readonly execution?: MemberExecutionRuntime;
}

/** 自建 Agent 档案住的地方。 */
export function agentProfileDirOf(workspace: WorkspaceContext): string {
  return path.join(workspace.scope.paths.dir, 'agents');
}

export function workspaceAgentProfiles(
  workspace: WorkspaceContext,
): Promise<readonly AgentProfile[]> {
  return createNodeAgentProfileSource({ dir: agentProfileDirOf(workspace) }).listProfiles();
}

function configuredExecutionOf(profile: AgentProfile): MemberExecutionRuntime {
  if (profile.runtime.kind === 'topos') {
    return { kind: 'topos' };
  }
  return profile.runtime.kind === 'local-cli'
    ? { kind: 'local-cli', provider: profile.runtime.provider }
    : { kind: 'a2a' };
}

/** 按稳定专家标识（与档案标识）索引的运行环境；档案标识优先于同专家的另一份档案。 */
export function executionByExpertOf(
  profiles: readonly AgentProfile[],
): ReadonlyMap<string, MemberExecutionRuntime> {
  const byExpert = new Map<string, MemberExecutionRuntime>();
  for (const profile of profiles) {
    if (!byExpert.has(profile.expert)) {
      byExpert.set(profile.expert, configuredExecutionOf(profile));
    }
  }
  for (const profile of profiles) {
    byExpert.set(profile.id, configuredExecutionOf(profile));
  }
  return byExpert;
}

/** 名单上那一位的运行环境：不带档案表即不写；团长恒为内置。 */
function executionOfRow(
  row: { readonly role: 'leader' | 'member'; readonly expert: string },
  executionByExpert: ReadonlyMap<string, MemberExecutionRuntime> | undefined,
): MemberExecutionRuntime | undefined {
  if (executionByExpert === undefined) {
    return undefined;
  }
  return row.role === 'leader' ? { kind: 'topos' } : executionByExpert.get(row.expert);
}

/** 名单。头像从清单的 `people` 取（给人看的图不进模型面的团队配置）。 */
export function membersListingOf(
  config: TeamConfig | null,
  people?: ExpertPackageManifest['people'],
  executionByExpert?: ReadonlyMap<string, MemberExecutionRuntime>,
): readonly SummonMemberListing[] {
  if (config === null) {
    return Object.freeze([]);
  }
  return Object.freeze(
    teamDisplayOf(config).members.map((row) => {
      const avatar = people?.get(row.name)?.avatar;
      const execution = executionOfRow(row, executionByExpert);
      return Object.freeze({
        id: row.name,
        expert: row.expert,
        displayName: row.displayName,
        profession: row.profession,
        lead: row.role === 'leader',
        ...(avatar === undefined ? {} : { avatar }),
        ...(execution === undefined ? {} : { execution }),
      });
    }),
  );
}

/** 带名单的专家包 → 本插件的团队配置；不是那种包、或名单为空即 `null`。 */
export function packageTeamOf(pkg: LoadedExpertPackage): TeamConfig | null {
  const { manifest, roster } = pkg;
  if (manifest.kind !== 'team' || roster.members.length === 0) {
    return null;
  }
  return teamFromExpertPackage(roster);
}

/** 专家包投影：带名单的包补上名单（召唤目录与详情页据它画成员）。 */
export function packageMembersProjection(
  pkg: LoadedExpertPackage,
): Readonly<Record<string, unknown>> {
  const config = packageTeamOf(pkg);
  return config === null ? {} : { members: membersListingOf(config, pkg.manifest.people) };
}

function displayFieldsOf(source: {
  readonly description?: string | undefined;
  readonly displayName?: string | undefined;
  readonly displayDescription?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly quickPrompts?: readonly string[] | undefined;
  readonly category?: string | undefined;
}): Readonly<Record<string, unknown>> {
  const displayDescription = source.displayDescription ?? source.description;
  return {
    tags: Object.freeze([...(source.tags ?? [])]),
    quickPrompts: Object.freeze([...(source.quickPrompts ?? [])]),
    ...(source.description === undefined ? {} : { description: source.description }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(source.displayName === undefined ? {} : { displayName: source.displayName }),
    ...(source.category === undefined ? {} : { category: source.category }),
  };
}

async function teamListings(workspace: WorkspaceContext): Promise<readonly PluginSummonListing[]> {
  const teams = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
  const executionByExpert = executionByExpertOf(await workspaceAgentProfiles(workspace));
  const names = await teams.list();
  return Promise.all(
    names.map(async (name): Promise<PluginSummonListing> => {
      // 一份写坏的 TEAM.md 不该拖垮整个目录：照列名字、名单为空，召唤时再如实报错。
      const config = await teams.load(name).catch(() => null);
      return {
        id: name,
        shape: 'group',
        lead: config?.leader ?? '',
        ...displayFieldsOf({
          description: config?.description,
          displayName: config?.displayName,
          displayDescription: config?.displayDescription,
          tags: config?.tags,
          quickPrompts: config?.quickPrompts,
          category: config?.category,
        }),
        members: membersListingOf(config, undefined, executionByExpert),
        removable: true,
      };
    }),
  );
}

function agentListingOf(workspace: WorkspaceContext, profile: AgentProfile): PluginSummonListing {
  return {
    id: profile.id,
    shape: 'agent',
    lead: profile.expert,
    ...displayFieldsOf({
      description: profile.description,
      displayName: profile.displayName,
      tags: profile.tags,
      quickPrompts: profile.quickPrompts,
    }),
    members: Object.freeze([]),
    workspaceId: workspace.workspaceId,
    // 头像路径相对**工作区目录**（`agents/avatars/<id>.png`），字节按需经 `summon.avatar` 取。
    ...(profile.avatar === undefined ? {} : { avatar: `agents/${profile.avatar}` }),
  };
}

/** 一份档案 → 这一段对话的人格（`name` 取 `expert`：派出去时用的正是它）。 */
function personaOfProfile(workspace: WorkspaceContext, profile: AgentProfile) {
  return {
    source: path.join(agentProfileDirOf(workspace), `${profile.id}.json`),
    name: profile.expert,
    description: profile.description,
    tools: profile.tools,
    body: profile.instructions,
  };
}

function resolutionOfProfile(
  workspace: WorkspaceContext,
  profile: AgentProfile,
): PluginSummonResolution {
  if (profile.runtime.kind === 'topos') {
    return { persona: personaOfProfile(workspace, profile) };
  }
  /*
   * **外部运行方式不拼人格**：召唤那一刻会话已经交给它指定的运行时接管（`summon-takeover.ts`），
   * 每一句都由那里认领；走到主模型装配只说明接管没有生效，平台按这一句当场拒。
   */
  return {
    unrouted: { message: summonTakeoverMessage(takeoverNotRoutedCopy(profile)) },
  };
}

/** 本目录里这个 id 指向的自建 Agent 档案；指向小队（同名小队赢）或不存在即 `undefined`。 */
async function profileOfId(
  workspace: WorkspaceContext,
  id: string,
): Promise<AgentProfile | undefined> {
  if (!isSafePathSegment(id)) {
    return undefined;
  }
  const teams = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
  if ((await teams.list()).includes(id)) {
    return undefined;
  }
  // 列读得动的那些、其余当它不在：一份写坏的档案与「已被删除」落到同一句「找不到」上。
  return (await workspaceAgentProfiles(workspace)).find((one) => one.id === id);
}

export function teamSummonProvider(
  instructions?: (workspace: WorkspaceContext, id: string, body: string) => Promise<string>,
): PluginSummonProviderContribution {
  return summonProviderContribution({
    packageGroups: true,
    async list({ workspace }) {
      const teams = await teamListings(workspace);
      const taken = new Set(teams.map((one) => one.id));
      const agents = (await workspaceAgentProfiles(workspace))
        .filter((one) => !taken.has(one.id))
        .map((one) => agentListingOf(workspace, one));
      return Object.freeze([...teams, ...agents]);
    },
    async resolve({ workspace }, id) {
      if (!isSafePathSegment(id)) {
        return undefined;
      }
      const teams = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
      if ((await teams.list()).includes(id)) {
        // 一组：不换人格，协作由本插件的运行贡献从召唤引用物化。
        return {};
      }
      const profile = await profileOfId(workspace, id);
      if (profile === undefined) {
        return undefined;
      }
      if (profile.runtime.kind !== 'topos') {
        return resolutionOfProfile(workspace, profile);
      }
      const body =
        instructions === undefined
          ? profile.instructions
          : await instructions(workspace, id, profile.instructions);
      return resolutionOfProfile(workspace, { ...profile, instructions: body });
    },
    // 召唤改选落定时把会话交给（或收回自）外部运行方式的那一位指定的运行时。
    async transition(context) {
      const profile =
        context.next === undefined ? undefined : await profileOfId(context.workspace, context.next);
      await transitionSummonTakeover(context, profile);
    },
    async remove({ workspace }, id) {
      if (!isSafePathSegment(id)) {
        return false;
      }
      const dir = teamsDirOf(workspace.scope.paths);
      if (
        (await createNodeTeamSource({ dir })
          .load(id)
          .catch(() => null)) === null
      ) {
        return false;
      }
      await rm(path.join(dir, id), { recursive: true });
      return true;
    },
  });
}
