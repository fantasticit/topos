import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createPluginContributionRegistry,
  pluginPackageDigest,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { pluginSurfaceSessionCount, servePluginSurface } from '@/plugin-surface.js';

import { withHost } from './support.js';

const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function catalogOf(state: PluginRuntimeCatalogEntry['state']) {
  const packageRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-surface-'));
  roots.push(packageRoot);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'surface.html'), '<h1>隔离界面</h1>');
  await writeFile(
    path.join(packageRoot, 'dist', 'surface.js'),
    'export async function mountPluginSurface() { return () => undefined; }',
  );
  const entry: PluginRuntimeCatalogEntry = {
    manifest: {
      id: '@fixture/surface-host',
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'surface-host',
        title: '界面夹具',
        description: '验证隔离资源会话。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [
          {
            id: 'fixture-embedded',
            title: '嵌入页面',
            icon: 'puzzle',
            slot: 'route',
            layout: 'page',
            entry: 'dist/surface.js',
            execution: 'embedded',
            lifecycle: 'runtime',
          },
          {
            id: 'fixture-route',
            title: '夹具页面',
            icon: 'puzzle',
            slot: 'route',
            layout: 'workspace',
            entry: 'dist/surface.html',
            lifecycle: 'runtime',
          },
          {
            id: 'fixture-settings',
            title: '夹具设置',
            icon: 'settings',
            slot: 'settings',
            layout: 'panel',
            entry: 'dist/surface.html',
            lifecycle: 'management',
          },
        ],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot,
    digest: await pluginPackageDigest(packageRoot),
    state,
  };
  return [entry] as const;
}

function responseProbe() {
  const probe: { status?: number; headers?: Record<string, string>; body?: string } = {};
  return {
    probe,
    response: {
      writeHead(status: number, headers?: Record<string, string>) {
        probe.status = status;
        if (headers !== undefined) {
          probe.headers = headers;
        }
        return this;
      },
      end(body?: Uint8Array | string) {
        probe.body = body === undefined ? '' : body.toString();
        return this;
      },
    },
  };
}

