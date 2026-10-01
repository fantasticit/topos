import { PLUGIN_APPEARANCE_THEME_PACKS_METHOD, controlContribution } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { listAppearanceThemePacks } from '@/appearance-theme-packs-rpc.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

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
  } = {},
): ToposHost {
  const pluginId = '@fixture/appearance';
  const registry = createPluginContributionRegistry();
  for (const record of records) {
    registry.register(
      {
        id: record.pluginId,
        version: '1.0.0',
        generation: record.generation ?? 1,
      },
      'control',
      record.contributionId ?? PLUGIN_APPEARANCE_THEME_PACKS_METHOD,
      record.value,
    );
  }
  const manifest = syntheticPluginManifest({ id: pluginId, key: 'appearance-fixture' });
  const [base] = syntheticPluginCatalog([manifest]);
  const catalog = [
    {
      ...base,
      state: options.state ?? 'active',
      manifest: {
        ...base?.manifest,
        declares: {
          ...base?.manifest.declares,
          controls: options.declared === false ? [] : [PLUGIN_APPEARANCE_THEME_PACKS_METHOD],
        },
      },
    },
  ] as readonly PluginRuntimeCatalogEntry[];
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
          contributionId: 'another.method',
          value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], ignored),
        },
      ]),
      hostOf(
        [
          {
            pluginId: '@fixture/appearance',
            value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], ignored),
          },
        ],
        { state: 'disabled' },
      ),
      hostOf(
        [
          {
            pluginId: '@fixture/appearance',
            value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], ignored),
          },
        ],
        { declared: false },
      ),
    ]) {
      await expect(listAppearanceThemePacks(host)).resolves.toEqual([]);
    }
    expect(ignored).not.toHaveBeenCalled();
  });

  it('拒绝形状不合法的提供方与返回值', async () => {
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
            value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], async () => ({
              invalid: true,
            })),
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
        value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], oldHandle),
      },
      {
        pluginId: '@fixture/appearance',
        generation: 2,
        value: controlContribution([PLUGIN_APPEARANCE_THEME_PACKS_METHOD], newHandle),
      },
    ]);

    await expect(listAppearanceThemePacks(host)).resolves.toEqual([{ id: 'new' }]);
    expect(oldHandle).not.toHaveBeenCalled();
    expect(newHandle).toHaveBeenCalledOnce();
  });
});
