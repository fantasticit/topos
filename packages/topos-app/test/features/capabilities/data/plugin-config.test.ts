import { describe, expect, it } from 'vitest';

import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import {
  pluginConfigEntries,
  pluginConfigHandle,
  pluginConfigIdOf,
  pluginConfigTargets,
} from '@/features/capabilities/data/plugin-config.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

function surface(
  pluginId: string,
  id: string,
  extra: Partial<PluginCatalogSurface>,
): PluginCatalogSurface {
  return {
    pluginId,
    pluginState: 'active',
    id,
    title: id,
    icon: 'gear',
    slot: 'settings',
    layout: 'page',
    lifecycle: 'runtime',
    ...extra,
  };
}

function row(
  id: string,
  surfaces: readonly PluginCatalogSurface[],
  state: PluginCatalogRow['state'] = 'active',
): PluginCatalogRow {
  return {
    id,
    version: '1.0.0',
    digest: 'd',
    source: 'bundled',
    state,
    capability: { title: `标题-${id}`, description: '说明', icon: null },
    surfaces,
  };
}

function capability(packageName: string, withModels: boolean): CapabilityRow {
  return {
    id: packageName,
    packageName,
    title: `能力-${packageName}`,
    enabled: true,
    selfEnabled: true,
    ...(withModels
      ? { models: [{ key: 'k', label: 'L', requirements: { anyOf: [] }, profileId: null }] }
      : {}),
  } as CapabilityRow;
}

describe('插件配置入口的判据', () => {
  const catalog = [
    row('a', [surface('a', 'a-settings', {})]),
    row('b', [surface('b', 'b-settings', { settingsPlacement: 'plugin' })]),
    row('c', [surface('c', 'c-pane', { settingsPlacement: 'pane' })]),
    row('d', [surface('d', 'd-route', { slot: 'route' })]),
    row('e', []),
  ];

  it('只有声明了 plugin 放置（含缺省）的 settings surface，或带模型槽的插件才有入口', () => {
    const entries = pluginConfigEntries(catalog, [capability('e', false), capability('g', true)]);
    expect(entries.map((one) => one.pluginId)).toEqual(['a', 'b', 'g']);
  });

  it('仅模型槽的插件：有入口、没有 settings surface', () => {
    const [entry] = pluginConfigEntries([row('g', [])], [capability('g', true)]);
    expect(entry).toMatchObject({ pluginId: 'g', settings: null });
    expect(entry?.models).toHaveLength(1);
  });

  it('两者皆有：settings 与模型槽同在一个入口，标题取目录', () => {
    const [entry] = pluginConfigEntries(
      [row('a', [surface('a', 'a-settings', {})])],
      [capability('a', true)],
    );
    expect(entry?.settings?.id).toBe('a-settings');
    expect(entry?.models).toHaveLength(1);
    expect(entry?.title).toBe('标题-a');
  });

  it('未启用的插件有入口但 active 为 false', () => {
    const [entry] = pluginConfigEntries([row('a', [surface('a', 's', {})], 'disabled')], []);
    expect(entry?.active).toBe(false);
  });
});

describe('导航句柄', () => {
  it('句柄与插件 id 互逆；别的句柄读不出', () => {
    expect(pluginConfigIdOf(pluginConfigHandle('x.y'))).toBe('x.y');
    expect(pluginConfigIdOf('platform-route:workspaces')).toBeNull();
    expect(pluginConfigIdOf('plugin-route:a:b')).toBeNull();
  });

  it('targets 以 settings surface 的 id 为键（兼容插件按自己的界面 id 取），仅模型槽的用插件 id 派生键', () => {
    const entries = pluginConfigEntries(
      [row('a', [surface('a', 'a-settings', {})]), row('g', [])],
      [capability('g', true)],
    );
    expect(pluginConfigTargets(entries)).toEqual({
      'a-settings': pluginConfigHandle('a'),
      'plugin-config:g': pluginConfigHandle('g'),
    });
  });
});
