import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { catalogPluginPromptsOf } from '@/catalog-plugin-prompts.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

function hostOf(
  plugins: readonly { readonly id: string; readonly state?: 'active' | 'disabled' }[],
  contributions: readonly {
    readonly pluginId: string;
    readonly id: string;
    readonly value: unknown;
  }[],
): ToposHost {
  const registry = createPluginContributionRegistry();
  for (const contribution of contributions) {
    registry.register(
      { id: contribution.pluginId, version: '1.0.0', generation: 1 },
      'prompt',
      contribution.id,
      contribution.value,
    );
  }
  const host = { pluginContributions: registry } as unknown as ToposHost;
  const catalog = syntheticPluginCatalog(
    plugins.map(({ id }) => syntheticPluginManifest({ id, key: id.replaceAll(/\W/gu, '-') })),
  ).map((entry, index) => ({ ...entry, state: plugins[index]?.state ?? 'active' }));
  installPluginCatalog(host, catalog);
  return host;
}

describe('插件提示词目录投影', () => {
  it('只接纳活动插件的合法目录，并按插件与路径去重', () => {
    const host = hostOf(
      [{ id: '@fixture/active' }, { id: '@fixture/disabled', state: 'disabled' }],
      [
        { pluginId: '@fixture/active', id: 'one', value: { dir: '/fixture/one' } },
        { pluginId: '@fixture/active', id: 'duplicate', value: { dir: '/fixture/one' } },
        { pluginId: '@fixture/active', id: 'invalid-null', value: null },
        { pluginId: '@fixture/active', id: 'invalid-dir', value: { dir: 42 } },
        { pluginId: '@fixture/disabled', id: 'disabled', value: { dir: '/fixture/off' } },
      ],
    );

    expect(catalogPluginPromptsOf(host)).toEqual({
      dirs: [
        {
          dir: '/fixture/one',
          origin: { kind: 'plugin', plugin: '@fixture/active' },
        },
      ],
      flags: { 'plugin.fixture_active': true },
    });
  });

  it('能力关闭时保留目录来源但关闭对应提示词标志', () => {
    const host = hostOf(
      [{ id: '@fixture/active' }],
      [{ pluginId: '@fixture/active', id: 'one', value: { dir: '/fixture/one' } }],
    );

    expect(catalogPluginPromptsOf(host, new Set())).toEqual({
      dirs: [
        {
          dir: '/fixture/one',
          origin: { kind: 'plugin', plugin: '@fixture/active' },
        },
      ],
      flags: { 'plugin.fixture_active': false },
    });
  });

  it('标志名碰撞时两个插件都拒收，不让目录枚举顺序决定赢家', () => {
    const host = hostOf(
      [{ id: '@acme/thing' }, { id: 'acme-thing' }],
      [
        { pluginId: '@acme/thing', id: 'scoped', value: { dir: '/fixture/scoped' } },
        { pluginId: 'acme-thing', id: 'plain', value: { dir: '/fixture/plain' } },
      ],
    );

    expect(catalogPluginPromptsOf(host)).toEqual({
      dirs: [],
      flags: { 'plugin.acme_thing': false },
    });
  });
});
