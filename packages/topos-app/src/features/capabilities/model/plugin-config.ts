/**
 * 插件配置二级页的入口判据（topos-plugin-config-subpage 裁决 1、2、6）：**只看声明**。
 *
 * 一个插件有配置入口，当且仅当它声明了非诊断 settings 界面，或其能力块带模型槽。
 * 分组只决定入口层级，不能让插件详情丢失同一份设置。这里不出现任何插件的 id 或名字。
 */
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

import type { PluginCatalogRow, PluginCatalogSurface } from './plugin-catalog.js';

export const PLUGIN_CONFIG_HANDLE_PREFIX = 'platform-route:plugin-config:';

type ModelSlots = NonNullable<CapabilityRow['models']>;

export interface PluginConfigEntry {
  readonly pluginId: string;
  /** 面包屑与按钮上的插件名，取自目录（目录没有时取能力块）。 */
  readonly title: string;
  /** 插件自己的配置界面；没有声明则为 `null`（只剩平台的「模型」一节）。 */
  readonly settings: PluginCatalogSurface | null;
  /** 同一插件的其他公开设置界面，按清单顺序保留。 */
  readonly additionalSettings?: readonly PluginCatalogSurface[];
  /** 模型槽；没有则空数组。 */
  readonly models: ModelSlots;
  /** 能力块（带当前指派）；只有在有模型槽时才有意义。 */
  readonly capability: CapabilityRow | null;
  /** 插件此刻在运行：runtime 生命周期的配置界面要求它处于启用态。 */
  readonly active: boolean;
}

/** 首个非诊断设置界面；其余界面由 additionalSettings 保留。 */
export function pluginSettingsSurfaceOf(plugin: PluginCatalogRow): PluginCatalogSurface | null {
  return (
    plugin.surfaces.find(
      (surface) => surface.slot === 'settings' && surface.settingsPlacement !== 'diagnostics',
    ) ?? null
  );
}

function entryOf(
  pluginId: string,
  plugin: PluginCatalogRow | undefined,
  capability: CapabilityRow | undefined,
): PluginConfigEntry | null {
  const settings = plugin === undefined ? null : pluginSettingsSurfaceOf(plugin);
  const models = capability?.models ?? [];
  if (settings === null && models.length === 0) {
    return null;
  }
  const catalogActive =
    plugin === undefined || plugin.state === 'active' || plugin.state === 'degraded';
  return {
    pluginId,
    title: plugin?.capability.title ?? capability?.title ?? '未命名插件',
    settings,
    additionalSettings:
      plugin?.surfaces.filter(
        (surface) =>
          surface.slot === 'settings' &&
          surface.settingsPlacement !== 'diagnostics' &&
          surface.id !== settings?.id,
      ) ?? [],
    models,
    capability: capability ?? null,
    active: catalogActive && (capability?.enabled ?? true),
  };
}

/** 目录与能力表的并集里，每个有配置入口的插件一项；顺序先目录、后只在能力表里出现的。 */
export function pluginConfigEntries(
  catalog: readonly PluginCatalogRow[],
  capabilities: readonly CapabilityRow[],
): readonly PluginConfigEntry[] {
  const byPackage = new Map(capabilities.map((one) => [one.packageName, one]));
  const fromCatalog = catalog.flatMap((plugin) => {
    const entry = entryOf(plugin.id, plugin, byPackage.get(plugin.id));
    return entry === null ? [] : [entry];
  });
  const known = new Set(catalog.map((plugin) => plugin.id));
  const capabilityOnly = capabilities
    .filter((one) => !known.has(one.packageName))
    .flatMap((one) => {
      const entry = entryOf(one.packageName, undefined, one);
      return entry === null ? [] : [entry];
    });
  return [...fromCatalog, ...capabilityOnly];
}

export function pluginConfigHandle(pluginId: string): string {
  return `${PLUGIN_CONFIG_HANDLE_PREFIX}${pluginId}`;
}

/**
 * 配置句柄落到设置壳哪一格：插件的设置界面声明了 `settingsPlacement: 'pane'` 时就是那一格
 * （`plugin:<插件 id>:<界面 id>`，模型组的格以带返回的单页形态出现）；否则交回 `null`，仍进插件
 * 配置页。只看清单的放置字段，不认识任何插件。
 */
export function pluginConfigPaneOf(
  handle: string,
  entries: readonly PluginConfigEntry[],
): `plugin:${string}` | null {
  const pluginId = pluginConfigIdOf(handle);
  const settings = entries.find((entry) => entry.pluginId === pluginId)?.settings;
  return pluginId !== null && settings?.settingsPlacement === 'pane'
    ? `plugin:${pluginId}:${settings.id}`
    : null;
}

export function pluginConfigIdOf(handle: string): string | null {
  return handle.startsWith(PLUGIN_CONFIG_HANDLE_PREFIX) &&
    handle.length > PLUGIN_CONFIG_HANDLE_PREFIX.length
    ? handle.slice(PLUGIN_CONFIG_HANDLE_PREFIX.length)
    : null;
}

/**
 * 交给插件界面的 `navigation.targets` 里属于配置页的那几项。键优先取插件自己的 settings 界面 id
 * （插件一直按「自己的界面 id」取跳转目标，迁槽后不必改一个字），仅有模型槽的用 `plugin-config:<插件 id>`。
 */
export function pluginConfigTargets(
  entries: readonly PluginConfigEntry[],
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    entries.flatMap((entry) => [
      [entry.settings?.id ?? `plugin-config:${entry.pluginId}`, pluginConfigHandle(entry.pluginId)],
      ...(entry.additionalSettings ?? []).map((surface) => [
        surface.id,
        pluginConfigHandle(entry.pluginId),
      ]),
    ]),
  );
}

/** 连接入口与设置使用同一份公开配置声明；多目标由用户选择。 */
export function pluginConnectionConfigurations(
  plugin: PluginCatalogRow | undefined,
  entries: readonly PluginConfigEntry[],
): readonly PluginConfigEntry[] {
  return plugin === undefined
    ? []
    : entries.filter(
        (entry) => entry.pluginId === plugin.id || plugin.dependencies?.includes(entry.pluginId),
      );
}
