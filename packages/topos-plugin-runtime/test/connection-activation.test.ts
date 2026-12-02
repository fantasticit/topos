import { expect, it } from 'vitest';
import {
  parseToposPluginManifest,
  defineConnection,
  CONNECTION_CONTRIBUTION_KIND,
  CONNECTION_CONTRIBUTION_ID,
} from '@topos/plugin-contract';
import { activatePlugin, createPluginContributionRegistry } from '@/index.js';
function manifest(kind: 'apiKey' | 'none') {
  return parseToposPluginManifest(
    JSON.stringify({
      name: '@fixture/connection-owner',
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.8',
        runtime: { entry: 'plugin.js' },
        connection: { kind },
        capability: {
          title: '示例插件',
          description: '通用贡献测试',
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
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}
const connection = defineConnection({
  status: async () => ({ state: 'disconnected' as const }),
  connect: async () => ({ state: 'connected' as const }),
  disconnect: async () => ({ state: 'disconnected' as const }),
});
it('声明连接块即可注册通用实现，撤销沿同一插件代清理', async () => {
  const registry = createPluginContributionRegistry();
  const activation = await activatePlugin({
    manifest: manifest('apiKey'),
    generation: 1,
    contributionSink: registry,
    activate: (registrar) => {
      connection.register(registrar);
    },
  });
  expect(activation.missingDeclarations).toEqual([]);
  expect(registry.list(CONNECTION_CONTRIBUTION_KIND)).toHaveLength(1);
  expect(activation.contributions[0]?.value).toBe(connection);
  await activation.revoke();
  expect(registry.list(CONNECTION_CONTRIBUTION_KIND)).toHaveLength(0);
});
it('未声明、无效实现与重复注册均拒绝，缺失实现会被记录', async () => {
  await expect(
    activatePlugin({
      manifest: manifest('none'),
      generation: 1,
      activate: (registrar) => {
        connection.register(registrar);
      },
    }),
  ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  await expect(
    activatePlugin({
      manifest: manifest('apiKey'),
      generation: 1,
      activate: (registrar) => {
        registrar.register(CONNECTION_CONTRIBUTION_KIND, CONNECTION_CONTRIBUTION_ID, {
          status() {},
        });
      },
    }),
  ).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_INVALID' });
  await expect(
    activatePlugin({
      manifest: manifest('apiKey'),
      generation: 1,
      activate: (registrar) => {
        connection.register(registrar);
        connection.register(registrar);
      },
    }),
  ).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_CONFLICT' });
  const missing = await activatePlugin({
    manifest: manifest('apiKey'),
    generation: 1,
    activate() {},
  });
  expect(missing.missingDeclarations).toEqual([
    `${CONNECTION_CONTRIBUTION_KIND}:${CONNECTION_CONTRIBUTION_ID}`,
  ]);
  await missing.revoke();
});