describe('plugin.surface.open', () => {
  it('embedded 界面必须由同一活动 generation 注册实现后才签发模块会话', async () => {
    const catalog = await catalogOf('active');
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/surface-host', version: '1.0.0', generation: 1 };
    registry.register(plugin, 'surface', 'fixture-embedded', {
      entry: 'dist/surface.js',
      export: 'mountPluginSurface',
    });
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 31,
          method: 'plugin.surface.open',
          params: { pluginId: plugin.id, surfaceId: 'fixture-embedded' },
        });
        expect(reply).toHaveProperty('result.execution', 'embedded');
        expect(reply).toHaveProperty('result.exportName', 'mountPluginSurface');
        expect(reply).toHaveProperty('result.path');
        const resource = new URL(
          (reply as { result: { path: string } }).result.path,
          'http://127.0.0.1',
        );
        for (const [origin, allowed] of [
          ['http://127.0.0.1:5173', true],
          ['http://localhost:5173', true],
          ['tauri://localhost', true],
          ['http://tauri.localhost', true],
          ['http://[::1]:5173', true],
          ['https://localhost:5173', true],
          ['https://github.com', false],
          ['http://localhost:5173/untrusted', false],
        ] as const) {
          const current = responseProbe();
          await servePluginSurface(
            host,
            { method: 'GET', headers: { origin } },
            current.response,
            resource,
          );
          expect(current.probe.status).toBe(200);
          expect(current.probe.headers?.['Access-Control-Allow-Origin']).toBe(
            allowed ? origin : undefined,
          );
        }
      },
      { pluginCatalog: catalog, pluginContributions: registry },
    );

    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 32,
          method: 'plugin.surface.open',
          params: { pluginId: plugin.id, surfaceId: 'fixture-embedded' },
        });
        expect(reply).toMatchObject({ error: { data: { code: 'PLUGIN_SURFACE_UNAVAILABLE' } } });
      },
      { pluginCatalog: catalog },
    );
  });

  it('embedded 贡献换代后，旧会话续期回 contribution-changed；同代则续期成功', async () => {
    const catalog = await catalogOf('active');
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/surface-host', version: '1.0.0', generation: 1 };
    const contribution = { entry: 'dist/surface.js', export: 'mountPluginSurface' };
    const retire = registry.register(first, 'surface', 'fixture-embedded', contribution);
    await withHost(
      async (host) => {
        const call = (method: string, params: Record<string, unknown>) =>
          dispatchControl(host, { jsonrpc: '2.0', id: 41, method, params });
        const open = async () => {
          const reply = await call('plugin.surface.open', {
            pluginId: first.id,
            surfaceId: 'fixture-embedded',
          });
          return (reply as { result: { sessionToken: string } }).result.sessionToken;
        };
        const sameGeneration = await open();
        expect(await call('plugin.surface.renew', { sessionToken: sameGeneration })).toHaveProperty(
          'result.expiresAt',
        );

        // 插件重新激活：旧 generation 的贡献撤下，新 generation 登记同样的入口。
        retire();
        registry.register({ ...first, generation: 2 }, 'surface', 'fixture-embedded', contribution);
        expect(await call('plugin.surface.renew', { sessionToken: sameGeneration })).toMatchObject({
          error: {
            data: { code: 'PLUGIN_SURFACE_RENEWAL_REJECTED', reason: 'contribution-changed' },
          },
        });
        // 新一代签发的会话照常续期。
        expect(await call('plugin.surface.renew', { sessionToken: await open() })).toHaveProperty(
          'result.expiresAt',
        );
      },
      { pluginCatalog: catalog, pluginContributions: registry },
    );
  });

  it('非 bundled 来源即使声明与注册完全相符，也拒绝签发 embedded 会话', async () => {
    // 来源类型眼下只有 `bundled` 一个字面量（design §23.2），这条分支只能用合成目录条目走到：
    // embedded 等于完全信任（design §23.30），来源判据是它唯一的安全门。
    const [bundled] = await catalogOf('active');
    const foreign = {
      ...bundled,
      source: 'installed',
    } as unknown as PluginRuntimeCatalogEntry;
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/surface-host', version: '1.0.0', generation: 1 };
    registry.register(plugin, 'surface', 'fixture-embedded', {
      entry: 'dist/surface.js',
      export: 'mountPluginSurface',
    });
    const open = (host: Parameters<typeof dispatchControl>[0], surfaceId: string) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 33,
        method: 'plugin.surface.open',
        params: { pluginId: plugin.id, surfaceId },
      });

    await withHost(
      async (host) => {
        expect(await open(host, 'fixture-embedded')).toMatchObject({
          error: { data: { code: 'PLUGIN_SURFACE_UNAVAILABLE' } },
        });
        expect(pluginSurfaceSessionCount(host)).toBe(0);
        // 同一来源的 isolated 界面不受这条判据影响。
        expect(await open(host, 'fixture-route')).toHaveProperty('result.execution', 'isolated');
      },
      { pluginCatalog: [foreign], pluginContributions: registry },
    );
  });

  it('只接管合法的 GET 会话路径，其余请求以明确状态收口', async () => {
    const catalog = [...(await catalogOf('active'))];
    await withHost(
      async (host) => {
        const outside = responseProbe();
        expect(
          await servePluginSurface(
            host,
            { method: 'GET' },
            outside.response,
            new URL('/unrelated', 'http://127.0.0.1'),
          ),
        ).toBe(false);

        for (const [method, pathname, status] of [
          ['GET', '/plugin-surface/malformed', 404],
          ['GET', '/plugin-surface/missing/dist/surface.html', 404],
          ['GET', '/plugin-surface/missing/%E0%A4%A', 404],
          ['POST', '/plugin-surface/missing/dist/surface.html', 405],
        ] as const) {
          const current = responseProbe();
          expect(
            await servePluginSurface(
              host,
              { method },
              current.response,
              new URL(pathname, 'http://127.0.0.1'),
            ),
          ).toBe(true);
          expect(current.probe).toMatchObject({ status, body: '' });
        }
      },
      { pluginCatalog: catalog },
    );
  });

  it('签发不可猜路径并以严格安全头交付摘要匹配的 HTML', async () => {
    const catalog = await catalogOf('active');
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
        });
        expect('result' in reply).toBe(true);
        const result = 'result' in reply ? (reply.result as { path: string; nonce: string }) : null;
        expect(result?.path).toMatch(
          /^\/plugin-surface\/[A-Za-z0-9_-]+\/dist\/surface\.html\?nonce=.+&generation=1$/u,
        );
        expect(result?.path).not.toContain('fixture');
        expect(result?.nonce.length).toBeGreaterThan(20);

        const { probe, response } = responseProbe();
        const served = await servePluginSurface(
          host,
          { method: 'GET' },
          response,
          new URL(result?.path ?? '/', 'http://127.0.0.1'),
        );
        expect(served).toBe(true);
        expect(probe).toMatchObject({
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
        expect(probe.headers?.['Content-Security-Policy']).toContain("default-src 'none'");
        // 没有 <head> 的文档：本次响应的样式 nonce 插在最前，其余字节原样。
        expect(probe.body).toMatch(
          /^<meta property="csp-nonce" nonce="[\w-]+"><h1>隔离界面<\/h1>$/u,
        );
      },
      { pluginCatalog: catalog },
    );
  });

  it('活会话也不能读取坏编码或不存在的资源', async () => {
    const catalog = await catalogOf('active');
    const outside = `${catalog[0].packageRoot}-outside.html`;
    roots.push(outside);
    await writeFile(outside, '<h1>包外</h1>');

    await withHost(
      async (host) => {
        const opened = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 9,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
        });
        const result = 'result' in opened ? (opened.result as { path: string }) : { path: '' };
        const token = result.path.split('/')[2] ?? '';

        const malformed = responseProbe();
        await servePluginSurface(
          host,
          { method: 'GET' },
          malformed.response,
          new URL(`/plugin-surface/${token}/%E0%A4%A`, 'http://127.0.0.1'),
        );
        expect(malformed.probe.status).toBe(404);

        const missing = responseProbe();
        await servePluginSurface(
          host,
          { method: 'GET' },
          missing.response,
          new URL(`/plugin-surface/${token}/dist/missing.html`, 'http://127.0.0.1'),
        );
        expect(missing.probe.status).toBe(403);

        const escaped = responseProbe();
        await servePluginSurface(
          host,
          { method: 'GET' },
          escaped.response,
          new URL(
            `/plugin-surface/${token}/%2e%2e%2f${path.basename(outside)}`,
            'http://127.0.0.1',
          ),
        );
        expect(escaped.probe.status).toBe(403);
      },
      { pluginCatalog: catalog },
    );
  });

  it('停用时拒绝 runtime surface，但仍允许 management settings', async () => {
    const catalog = await catalogOf('disabled');
    await withHost(
      async (host) => {
        const runtime = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
        });
        expect(runtime).toMatchObject({ error: { data: { code: 'PLUGIN_SURFACE_UNAVAILABLE' } } });

        const management = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-settings' },
        });
        expect(management).toHaveProperty('result.path');
      },
      { pluginCatalog: catalog },
    );
  });

  it('签发后包内容发生变化时拒绝继续交付资源', async () => {
    const catalog = await catalogOf('active');
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
        });
        const result = 'result' in reply ? (reply.result as { path: string }) : null;
        await writeFile(
          path.join(catalog[0].packageRoot, 'dist', 'surface.html'),
          '<h1>已篡改</h1>',
        );

        const { probe, response } = responseProbe();
        await servePluginSurface(
          host,
          { method: 'GET' },
          response,
          new URL(result?.path ?? '/', 'http://127.0.0.1'),
        );
        expect(probe).toMatchObject({ status: 403, body: '' });
      },
      { pluginCatalog: catalog },
    );
  });

  it('签发新会话前清掉已过期、再没人访问过的会话，表不随长跑累积', async () => {
    const catalog = await catalogOf('active');
    await withHost(
      async (host) => {
        const open = (id: number) =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id,
            method: 'plugin.surface.open',
            params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
          });
        const start = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
        await open(1);
        await open(2);
        await open(3);
        expect(pluginSurfaceSessionCount(host)).toBe(3);

        // 越过会话有效期之后，前三个会话一次都没再被访问；下一次签发应把它们清掉。
        clock.mockReturnValue(start + 6 * 60 * 1_000);
        await open(4);
        expect(pluginSurfaceSessionCount(host)).toBe(1);
      },
      { pluginCatalog: catalog },
    );
  });
});

