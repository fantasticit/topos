import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { pluginPackageDigest, type PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { servePluginSurface } from '@/plugin-surface.js';

import { withHost } from './support.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function catalogOf(state: PluginRuntimeCatalogEntry['state']) {
  const packageRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-surface-'));
  roots.push(packageRoot);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(path.join(packageRoot, 'dist', 'surface.html'), '<h1>隔离界面</h1>');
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
          body: '<h1>隔离界面</h1>',
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
          },
        });
        expect(probe.headers?.['Content-Security-Policy']).toContain("default-src 'none'");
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
});
