import type { PluginCatalogContribution } from '@topos/plugin-node-api';
import type { OwnedPluginContribution, PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';

function callable(entry: PluginRuntimeCatalogEntry | undefined): boolean {
  return entry?.state === 'active' || entry?.state === 'degraded';
}

function providerOf(record: OwnedPluginContribution): PluginCatalogContribution | undefined {
  if (typeof record.value !== 'object' || record.value === null) {
    return undefined;
  }
  const value = record.value as Partial<PluginCatalogContribution>;
  return value.api === 'topos.platform-catalog.v1' && typeof value.read === 'function'
    ? (value as PluginCatalogContribution)
    : undefined;
}

function latestProviders(
  host: ToposHost,
  projectionTarget: string,
): readonly OwnedPluginContribution[] {
  const catalog = new Map(pluginCatalogOf(host).map((entry) => [entry.manifest.id, entry]));
  const latest = new Map<string, OwnedPluginContribution>();
  for (const record of host.pluginContributions?.list('catalog') ?? []) {
    const entry = catalog.get(record.plugin.id);
    const declared = entry?.manifest.declares.catalogs?.find(
      (candidate) => candidate.id === record.id,
    );
    if (!callable(entry) || declared?.projectionTarget !== projectionTarget) {
      continue;
    }
    const key = `${record.plugin.id}\0${record.id}`;
    const previous = latest.get(key);
    if (previous === undefined || previous.plugin.generation < record.plugin.generation) {
      latest.set(key, record);
    }
  }
  return [...latest.values()].sort((left, right) =>
    `${left.plugin.id}\0${left.id}`.localeCompare(`${right.plugin.id}\0${right.id}`),
  );
}

/** 聚合当前启用的标准外观提供方；空插件目录是合法的空清单。 */
export async function listAppearanceThemePacks(
  host: ToposHost,
  projectionTarget = 'appearance.theme-packs',
): Promise<readonly unknown[]> {
  const packs: unknown[] = [];
  for (const record of latestProviders(host, projectionTarget)) {
    const provider = providerOf(record);
    if (provider === undefined) {
      throw new HostError(
        'APPEARANCE_PROVIDER_INVALID',
        '外观主题提供方当前不可用。请重新加载插件后重试。',
      );
    }
    const result = await provider.read(
      createPluginPlatformContext(host, undefined, record.plugin.id),
    );
    if (!Array.isArray(result)) {
      throw new HostError(
        'APPEARANCE_PROVIDER_INVALID',
        '外观主题提供方返回了无效数据。请重新加载插件后重试。',
      );
    }
    packs.push(...result);
  }
  return Object.freeze(packs);
}
