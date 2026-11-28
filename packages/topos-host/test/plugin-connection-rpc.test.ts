import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  parseToposPluginManifest,
  CONNECTION_METHODS,
  defineConnection,
  connectionStatusOf,
  type PluginConnectionConnectResult,
} from '@topos/plugin-contract';
import type { PluginControlContext } from '@topos/plugin-node-api';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { dispatchControl } from '@/control.js';

const oauth = vi.hoisted(() => ({
  state: 'opaque-state',
  redirectUri: 'http://127.0.0.1:32199/callback',
  close: vi.fn(),
  complete: undefined as undefined | ((code: string) => Promise<void>),
}));
vi.mock('@/plugin-oauth-callback.js', () => ({
  createPluginOAuthCallback: async (complete: (code: string) => Promise<void>) => {
    let resolve!: () => void;
    const completion = new Promise<void>((done) => {
      resolve = done;
    });
    oauth.complete = async (code) => {
      await complete(code);
      resolve();
    };
    return {
      state: oauth.state,
      redirectUri: oauth.redirectUri,
      close: oauth.close,
      completion,
      signal: new AbortController().signal,
    };
  },
}));
afterEach(() => vi.clearAllMocks());
function entry(id: string, kind: string): PluginRuntimeCatalogEntry {
  const manifest = parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.8',
        runtime: { entry: 'plugin.js' },
        capability: {
          title: '示例插件',
          description: '连接契约测试',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        ...(kind === 'absent'
          ? {}
          : {
              connection: {
                kind,
                fields:
                  kind === 'apiKey'
                    ? [{ key: 'token', label: '令牌', secret: true, required: true }]
                    : [],
              },
            }),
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
  return {
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: '/fixture',
    digest: 'sha256:fixture',
    state: 'active',
  };
}
async function fixture(
  kind: string,
  run: (host: ToposHost, handle: ReturnType<typeof vi.fn>) => Promise<void>,
  badUrl = false,
  registered = true,
) {
  const home = await mkdtemp(join(tmpdir(), 'connection-rpc-'));
  const registry = createPluginContributionRegistry();
  let connected = false;
  const handle = vi.fn(
    async (
      _context: unknown,
      method: string,
      params: Record<string, unknown>,
    ): Promise<PluginConnectionConnectResult> => {
      if (method === 'connect') {
        if (kind === 'oauth' && !params.code) {
          const url = new URL('https://localhost/authorize');
          url.searchParams.set('state', badUrl ? 'wrong' : String(params.state));
          url.searchParams.set('redirect_uri', String(params.redirectUri));
          return { authorizationUrl: url.href };
        }
        connected = true;
      }
      if (method === 'disconnect') {
        connected = false;
      }
      return {
        state: connected ? 'connected' : 'disconnected',
        ...(connected ? { account: { name: '甲' } } : {}),
      };
    },
  );
  const row = entry('@fixture/connection-owner', kind);
  const connection = defineConnection<PluginControlContext>({
    status: async (context) => connectionStatusOf(await handle(context, 'status', {})),
    connect: (context, params) => handle(context, 'connect', params),
    disconnect: async (context) => connectionStatusOf(await handle(context, 'disconnect', {})),
  });
  const activation = await activatePlugin({
    manifest: row.manifest,
    generation: 1,
    contributionSink: registry,
    activate(registrar) {
      if (registered && kind !== 'absent') {
        connection.register(registrar);
      }
    },
  });
  const host = new ToposHost({
    home,
    homedir: home,
    userId: 'u1',
    env: {},
    deferPluginBackgroundServices: true,
    pluginContributions: registry,
  });
  installPluginCatalog(host, [row]);
  try {
    await run(host, handle);
  } finally {
    await activation.revoke();
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}
function rpc(host: ToposHost, action: string, extra: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: `plugin.connection.${action}`,
    params: { pluginId: '@fixture/connection-owner', ...extra },
  });
}
it('真实 RPC 路由使用通用贡献，旧插件 control 入口不再接受连接方法', async () => {
  await fixture('apiKey', async (host, handle) => {
    expect(
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 9,
        method: 'plugin.call',
        params: {
          pluginId: '@fixture/connection-owner',
          method: CONNECTION_METHODS[1],
          params: {},
        },
      }),
    ).toMatchObject({ error: { data: { code: 'PLUGIN_CONTROL_UNDECLARED' } } });
    expect(await rpc(host, 'connect', { fields: {} })).toHaveProperty('error');
    expect(handle).not.toHaveBeenCalled();
    expect(
      await rpc(host, 'connect', { fields: { token: 'private', ignored: 'not-forwarded' } }),
    ).toMatchObject({ result: { status: { state: 'connected' } } });
    expect(handle.mock.calls[0]?.[2]).toEqual({ token: 'private' });
    expect(await rpc(host, 'status')).toMatchObject({
      result: { state: 'connected', account: { name: '甲' } },
    });
    expect(await rpc(host, 'disconnect')).toMatchObject({ result: { state: 'disconnected' } });
    expect(await rpc(host, 'status', { pluginId: '@fixture/other' })).toHaveProperty('error');
  });
});
it('未声明插件无需连接，状态为空且不调用插件', async () => {
  await fixture('absent', async (host, handle) => {
    expect(await rpc(host, 'status')).toMatchObject({ result: null });
    expect(await rpc(host, 'connect', { fields: {} })).toHaveProperty('error');
    expect(handle).not.toHaveBeenCalled();
  });
});
it('OAuth 只接受携带宿主 state 与回调地址的 HTTPS URL，回调后状态更新', async () => {
  await fixture('oauth', async (host, handle) => {
    const result = await rpc(host, 'connect', { fields: {} });
    expect(result).toMatchObject({
      result: { attemptId: oauth.state, status: { state: 'disconnected' } },
    });
    await oauth.complete!('authorization-code');
    expect(
      handle.mock.calls.some(
        (row) => (row[2] as Record<string, unknown>).code === 'authorization-code',
      ),
    ).toBe(true);
    expect(await rpc(host, 'status')).toMatchObject({ result: { state: 'connected' } });
  });
  await fixture(
    'oauth',
    async (host) => {
      expect(await rpc(host, 'connect', { fields: {} })).toHaveProperty('error');
      expect(oauth.close).toHaveBeenCalled();
    },
    true,
  );
});
it('取消只关闭匹配的授权尝试，不能误取消新尝试或移除现有账号', async () => {
  await fixture('oauth', async (host, handle) => {
    await rpc(host, 'connect', { fields: {} });
    await rpc(host, 'cancel', { attemptId: 'obsolete' });
    expect(oauth.close).not.toHaveBeenCalled();
    await rpc(host, 'cancel', { attemptId: oauth.state });
    expect(oauth.close).toHaveBeenCalled();
    expect(handle.mock.calls.some((row) => row[1] === 'disconnect')).toBe(false);
  });
});

