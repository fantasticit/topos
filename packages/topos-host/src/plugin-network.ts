import type { PluginIdentity } from '@topos/plugin-node-api';
import {
  createPluginNetwork,
  createPluginSecrets,
  networkHost,
  networkGrantKey,
  readNetworkGrants,
} from '@topos/plugin-node-api/node';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { assertPluginSurfaceControlSession } from './plugin-surface.js';
import { requiredString } from './json-rpc.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export function pluginExternalPorts(
  host: ToposHost,
  owner: string | PluginIdentity | undefined,
  signal?: AbortSignal,
) {
  const id = typeof owner === 'string' ? owner : owner?.id;
  const manifest =
    owner !== undefined && typeof owner !== 'string'
      ? host.pluginContributions?.manifestOf(owner)
      : pluginCatalogOf(host).find((entry) => entry.manifest.id === id)?.manifest;
  return {
    network: createPluginNetwork({
      hosts: manifest?.network?.hosts,
      signal,
      authorizedHosts: () =>
        id === undefined
          ? Promise.resolve([])
          : readNetworkGrants(host.process.docs, host.userId, id),
    }),
    secrets: createPluginSecrets(host.userId, id ?? '', undefined, signal),
  };
}
/** 只接受经平台界面确认的授权；身份由界面会话绑定，不接受插件传入任意 owner。 */
export async function authorizePluginNetwork(host: ToposHost, params: Record<string, unknown>) {
  const owner = requiredString(params, 'pluginId');
  assertPluginSurfaceControlSession(host, requiredString(params, 'surfaceSession'), owner);
  const domain = networkHost(requiredString(params, 'host'));
  if (params.approved !== true) {
    throw new HostError(
      'NETWORK_AUTHORIZATION_REQUIRED',
      '尚未确认网络授权。请重新添加来源并确认允许访问。',
    );
  }
  const manifest = pluginCatalogOf(host).find((entry) => entry.manifest.id === owner)?.manifest;
  if (manifest?.network === undefined) {
    throw new HostError('NETWORK_UNDECLARED', '插件未声明网络能力。请更新插件后重试。');
  }
  const key = networkGrantKey(host.userId, owner);
  const update = async () => {
    const next = [
      ...new Set([...(await readNetworkGrants(host.process.docs, host.userId, owner)), domain]),
    ];
    await host.process.docs.write(key, JSON.stringify(next));
  };
  if (host.process.docs.runExclusive === undefined) {
    throw new HostError(
      'NETWORK_GRANT_UNAVAILABLE',
      '授权存储不支持安全写入。请更换本机存储后重试。',
    );
  }
  await host.process.docs.runExclusive(key, update);
  return { authorized: true };
}
