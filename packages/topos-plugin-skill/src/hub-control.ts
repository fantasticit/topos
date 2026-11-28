import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { libraryAccess, type LibraryAccess } from './library-storage.js';
import { hubSecret, hubSource, readHubSources, saveHubSources } from './hub-sources.js';
import { hubAdapter } from './hub-adapter.js';
import { hubFailure } from './hub-http.js';
import { previewHubSkill } from './hub-preview.js';
import { installHubSkill, listHubInstalled, uninstallHubSkill } from './hub-install.js';

export const HUB_METHODS = [
  'skill.hub.categories',
  'skill.hub.sources',
  'skill.hub.sources.save',
  'skill.hub.secret',
  'skill.hub.list',
  'skill.hub.detail',
  'skill.hub.versions',
  'skill.hub.preview',
  'skill.hub.install',
  'skill.hub.installed',
  'skill.hub.uninstall',
  'skill.hub.test',
] as const;
export async function handleHubControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) {
  const access = libraryAccess(context);
  if (method === 'skill.hub.sources') {
    return sourcesReply(access);
  }
  if (method === 'skill.hub.sources.save') {
    return saveHubSources(access, params);
  }
  if (method === 'skill.hub.secret') {
    return hubSecret(access, params);
  }
  if (method === 'skill.hub.preview') {
    try {
      return await previewHubSkill(access, params);
    } catch (error) {
      const failure = hubFailure(error);
      if (failure.code.startsWith('NETWORK_')) {
        return { error: failure };
      }
      throw error;
    }
  }
  if (method === 'skill.hub.install') {
    return installHubSkill(access, params);
  }
  if (method === 'skill.hub.installed') {
    return listHubInstalled(access, params);
  }
  if (method === 'skill.hub.uninstall') {
    return uninstallHubSkill(access, params);
  }
  return handleRemote(access, method, params);
}
async function handleRemote(
  access: LibraryAccess,
  method: string,
  params: Record<string, unknown>,
) {
  const context = access.context;
  const source = await hubSource(access, requiredString(params, 'sourceId'));
  const adapter = hubAdapter(context, source);
  if (method === 'skill.hub.categories') {
    return { categories: await adapter.categories() };
  }
  if (method === 'skill.hub.detail') {
    return adapter.detail(
      requiredString(params, 'slug'),
      typeof params.owner === 'string' ? params.owner : undefined,
    );
  }
  if (method === 'skill.hub.versions') {
    return {
      versions: await adapter.versions(
        requiredString(params, 'slug'),
        typeof params.owner === 'string' ? params.owner : undefined,
      ),
    };
  }
  if (method === 'skill.hub.list' || method === 'skill.hub.test') {
    try {
      return await adapter.list({
        ...(typeof params.query === 'string' ? { query: params.query } : {}),
        ...(typeof params.category === 'string' ? { category: params.category } : {}),
        ...(typeof params.sort === 'string' ? { sort: params.sort } : {}),
        ...(typeof params.page === 'string' ? { page: params.page } : {}),
      });
    } catch (error) {
      if (context.signal?.aborted) {
        throw error;
      }
      return { items: [], next: null, error: hubFailure(error) };
    }
  }
  throw new ControlError('UNKNOWN_METHOD', '该技能源操作不可用。请更新应用后重试。');
}

async function sourcesReply(access: LibraryAccess) {
  let secretsAvailable = false;
  let secretsReason = '当前宿主未提供系统凭证存储。可继续使用匿名来源。';
  try {
    if (access.context.secrets) {
      await access.context.secrets.get('hub-availability');
      secretsAvailable = true;
    }
  } catch (error) {
    secretsReason = hubFailure(error).message;
  }
  return {
    ...(await readHubSources(access)),
    secretsAvailable,
    secretsReason: secretsAvailable ? undefined : secretsReason,
  };
}