it('声明连接但没有实现时不可用，不会调用其他插件的贡献', async () => {
  await fixture(
    'apiKey',
    async (host, handle) => {
      const other = defineConnection({
        status: async () => ({ state: 'connected' as const }),
        connect: async () => ({ state: 'connected' as const }),
        disconnect: async () => undefined,
      });
      other.register({
        register: (kind, id, value) =>
          host.pluginContributions!.register(
            { id: '@fixture/other', version: '1.0.0', generation: 1 },
            kind,
            id,
            value,
          ),
      });
      expect(await rpc(host, 'status')).toMatchObject({ result: { state: 'unavailable' } });
      expect(await rpc(host, 'connect', { fields: { token: 'private' } })).toHaveProperty('error');
      expect(handle).not.toHaveBeenCalled();
    },
    false,
    false,
  );
});
it('插件代排空中止在途连接，迟到成功不能成为可用连接', async () => {
  await fixture('apiKey', async (host, handle) => {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let observed: AbortSignal | undefined;
    handle.mockImplementation(
      async (context: PluginControlContext) =>
        new Promise((resolve) => {
          observed = context.signal;
          context.signal!.addEventListener('abort', () => resolve({ state: 'connected' }), {
            once: true,
          });
          started();
        }),
    );
    const pending = rpc(host, 'connect', { fields: { token: 'private' } });
    await ready;
    const owned = host
      .pluginContributions!.activePlugins()
      .find((row) => row.id === '@fixture/connection-owner')!;
    await host.pluginContributions!.drain(owned);
    expect(observed?.aborted).toBe(true);
    expect(await pending).toMatchObject({
      error: { data: { code: 'PLUGIN_CONNECTION_OUTCOME_UNKNOWN' } },
    });
    expect(await rpc(host, 'status')).toMatchObject({ result: { state: 'unavailable' } });
  });
});
