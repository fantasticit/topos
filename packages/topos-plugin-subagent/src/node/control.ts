import path from 'node:path';
import {
  assertSafePathSegment,
  describeAsset,
  expertDisplayOf,
  parseExpertConfig,
  readSessionAssetSelection,
  type PluginControlContext,
  type WorkspaceContext,
} from '@topos/core';
import { SUBAGENT_PLUGIN_ID } from '../runtime.js';
import {
  assetControlFacts,
  assetWorkspace,
  requiredAssetString,
  AssetControlError,
} from './control-facts.js';
import { readPackageAvatar } from './avatar.js';
import { packageListing } from './listing.js';
import { applyAssetSelection } from './selection.js';

export const SUBAGENT_CONTROL_METHODS = [
  'list',
  'current',
  'select',
  'clear',
  'remove',
  'avatar',
  'catalog-avatar',
  'expert-list',
  'expert-read',
  'expert-write',
] as const;

async function expertAsset(
  workspace: WorkspaceContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  if (method === 'expert-list') {
    return Promise.all(
      (await workspace.experts.list()).map(async (name) => {
        const body = await workspace.experts.load(name).catch(() => null);
        if (body === null) {
          return { name };
        }
        try {
          const display = expertDisplayOf(parseExpertConfig(body, name));
          return {
            name,
            description: display.displayDescription,
            displayName: display.displayName,
            profession: display.profession,
            tags: display.tags,
            quickPrompts: display.quickPrompts,
            avatar: display.avatar,
            category: display.category,
          };
        } catch {
          const description = describeAsset(body);
          return description === undefined ? { name } : { name, description };
        }
      }),
    );
  }
  const name = requiredAssetString(params, 'name');
  assertSafePathSegment(name, 'expert');
  if (method === 'expert-read') {
    const body = await workspace.experts.load(name);
    if (body === null) {
      throw new AssetControlError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的专家配置。请刷新列表后重新选择。`,
      );
    }
    return { name, body };
  }
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.experts, `${name}.json`),
    requiredAssetString(params, 'body'),
  );
  return { name };
}

export async function catalogAvatar(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
  kind: string,
  owner: string,
): Promise<{ readonly url: string } | undefined> {
  const packages = (await assetControlFacts(context).assets()).packages.filter(
    (one) => (one.manifest.kind === 'team' ? 'team' : 'expert') === kind,
  );
  const reference = params.reference;
  let id: string | undefined;
  let relative: string | undefined;
  if (
    typeof reference === 'object' &&
    reference !== null &&
    'owner' in reference &&
    reference.owner === owner &&
    'id' in reference &&
    typeof reference.id === 'string' &&
    'path' in reference &&
    typeof reference.path === 'string'
  ) {
    id = reference.id;
    relative = reference.path;
  } else if (typeof params.agent === 'string') {
    const agent = params.agent;
    const found = packages.find(
      (one) =>
        one.roster.lead.name === agent ||
        one.roster.members.some((member) => member.name === agent),
    );
    id = found?.manifest.id;
    relative =
      found?.manifest.people.get(agent)?.avatar ??
      (found?.roster.lead.name === agent ? found.manifest.avatar : undefined);
  }
  if (id === undefined || relative === undefined) {
    return undefined;
  }
  const image = await readPackageAvatar(context.process, packages, id, relative);
  return { url: `data:${image.mediaType};base64,${image.bytes}` };
}

export async function runSubagentControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const facts = assetControlFacts(context);
  if (method === 'catalog-avatar') {
    return catalogAvatar(context, params, 'expert', SUBAGENT_PLUGIN_ID);
  }
  const packages = (await facts.assets()).packages.filter((one) => one.manifest.kind === 'agent');
  if (method === 'avatar') {
    return readPackageAvatar(
      context.process,
      packages,
      requiredAssetString(params, 'id'),
      requiredAssetString(params, 'path'),
    );
  }
  const workspace = await assetWorkspace(context, params);
  if (method.startsWith('expert-')) {
    return expertAsset(workspace, method, params);
  }
  const listings = packages.map((one) => packageListing(context.process.layout.pluginsDir, one));
  if (method === 'list') {
    return { experts: listings, teams: [] };
  }
  if (method === 'remove') {
    const id = requiredAssetString(params, 'id');
    const listing = listings.find((one) => one.id === id);
    if (!listing?.removable || !listing.providerId || !facts.removePlugin) {
      throw new AssetControlError(
        'SUMMON_NOT_REMOVABLE',
        '此专家不可删除。只能删除自行安装的专家。',
      );
    }
    return { id, kind: 'expert', removed: true, ...(await facts.removePlugin(listing.providerId)) };
  }
  const sessionId = requiredAssetString(params, 'sessionId');
  if (method === 'current') {
    const current = await readSessionAssetSelection(workspace, sessionId);
    return {
      summoned:
        current.state === 'selected' && current.selection.kind === 'expert'
          ? current.selection
          : null,
    };
  }
  if (method === 'clear') {
    await applyAssetSelection(workspace, sessionId, undefined);
    facts.notifyConfiguration?.('session.assets');
    return { summoned: null };
  }
  if (method !== 'select' || params.kind !== 'expert') {
    throw new AssetControlError('INVALID_PARAMS', '请选择有效的专家操作。', { rpcCode: -32602 });
  }
  const id = requiredAssetString(params, 'id');
  if (!listings.some((one) => one.id === id)) {
    throw new AssetControlError(
      'SUMMON_NOT_FOUND',
      `未找到名为 ${id} 的专家。可选：${listings.map((one) => one.id).join('、') || '暂无可用专家'}。请重新选择。`,
    );
  }
  const selected = { kind: 'expert', id, provider: SUBAGENT_PLUGIN_ID };
  await applyAssetSelection(workspace, sessionId, selected);
  facts.notifyConfiguration?.('session.assets');
  return { summoned: selected };
}
