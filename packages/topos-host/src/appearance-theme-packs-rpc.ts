import type { PluginRuntimeCatalogEntry, OwnedPluginContribution } from '@topos/plugin-runtime';
import {
  PLUGIN_APPEARANCE_THEME_PACKS_METHOD,
  type PluginControlContribution,
} from '@topos/plugin-node-api';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { createPluginClientAppearanceAccess } from './plugin-client-appearance.js';

function callable(entry: PluginRuntimeCatalogEntry | undefined): boolean {
  return entry?.state === 'active' || entry?.state === 'degraded';
}

function providerOf(record: OwnedPluginContribution): PluginControlContribution | undefined {
  if (typeof record.value !== 'object' || record.value === null) {
    return undefined;
  }
  const value = record.value as Partial<PluginControlContribution>;
  return value.api === 'topos.platform-control.v1' &&
    Array.isArray(value.methods) &&
    value.methods.includes(PLUGIN_APPEARANCE_THEME_PACKS_METHOD) &&
    typeof value.handle === 'function'
    ? (value as PluginControlContribution)
    : undefined;
}

function latestProviders(host: ToposHost): readonly OwnedPluginContribution[] {
  const catalog = new Map(pluginCatalogOf(host).map((entry) => [entry.manifest.id, entry]));
  const latest = new Map<string, OwnedPluginContribution>();
  for (const record of host.pluginContributions?.list('control') ?? []) {
    const entry = catalog.get(record.plugin.id);
    if (
      record.id !== PLUGIN_APPEARANCE_THEME_PACKS_METHOD ||
      !callable(entry) ||
      !entry?.manifest.declares.controls.includes(PLUGIN_APPEARANCE_THEME_PACKS_METHOD)
    ) {
      continue;
    }
    const previous = latest.get(record.plugin.id);
    if (previous === undefined || previous.plugin.generation < record.plugin.generation) {
      latest.set(record.plugin.id, record);
    }
  }
  return [...latest.values()].sort((left, right) => left.plugin.id.localeCompare(right.plugin.id));
}

/** 聚合当前启用的标准外观提供方；空插件目录是合法的空清单。 */
export async function listAppearanceThemePacks(host: ToposHost): Promise<readonly unknown[]> {
  const packs: unknown[] = [];
  for (const record of latestProviders(host)) {
    const provider = providerOf(record);
    if (provider === undefined) {
      throw new HostError(
        'APPEARANCE_PROVIDER_INVALID',
        '外观主题提供方当前不可用。请重新加载插件后重试。',
      );
    }
    const result = await provider.handle(
      {
        home: host.process.home,
        clientAppearance: createPluginClientAppearanceAccess(host),
      },
      PLUGIN_APPEARANCE_THEME_PACKS_METHOD,
      {},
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
