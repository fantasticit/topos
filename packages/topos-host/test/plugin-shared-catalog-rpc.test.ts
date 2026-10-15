import { catalogContribution } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';

import { withHost } from './support.js';

function catalogOf(state: PluginRuntimeCatalogEntry['state'] = 'active') {
  return [
    {
      manifest: {
        id: '@fixture/catalog-owner',
        version: '1.0.0',
        protocol: { major: 1, minor: 6 },
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'catalog-owner',
          title: '目录贡献夹具',
          description: '验证通用插件目录读取。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          catalogs: [{ id: 'fixture-records' }],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
      source: 'bundled' as const,
      nativeCapabilities: [],
      packageRoot: '/fixture/catalog-owner',
      digest: 'sha256:fixture',
      state,
    },
  ];
}

const request = {
  jsonrpc: '2.0' as const,
  id: 1,
  method: 'plugin.catalog.read',
  params: { id: 'fixture-records' },
};

describe('plugin.catalog.read', () => {
  it('只调用活动且已声明该标识的目录贡献', async () => {
    const registry = createPluginContributionRegistry();
    const read = vi.fn(async (context) => ({ home: context.home, connections: [] }));
    registry.register(
      { id: '@fixture/catalog-owner', version: '1.0.0', generation: 1 },
      'catalog',
      'fixture-records',
      catalogContribution({ read }),
    );

    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, request);
        expect(reply).toMatchObject({ result: { connections: [] } });
        expect(read).toHaveBeenCalledTimes(1);
      },
      { pluginCatalog: catalogOf(), pluginContributions: registry },
    );
  });

  it('缺少贡献、插件停用或多个所有者时拒绝读取', async () => {
    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request)).toMatchObject({
          error: { data: { code: 'PLUGIN_CATALOG_UNAVAILABLE' } },
        });
      },
      { pluginCatalog: catalogOf() },
    );

    const disabled = createPluginContributionRegistry();
    disabled.register(
      { id: '@fixture/catalog-owner', version: '1.0.0', generation: 1 },
      'catalog',
      'fixture-records',
      catalogContribution({ read: async () => ({}) }),
    );
    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request)).toMatchObject({
          error: { data: { code: 'PLUGIN_CATALOG_UNAVAILABLE' } },
        });
      },
      { pluginCatalog: catalogOf('disabled'), pluginContributions: disabled },
    );

    const first = catalogOf()[0];
    if (first === undefined) {
      throw new Error('目录夹具缺失。');
    }
    const duplicate = {
      ...first,
      manifest: {
        ...first.manifest,
        id: '@fixture/other-catalog-owner',
        capability: { ...first.manifest.capability, key: 'other-catalog-owner' },
      },
      packageRoot: '/fixture/other-catalog-owner',
      digest: 'sha256:other-fixture',
    };
    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request)).toMatchObject({
          error: { data: { code: 'PLUGIN_CATALOG_UNAVAILABLE' } },
        });
      },
      { pluginCatalog: [first, duplicate], pluginContributions: disabled },
    );
  });
});
