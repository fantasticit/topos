import type { PluginCatalogContribution } from '@topos/plugin-node-api';
import type { OwnedPluginContribution, PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';

function activeOwner(host: ToposHost, id: string): PluginRuntimeCatalogEntry {
  const owners = pluginCatalogOf(host).filter(
    (entry) =>
      (entry.state === 'active' || entry.state === 'degraded') &&
      (entry.manifest.declares.catalogs ?? []).some((catalog) => catalog.id === id),
  );
  if (owners.length !== 1) {
    throw new HostError(
      'PLUGIN_CATALOG_UNAVAILABLE',
      owners.length === 0
        ? '该插件目录当前不可用。请检查提供方插件状态后重试。'
        : '该插件目录存在多个提供方，已拒绝返回不确定的数据。',
    );
  }
  return owners[0] as PluginRuntimeCatalogEntry;
}

function catalogValue(
  record: OwnedPluginContribution | undefined,
): PluginCatalogContribution | null {
  if (record === undefined || typeof record.value !== 'object' || record.value === null) {
    return null;
  }
  const value = record.value as Readonly<Record<string, unknown>>;
  return value.api === 'topos.platform-catalog.v1' && typeof value.read === 'function'
    ? (record.value as PluginCatalogContribution)
    : null;
}

export async function readPluginSharedCatalog(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<unknown> {
  const id = requiredString(params, 'id');
  const owner = activeOwner(host, id);
  const registered = host.pluginContributions
    ?.list('catalog')
    .filter((entry) => entry.plugin.id === owner.manifest.id && entry.id === id)
    .sort((left, right) => right.plugin.generation - left.plugin.generation)[0];
  const catalog = catalogValue(registered);
  if (catalog === null) {
    throw new HostError(
      'PLUGIN_CATALOG_UNAVAILABLE',
      '该插件目录当前不可用。请重新加载提供方插件后重试。',
    );
  }
  return catalog.read(createPluginPlatformContext(host, undefined, owner.manifest.id));
}
