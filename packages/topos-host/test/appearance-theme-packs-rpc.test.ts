import { catalogContribution } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { listAppearanceThemePacks } from '@/appearance-theme-packs-rpc.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const FIXTURE_CATALOG = 'fixture-appearance-packs';

function appearanceContribution(read: () => Promise<readonly unknown[]>) {
  return catalogContribution({ read });
}

function hostOf(
  records: readonly {
    readonly pluginId: string;
    readonly generation?: number;
    readonly contributionId?: string;
    readonly value: unknown;
  }[],
  options: {
    readonly state?: PluginRuntimeCatalogEntry['state'];
    readonly declared?: boolean;
    readonly projectionTarget?: string;
  } = {},
): ToposHost {
  const registry = createPluginContributionRegistry();
  for (const record of records) {
    registry.register(
      {
        id: record.pluginId,
        version: '1.0.0',
        generation: record.generation ?? 1,
      },
      'catalog',
      record.contributionId ?? FIXTURE_CATALOG,
      record.value,
    );
  }
  const manifests = [...new Set(records.map((record) => record.pluginId))].map((pluginId) =>
    syntheticPluginManifest({ id: pluginId, key: `${pluginId}-fixture` }),
  );
  const catalog = syntheticPluginCatalog(manifests).map((base) => ({
    ...base,
    state: options.state ?? 'active',
    manifest: {
      ...base.manifest,
      declares: {
        ...base.manifest.declares,
        catalogs:
          options.declared === false
            ? []
            : [
                {
                  id: FIXTURE_CATALOG,
                  projectionTarget: options.projectionTarget ?? 'appearance.theme-packs',
                },
              ],
      },
    },
  })) as readonly PluginRuntimeCatalogEntry[];
  const host = {
    pluginContributions: registry,
    process: { home: '/fixture-home' },
  } as unknown as ToposHost;
  installPluginCatalog(host, catalog);
  return host;
}

describe('外观主题包标准提供方', () => {
  it('只调用活动、已声明且标识匹配的提供方', async () => {
    const ignored = vi.fn(async () => [{ id: 'ignored' }]);
    for (const host of [
      hostOf([
        {
          pluginId: '@fixture/appearance',
          contributionId: 'another-catalog',
          value: appearanceContribution(ignored),
        },
      ]),
      hostOf(
        [
          {
            pluginId: '@fixture/appearance',
            value: appearanceContribution(ignored),
          },
        ],
        { state: 'disabled' },
      ),
      hostOf(
        [
          {
            pluginId: '@fixture/appearance',
            value: appearanceContribution(ignored),
          },
        ],
        { declared: false },
      ),
      hostOf(
        [
          {
            pluginId: '@fixture/appearance',
            value: appearanceContribution(ignored),
          },
        ],
        { projectionTarget: 'fixture.other' },
      ),
    ]) {
      await expect(listAppearanceThemePacks(host)).resolves.toEqual([]);
    }
    expect(ignored).not.toHaveBeenCalled();
  });

  it('拒绝静态声明投影后注册的无效提供方与返回值', async () => {
    await expect(
      listAppearanceThemePacks(hostOf([{ pluginId: '@fixture/appearance', value: null }])),
    ).rejects.toMatchObject({ code: 'APPEARANCE_PROVIDER_INVALID' });

    await expect(
      listAppearanceThemePacks(
        hostOf([{ pluginId: '@fixture/appearance', value: { methods: [] } }]),
      ),
    ).rejects.toMatchObject({ code: 'APPEARANCE_PROVIDER_INVALID' });

    await expect(
      listAppearanceThemePacks(
        hostOf([
          {
            pluginId: '@fixture/appearance',
            value: catalogContribution({ read: async () => ({ invalid: true }) }),
          },
        ]),
      ),
    ).rejects.toMatchObject({ code: 'APPEARANCE_PROVIDER_INVALID' });
  });

  it('同一插件只调用最新一代提供方', async () => {
    const oldHandle = vi.fn(async () => [{ id: 'old' }]);
    const newHandle = vi.fn(async () => [{ id: 'new' }]);
    const host = hostOf([
      {
        pluginId: '@fixture/appearance',
        generation: 1,
        value: appearanceContribution(oldHandle),
      },
      {
        pluginId: '@fixture/appearance',
        generation: 2,
        value: appearanceContribution(newHandle),
      },
    ]);

    await expect(listAppearanceThemePacks(host)).resolves.toEqual([{ id: 'new' }]);
    expect(oldHandle).not.toHaveBeenCalled();
    expect(newHandle).toHaveBeenCalledOnce();
  });

  it('同一投影目标聚合多个插件各自静态声明的目录', async () => {
    const host = hostOf([
      {
        pluginId: '@fixture/appearance-a',
        value: appearanceContribution(async () => [{ id: 'a' }]),
      },
      {
        pluginId: '@fixture/appearance-b',
        value: appearanceContribution(async () => [{ id: 'b' }]),
      },
    ]);

    await expect(listAppearanceThemePacks(host)).resolves.toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});
