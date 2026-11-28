import { expect, it, vi } from 'vitest';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { withModelHost } from '@/../test/model-test-support.js';
const controls = {
  detect: 'fixture.detect',
  listModels: 'fixture.models',
  pullModel: 'fixture.pull',
  status: 'fixture.status',
  cancel: 'fixture.cancel',
};
function fixture() {
  let connected = true;
  let legacy = false;
  let listingFailed = false;
  let withdrawn = false;
  const manifest = parseToposPluginManifest(
    JSON.stringify({
      name: '@fixture/provider-owner',
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.8',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'fixture-provider',
          title: '示例能力',
          description: '用于供应商验收',
          defaultEnabled: true,
          dependencies: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: Object.values(controls),
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          internalTerms: [],
          modelProviders: [
            {
              kind: 'sample',
              displayName: '示例供应商',
              icon: 'box',
              local: true,
              defaultBaseUrl: 'http://127.0.0.1:1234',
              controls,
            },
          ],
        },
      },
    }),
  );
  const catalog: PluginRuntimeCatalogEntry[] = [
    {
      manifest,
      source: 'bundled',
      nativeCapabilities: [],
      packageRoot: '/fixture/provider-owner',
      digest: 'sha256:fixture',
      state: 'active',
    },
  ];
  const registry = createPluginContributionRegistry();
  const handle = vi.fn(async (_context, method: string) => {
    if (method === controls.detect) {
      return {
        connected,
        baseUrl: 'http://127.0.0.1:1234',
        transportBaseUrl: 'http://127.0.0.1:1234/v1',
        legacyBaseUrls: legacy ? ['http://localhost:1234'] : [],
      };
    }
    if (method === controls.listModels) {
      if (listingFailed) {
        throw new Error('目录读取失败');
      }
      return withdrawn ? [] : [{ id: 'real-model', purpose: 'chat' }];
    }
    return {
      operationId: 'operation',
      phase: method === controls.cancel ? 'cancelled' : 'pulling',
      progress: { completed: 5, total: 10 },
    };
  });
  const contribution = controlContribution(Object.values(controls), handle);
  for (const method of Object.values(controls)) {
    registry.register(
      { id: manifest.id, version: manifest.version, generation: 1 },
      'control',
      method,
      contribution,
    );
  }
  return {
    catalog,
    registry,
    handle,
    failDetection() {
      connected = false;
    },
    legacy() {
      legacy = true;
    },
    withdrawModels() {
      withdrawn = true;
    },
    failListing() {
      listingFailed = true;
    },
  };
}
async function rpc(host: Parameters<typeof dispatchControl>[0], method: string, params = {}) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}
it('探测失败、目录失败与原子写失败均不留下半个供应商', async () => {
  for (const failure of ['detect', 'listing', 'write']) {
    const f = fixture();
    await withModelHost(
      async (host) => {
        installPluginCatalog(host, f.catalog);
        const before = await readModelDoc(host.process.docs);
        if (failure === 'detect') {
          f.failDetection();
        }
        if (failure === 'listing') {
          f.failListing();
        }
        if (failure === 'write') {
          vi.spyOn(host.process.docs, 'write').mockRejectedValueOnce(new Error('磁盘不可写'));
        }
        await expect(
          rpc(host, 'model.provider.add', { kind: 'sample', baseUrl: 'http://127.0.0.1:1234' }),
        ).rejects.toThrow();
        expect(await readModelDoc(host.process.docs)).toEqual(before);
      },
      { pluginContributions: f.registry },
    );
  }
});
it('真实入口添加、刷新与取消，并在停用或卸载时保留配置且撤销可用性', async () => {
  const f = fixture();
  await withModelHost(
    async (host) => {
      installPluginCatalog(host, f.catalog);
      const added = await rpc(host, 'model.provider.add', {
        kind: 'sample',
        baseUrl: 'http://localhost:1234/',
      });
      const first = await readModelDoc(host.process.docs);
      expect(first.channels).toHaveLength(1);
      expect(first.profiles).toHaveLength(1);
      expect(await rpc(host, 'model.list')).toMatchObject({
        profiles: [{ available: true, purpose: 'chat' }],
      });
      expect(first.channels[0]?.provider).toMatchObject({
        kind: 'sample',
        baseUrl: 'http://127.0.0.1:1234',
      });
      await rpc(host, 'model.presentation.update', {
        expectedRevision: 0,
        hiddenProfileIds: [first.profiles[0]!.id],
      });
      await rpc(host, 'model.provider.refresh', { channelId: added.id });
      expect((await readModelDoc(host.process.docs)).profiles).toEqual(first.profiles);
      expect(await rpc(host, 'model.presentation.get')).toMatchObject({
        hiddenProfileIds: [first.profiles[0]!.id],
      });
      expect(
        await rpc(host, 'model.provider.pull', { channelId: added.id, model: 'real-model' }),
      ).toMatchObject({ progress: { completed: 5, total: 10 } });
      expect(
        await rpc(host, 'model.provider.stop', { channelId: added.id, operationId: 'operation' }),
      ).toMatchObject({ phase: 'cancelled' });
      f.withdrawModels();
      await rpc(host, 'model.provider.refresh', { channelId: added.id });
      expect(await rpc(host, 'model.list')).toMatchObject({ profiles: [{ available: false }] });
      for (const catalog of [[{ ...f.catalog[0]!, state: 'disabled' as const }], []]) {
        installPluginCatalog(host, catalog);
        const listed = await rpc(host, 'model.list');
        expect(listed).toMatchObject({
          channels: [{ providerAvailable: false }],
          profiles: [{ available: false }],
        });
        await expect(
          rpc(host, 'model.provider.refresh', { channelId: added.id }),
        ).rejects.toThrow();
        expect((await readModelDoc(host.process.docs)).profiles).toEqual(first.profiles);
      }
      const removal = await rpc(host, 'model.removal.preview', { kind: 'channel', id: added.id });
      await rpc(host, 'model.removal.confirm', {
        kind: 'channel',
        id: added.id,
        confirmation: removal.confirmation,
      });
      expect(await rpc(host, 'model.list')).toMatchObject({ channels: [], profiles: [] });
    },
    { pluginContributions: f.registry },
  );
});
it('旧地址与已有渠道离线迁移，保留默认模型；重复检测及删除后不复活', async () => {
  const f = fixture();
  f.legacy();
  f.failDetection();
  await withModelHost(
    async (host) => {
      installPluginCatalog(host, f.catalog);
      await rpc(host, 'model.channel.upsert', {
        id: 'old',
        displayName: '已配置服务',
        providerId: 'sample',
        protocol: 'openai-compatible',
        baseUrl: 'http://localhost:1234/v1',
        auth: 'none',
      });
      await rpc(host, 'model.profile.create-many', {
        profiles: [
          {
            channelId: 'old',
            displayName: '已选模型',
            remoteModelId: 'selected',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
          },
        ],
        defaultProfileIndex: 0,
      });
      const before = await readModelDoc(host.process.docs);
      for (let i = 0; i < 2; i++) {
        await rpc(host, 'model.provider.probe', {
          kind: 'sample',
          baseUrl: 'http://127.0.0.1:1234',
        });
      }
      const migrated = await readModelDoc(host.process.docs);
      expect(migrated.currentId).toBe(before.currentId);
      expect(migrated.profiles).toEqual(before.profiles);
      expect(migrated.channels).toHaveLength(1);
      expect(migrated.providerMigrations).toHaveLength(1);
      await rpc(host, 'model.channel.remove', { channelId: 'old' });
      await rpc(host, 'model.provider.probe', {
        kind: 'sample',
        baseUrl: 'http://127.0.0.1:1234',
      });
      expect((await readModelDoc(host.process.docs)).channels).toEqual([]);
    },
    { pluginContributions: f.registry },
  );
});
