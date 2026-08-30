import path from 'node:path';
import { rm } from 'node:fs/promises';
import {
  assertSafePathSegment,
  type PluginControlContext,
  type WorkspaceContext,
} from '@topos/core';
import {
  AssetControlError,
  assetControlFacts,
  assetWorkspace,
  requiredAssetString,
  applyAssetSelection,
  readPackageAvatar,
  catalogAvatar,
} from '@topos/plugin-subagent/node';
import { openBlackboard } from '../blackboard.js';
import { teamDisplayOf } from '../display.js';
import { TEAM_PLUGIN_ID } from '../runtime.js';
import { createNodeTeamSource, TEAM_FILE_NAME } from './source.js';
import { teamListings, teamSourceFor } from './control-source.js';
import { resolveLegacyTeamSelection, teamSelectionOf } from './selection.js';
import { teamCommunicationParticipants } from './communication-participants.js';

export const TEAM_CONTROL_METHODS = [
  'list',
  'current',
  'select',
  'clear',
  'remove',
  'avatar',
  'catalog-avatar',
  'team-list',
  'team-read',
  'team-write',
  'readme',
  'board-read',
  'resolve-selection',
  'collaboration-participants',
] as const;

async function readBoard(
  context: PluginControlContext,
  workspace: WorkspaceContext,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const team =
    typeof params.team === 'string'
      ? params.team
      : (
          await teamSelectionOf(
            workspace,
            requiredAssetString(params, 'sessionId'),
            assetControlFacts(context).environment ?? {},
          )
        )?.id;
  if (team === undefined) {
    return { topics: [], entries: [] };
  }
  assertSafePathSegment(team, 'team');
  const sinceSeq = params.sinceSeq;
  if (sinceSeq !== undefined && (typeof sinceSeq !== 'number' || !Number.isFinite(sinceSeq))) {
    throw new AssetControlError('INVALID_PARAMS', '增量游标必须是有限数字。', { rpcCode: -32602 });
  }
  const store = context.process.storage.createEventStore(workspace.scope.paths.work);
  const board = openBlackboard({ team, store });
  const query = {
    ...(sinceSeq === undefined ? {} : { sinceSeq }),
    ...(params.topic === undefined ? {} : { topic: requiredAssetString(params, 'topic') }),
  };
  const [topics, entries] = await Promise.all([board.topics(), board.read(query)]);
  return { topics, entries };
}

async function teamDocument(
  context: PluginControlContext,
  workspace: WorkspaceContext,
  source: ReturnType<typeof teamSourceFor>,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const name = requiredAssetString(params, method === 'readme' ? 'id' : 'name');
  assertSafePathSegment(name, 'team');
  const key = path.join(workspace.scope.paths.teams, name, TEAM_FILE_NAME);
  if (method === 'team-write') {
    await context.process.docs.write(key, requiredAssetString(params, 'body'));
    return { name };
  }
  const config = await source.load(name).catch(() => null);
  const body =
    method === 'readme'
      ? (config?.charter ?? null)
      : ((await context.process.docs.read(key)) ?? config?.charter ?? null);
  return { name, body, ...(config === null ? {} : { display: teamDisplayOf(config) }) };
}

async function changeSelection(
  context: PluginControlContext,
  workspace: WorkspaceContext,
  source: ReturnType<typeof teamSourceFor>,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const facts = assetControlFacts(context);
  const sessionId = requiredAssetString(params, 'sessionId');
  if (method === 'current') {
    return {
      summoned: (await teamSelectionOf(workspace, sessionId, facts.environment ?? {})) ?? null,
    };
  }
  if (method === 'clear') {
    await applyAssetSelection(workspace, sessionId, undefined);
    facts.notifyConfiguration?.('session.assets');
    return { summoned: null };
  }
  if (method !== 'select' || params.kind !== 'team') {
    throw new AssetControlError('INVALID_PARAMS', '请选择有效的团队操作。', { rpcCode: -32602 });
  }
  const id = requiredAssetString(params, 'id');
  if ((await source.load(id)) === null) {
    throw new AssetControlError(
      'TEAM_NOT_FOUND',
      `没有名为 ${id} 的团队。可选团队：${(await source.list()).join('、') || '暂无'}。请刷新目录后重新选择。`,
    );
  }
  const selection = { kind: 'team', id, provider: TEAM_PLUGIN_ID };
  await applyAssetSelection(workspace, sessionId, selection);
  facts.notifyConfiguration?.('session.assets');
  return { summoned: selection };
}

export async function runTeamControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const facts = assetControlFacts(context);
  if (method === 'resolve-selection') {
    return resolveLegacyTeamSelection(params.raw, facts.environment ?? {});
  }
  if (method === 'catalog-avatar') {
    return catalogAvatar(context, params, 'team', TEAM_PLUGIN_ID);
  }
  const packages = (await facts.assets()).packages.filter((one) => one.manifest.kind === 'team');
  if (method === 'avatar') {
    return readPackageAvatar(
      context.process,
      packages,
      requiredAssetString(params, 'id'),
      requiredAssetString(params, 'path'),
    );
  }
  const workspace = await assetWorkspace(context, params);
  const source = teamSourceFor(workspace, packages);
  if (method === 'collaboration-participants') {
    return teamCommunicationParticipants(
      workspace,
      requiredAssetString(params, 'sessionId'),
      source,
      facts.environment ?? {},
    );
  }
  if (method === 'board-read') {
    return readBoard(context, workspace, params);
  }
  if (method === 'list') {
    return { experts: [], teams: await teamListings(workspace, packages) };
  }
  if (method === 'team-list') {
    const names = await createNodeTeamSource({ dir: workspace.scope.paths.teams }).list();
    const listings = await teamListings(workspace, packages);
    return {
      names,
      builtin: (await source.list()).filter((name) => !names.includes(name)),
      displays: listings.map((one) => ({
        name: one.id,
        displayName: one.displayName,
        description: one.displayDescription,
      })),
    };
  }
  if (method === 'team-read' || method === 'readme' || method === 'team-write') {
    return teamDocument(context, workspace, source, method, params);
  }
  if (method === 'remove') {
    const id = requiredAssetString(params, 'id');
    const listing = (await teamListings(workspace, packages)).find((one) => one.id === id);
    if (listing?.source === 'team-md') {
      assertSafePathSegment(id, 'team');
      await rm(path.join(workspace.scope.paths.teams, id), { recursive: true });
      return { id, kind: 'team', removed: true, restartRequired: false };
    }
    if (!listing?.removable || !listing.providerId || !facts.removePlugin) {
      throw new AssetControlError(
        'SUMMON_NOT_REMOVABLE',
        '此团队不可删除。只能删除自行安装的团队。',
      );
    }
    return { id, kind: 'team', removed: true, ...(await facts.removePlugin(listing.providerId)) };
  }
  return changeSelection(context, workspace, source, method, params);
}
