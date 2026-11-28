import { networkGrantKey } from '@topos/plugin-node-api/node';
import { afterEach, expect, it, vi } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';
import { dispatchControl } from '@/control.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { authorizePluginNetwork } from '@/plugin-network.js';
import { openPluginSurface } from '@/plugin-surface.js';
import { disposeTestHost } from '@test/support.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syntheticPluginManifest, syntheticPluginCatalog } from '@test/synthetic-plugin.js';

afterEach(() => vi.unstubAllGlobals());
it('真实控制入口取得受限网络，授权绑定界面 owner 并在新上下文中保留', async () => {
  const manifest = {
    ...syntheticPluginManifest({
      id: '@fixture/net-owner',
      key: 'fixture-net',
      protocol: '1.11',
      controls: ['fixture.net'],
    }),
    network: { hosts: ['localhost'] },
  };
  const catalog = syntheticPluginCatalog([
    {
      ...manifest,
      declares: {
        ...manifest.declares,
        surfaces: [
          {
            id: 'fixture-net-view',
            title: '示例页面',
            icon: 'puzzle',
            slot: 'route' as const,
            layout: 'page' as const,
            lifecycle: 'runtime' as const,
            entry: 'dist/page.html',
          },
        ],
      },
    },
  ]);
  const registry = createPluginContributionRegistry();
  const identity = { id: manifest.id, version: manifest.version, generation: 1 };
  registry.beginActivation(identity, manifest);
  registry.register(
    identity,
    'control',
    'fixture.net',
    controlContribution(['fixture.net'], async (context) => ({
      network: typeof context.network?.fetch,
      secrets: typeof context.secrets?.set,
      status: (await context.network!.fetch({ url: 'https://localhost/data' })).status,
    })),
  );
  await registry.completeActivation(identity);
  const fetcher = vi.fn(async () => new Response('ok'));
  vi.stubGlobal('fetch', fetcher);
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-network-wire-'));
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    pluginContributions: registry,
    deferPluginBackgroundServices: true,
  });
  installPluginCatalog(host, catalog);
  try {
    const reply = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'plugin.call',
      params: { pluginId: manifest.id, method: 'fixture.net', params: {} },
    });
    expect(reply).toMatchObject({
      result: { network: 'function', secrets: 'function', status: 200 },
    });
    const first = createPluginPlatformContext(host, undefined, manifest.id);
    await expect(first.network!.fetch({ url: 'https://127.0.0.1/data' })).rejects.toMatchObject({
      code: 'NETWORK_HOST_DENIED',
    });
    const surface = openPluginSurface(host, manifest.id, 'fixture-net-view');
    await expect(
      authorizePluginNetwork(host, {
        pluginId: '@fixture/other',
        surfaceSession: surface.sessionToken,
        host: '127.0.0.1',
        approved: true,
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_SURFACE_CONTROL_FORBIDDEN' });
    await expect(
      authorizePluginNetwork(host, {
        pluginId: manifest.id,
        surfaceSession: surface.sessionToken,
        host: '127.0.0.1',
      }),
    ).rejects.toMatchObject({ code: 'NETWORK_AUTHORIZATION_REQUIRED' });
    await authorizePluginNetwork(host, {
      pluginId: manifest.id,
      surfaceSession: surface.sessionToken,
      host: '127.0.0.1',
      approved: true,
    });
    const reloaded = createPluginPlatformContext(host, undefined, manifest.id);
    expect((await reloaded.network!.fetch({ url: 'https://127.0.0.1/data' })).status).toBe(200);
    await expect(
      createPluginPlatformContext(host, undefined, '@fixture/other').network!.fetch({
        url: 'https://127.0.0.1/data',
      }),
    ).rejects.toMatchObject({ code: 'NETWORK_UNDECLARED' });
    // 长期更换来源后授权会累计，不能使已声明域名突然不可用。
    await host.process.docs.write(
      networkGrantKey(host.userId, manifest.id),
      JSON.stringify(Array.from({ length: 100 }, (_, index) => `localhost:${10000 + index}`)),
    );
    await authorizePluginNetwork(host, {
      pluginId: manifest.id,
      surfaceSession: surface.sessionToken,
      host: '127.0.0.1',
      approved: true,
    });
    expect((await reloaded.network!.fetch({ url: 'https://localhost/data' })).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally {
    await disposeTestHost(host, home);
  }
});