it('签发明确到期时间，旧凭证失效后新凭证仍可调用', async () => {
  const catalog = await catalogOf('active');
  await withHost(
    async (host) => {
      const open = () =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 70,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/surface-host', surfaceId: 'fixture-route' },
        });
      const first = await open();
      if (!('result' in first)) {
        throw new Error('签发失败');
      }
      const session = first.result as { sessionToken: string; expiresAt: number };
      expect(session.expiresAt).toBeGreaterThan(Date.now());
      const { assertPluginSurfaceControlSession } = await import('@/plugin-surface.js');
      assertPluginSurfaceControlSession(host, session.sessionToken, '@fixture/surface-host');
      vi.spyOn(Date, 'now').mockReturnValue(session.expiresAt);
      expect(() =>
        assertPluginSurfaceControlSession(host, session.sessionToken, '@fixture/surface-host'),
      ).toThrow();
      const second = await open();
      if (!('result' in second)) {
        throw new Error('签发失败');
      }
      const renewed = second.result as { sessionToken: string; expiresAt: number };
      expect(renewed.sessionToken).not.toBe(session.sessionToken);
      expect(() =>
        assertPluginSurfaceControlSession(host, renewed.sessionToken, '@fixture/surface-host'),
      ).not.toThrow();
      expect(() =>
        assertPluginSurfaceControlSession(host, renewed.sessionToken, '@fixture/other'),
      ).toThrow();
    },
    { pluginCatalog: catalog },
  );
});
