/**
 * **本插件给平台通用界面的只读视图**（design §23.21）：`@` 候选提供者的列举。
 *
 * 平台只把 `{ workspaceId, sessionId?, summon?, limit }` 交过来，并把答复按本插件标注归属；
 * 候选是谁、怎么称呼、跑在什么上，全由这里答。
 *
 * **只答本会话召唤的那一组**：召唤来源是本插件（工作区小队）或带名单的专家包（本插件补名单的那一种）
 * 时才列成员；别的来源召唤的东西不是本插件能替它说话的——那时一个都不列，不按标识去别处找同名的组。
 */
import { isSafePathSegment, type WorkspaceContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { EXPERT_PACKAGE_SUMMON_PROVIDER, summonRefOf, type SummonRef } from '@topos/core/protocol';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { TEAM_SUMMON_PROVIDER } from '../browser.js';
import {
  applyWorkOperation,
  createWorkStore,
  workItemViewOf,
  workRootOf,
} from '@topos/plugin-work';

import { memberCardBookOf } from '../member-card-store.js';
import { involvedWorkTreeOf } from './activity-tree.js';
import { readBlackboard } from './team-control.js';
import { configuredRuntimeLabelOf } from '../runtime-label.js';
import { createNodeTeamSource, teamsDirOf } from './source.js';
import {
  executionByExpertOf,
  membersListingOf,
  packageTeamOf,
  workspaceAgentProfiles,
  type SummonMemberListing,
} from './summon-catalog.js';

export const TEAM_VIEW_METHODS = [
  'team.mentions.list',
  'team.cards.board',
  'team.activity.read',
] as const;

/** 一次召唤的名单与（专家包那一种的）头像所属包。 */
export interface SummonedRoster {
  readonly members: readonly SummonMemberListing[];
  /** 头像路径相对的那个包（专家包召唤时即包 id）；工作区小队没有。 */
  readonly avatarPackage?: string | undefined;
}

/**
 * 这一次召唤的名单。**来源不是本插件能解释的那两种即 `undefined`**——这是本视图唯一的安全点：
 * 一个别家插件召唤的条目与本插件的某个小队同名时，不能把本插件那一队的人当成它的人列出来。
 */
export async function summonedRosterOf(
  context: Pick<PluginControlContext, 'expertPackages'>,
  workspace: WorkspaceContext,
  summon: SummonRef,
): Promise<SummonedRoster | undefined> {
  if (summon.provider === TEAM_SUMMON_PROVIDER) {
    if (!isSafePathSegment(summon.id)) {
      return undefined;
    }
    const teams = createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) });
    const config = await teams.load(summon.id).catch(() => null);
    if (config === null) {
      return undefined;
    }
    const profiles = await workspaceAgentProfiles(workspace);
    return { members: membersListingOf(config, undefined, executionByExpertOf(profiles)) };
  }
  if (summon.provider !== EXPERT_PACKAGE_SUMMON_PROVIDER) {
    return undefined;
  }
  const pkg = (await context.expertPackages?.list())?.find((one) => one.manifest.id === summon.id);
  const config = pkg === undefined ? null : packageTeamOf(pkg);
  return pkg === undefined || config === null
    ? undefined
    : { members: membersListingOf(config, pkg.manifest.people), avatarPackage: summon.id };
}

function limitOf(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 50;
}

async function workspaceOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<WorkspaceContext> {
  const id = typeof params.workspaceId === 'string' ? params.workspaceId : context.workspaceId;
  if (id === undefined || id === '' || context.workspace?.contextOf === undefined) {
    throw new ControlError('WORKSPACE_REQUIRED', '请先选择一个工作空间后重试。');
  }
  return context.workspace.contextOf(id);
}

/** `@` 候选：当前召唤那一组里可被点名的执行成员（主理人不在候选里）。 */
export async function mentionCandidatesOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly items: readonly Readonly<Record<string, unknown>>[] }> {
  const summon = summonRefOf(params.summon);
  if (summon === undefined) {
    return { items: [] };
  }
  const roster = await summonedRosterOf(context, await workspaceOf(context, params), summon);
  const items = (roster?.members ?? [])
    .filter((member) => member.role !== 'leader')
    .slice(0, limitOf(params.limit))
    .map((member) => {
      const id = member.expert === '' ? member.id : member.expert;
      return {
        id,
        label: [member.displayName, member.profession, member.id].find((one) => one !== '') ?? id,
        detail: `@${id} · ${configuredRuntimeLabelOf(member.execution)}`,
        ...(member.avatar === undefined || roster?.avatarPackage === undefined
          ? {}
          : { avatar: { id: roster.avatarPackage, path: member.avatar } }),
        ...(member.execution?.kind === 'local-cli' ? { product: member.execution.provider } : {}),
      };
    });
  return { items };
}

/**
 * 成员卡那块黑板（design §23.21）：记录、团长的游标，以及**这条会话里有卡的工作项**——留言区据此
 * 判哪些留言已在某张卡上说过。有卡的工作项取本插件自己的卡底稿（按会话），不由界面拼。
 */
export async function cardBoardOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<Readonly<Record<string, unknown>>> {
  const team = typeof params.team === 'string' && params.team !== '' ? params.team : undefined;
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
  if (team === undefined || sessionId === undefined) {
    throw new ControlError('INVALID_PARAMS', '读取成员卡黑板需要团队与会话。', { rpcCode: -32602 });
  }
  const board = await readBlackboard(await workspaceOf(context, params), { team });
  return { ...board, owned: [...memberCardBookOf(sessionId).workItems()] };
}

/**
 * 团队活动分区的数据（硬切 C6-5）：本会话涉及的工作项（直接读工作项插件的存储，与它发给界面的
 * 是同一份事实）与这块黑板的游标（未读数由界面按记录与游标算）。名册来自平台的召唤目录，不在这里。
 */
export async function teamActivityOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<Readonly<Record<string, unknown>>> {
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : undefined;
  if (sessionId === undefined || sessionId === '') {
    throw new ControlError('INVALID_PARAMS', '读取团队活动需要会话。', { rpcCode: -32602 });
  }
  const team = typeof params.team === 'string' && params.team !== '' ? params.team : undefined;
  const workspace = await workspaceOf(context, params);
  const root = workRootOf(workspace.scope.dir);
  const store = workspace.process.storage.createEventStore(root);
  const items = await createWorkStore({
    session: { sessionId, streamId: `session-${sessionId}`, store },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  }).load();
  const tree = involvedWorkTreeOf(
    items.map(workItemViewOf),
    memberCardBookOf(sessionId).workItems(),
  );
  if (team === undefined) {
    return { tree };
  }
  const board = await readBlackboard(workspace, { team });
  return { tree, board: { entries: board.entries, cursor: board.cursor } };
}

export const teamViewControl = controlContribution(
  TEAM_VIEW_METHODS,
  async (context, method, params) => {
    if (method === 'team.mentions.list') {
      return mentionCandidatesOf(context, params);
    }
    if (method === 'team.cards.board') {
      return cardBoardOf(context, params);
    }
    if (method === 'team.activity.read') {
      return teamActivityOf(context, params);
    }
    throw new ControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  },
);
