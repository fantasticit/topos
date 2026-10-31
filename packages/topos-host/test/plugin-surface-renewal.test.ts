/**
 * 插件界面会话的滑动续期与吊销（change `topos-plugin-surface-retention`，用户裁决 2026-10-29）。
 *
 * 界面文档与所有子资源的路径都带着会话 token（`/plugin-surface/<token>/…`），iframe 的文档地址
 * 换不掉；所以「保留界面」只能靠对**同一枚** token 续期。这里起真实监听端口，经 control
 * WebSocket（与 App 的宿主桥同一条通道）调 open / renew / close，用可控时钟推进时间，
 * 再经 HTTP 取一个「懒加载」子资源，看它在原有效期之后是否还拿得到。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { pluginPackageDigest, type PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { withHost } from './support.js';

const PLUGIN_ID = '@fixture/surface-renewal';
const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function catalogEntry(): Promise<PluginRuntimeCatalogEntry> {
  const packageRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-surface-renewal-'));
  roots.push(packageRoot);
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'index.html'),
    '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
  );
  // 界面停留一段时间后才按需取的分块：它的地址同样带着签发时的 token。
  await writeFile(path.join(packageRoot, 'dist', 'lazy-chunk.js'), 'export const later = 1;\n');
  return {
    manifest: {
      id: PLUGIN_ID,
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'surface-renewal',
        title: '续期夹具',
        description: '验证界面会话续期与吊销。',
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
            id: 'fixture-page',
            title: '夹具页面',
            icon: 'puzzle',
            slot: 'route',
            layout: 'page',
            entry: 'dist/index.html',
            lifecycle: 'runtime',
          },
          {
            id: 'fixture-settings',
            title: '夹具设置',
            icon: 'settings',
            slot: 'settings',
            layout: 'panel',
            entry: 'dist/index.html',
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
    state: 'active',
  };
}

interface RpcReply {
  readonly result?: unknown;
  readonly error?: { readonly data?: { readonly code?: string; readonly reason?: string } };
}

/** 一个最小的 control WebSocket 客户端：与 App 的宿主桥走同一条通道、同一套 JSON-RPC 帧。 */
async function controlClient(url: string) {
  const socket = new WebSocket(url);
  const pending = new Map<number, (reply: RpcReply) => void>();
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data)) as RpcReply & { id?: unknown };
    if (typeof frame.id === 'number') {
      pending.get(frame.id)?.(frame);
      pending.delete(frame.id);
    }
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () => reject(new Error('control 通道连不上')));
  });
  let next = 0;
  return {
    call(method: string, params: Record<string, unknown>): Promise<RpcReply> {
      next += 1;
      const id = next;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      });
    },
    close() {
      socket.close();
    },
  };
}

interface OpenedSurface {
  readonly path: string;
  readonly sessionToken: string;
  readonly expiresAt: number;
}

async function withSurfaceHost(
  run: (context: {
    readonly control: Awaited<ReturnType<typeof controlClient>>;
    readonly catalog: PluginRuntimeCatalogEntry[];
    readonly open: (surfaceId?: string) => Promise<OpenedSurface>;
    readonly fetchStatus: (surface: OpenedSurface, file: string) => Promise<number>;
  }) => Promise<void>,
): Promise<void> {
  // 目录是可变数组：用例里替换其中一项，等于组合根换了一份目录快照（停用、升级）。
  const catalog = [await catalogEntry()];
  await withHost(
    async (host) => {
      const token = mintToken();
      const listening = await startListening({ host, token });
      const control = await controlClient(`${listening.controlUrl}?token=${token}`);
      const base = `http://127.0.0.1:${String(listening.port)}`;
      try {
        await run({
          control,
          catalog,
          async open(surfaceId = 'fixture-page') {
            const reply = await control.call('plugin.surface.open', {
              pluginId: PLUGIN_ID,
              surfaceId,
            });
            if (reply.result === undefined) {
              throw new Error(`界面会话未签发：${JSON.stringify(reply)}`);
            }
            return reply.result as OpenedSurface;
          },
          async fetchStatus(surface, file) {
            const resource = surface.path.replace(/index\.html\?.*$/u, file);
            return (await fetch(`${base}${resource}`)).status;
          },
        });
      } finally {
        control.close();
        await listening.close();
      }
    },
    { pluginCatalog: catalog },
  );
}

const MINUTE = 60 * 1_000;

describe('plugin.surface.renew', () => {
  it('续期过的会话越过原有效期后，懒加载子资源仍以同一地址取得；不续期则 404', async () => {
    await withSurfaceHost(async ({ control, open, fetchStatus }) => {
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      const kept = await open();
      const dropped = await open();
      expect(await fetchStatus(kept, 'lazy-chunk.js')).toBe(200);

      clock.mockReturnValue(start + 4 * MINUTE);
      const renewed = await control.call('plugin.surface.renew', {
        sessionToken: kept.sessionToken,
      });
      expect(renewed.result).toEqual({ expiresAt: start + 4 * MINUTE + 5 * MINUTE });

      // 越过两张会话原本的到期时间（start + 5 分钟）。
      clock.mockReturnValue(start + 8 * MINUTE);
      expect(await fetchStatus(kept, 'lazy-chunk.js')).toBe(200);
      expect(await fetchStatus(dropped, 'lazy-chunk.js')).toBe(404);

      // 续期也只管一个有效期：此后不再续，到期照样失效。
      clock.mockReturnValue(start + 9 * MINUTE + 1);
      expect(await fetchStatus(kept, 'lazy-chunk.js')).toBe(404);
    });
  });
});

describe('plugin.surface.close', () => {
  it('吊销后资源立即 404、不能再续期，重复吊销不报错', async () => {
    await withSurfaceHost(async ({ control, open, fetchStatus }) => {
      const surface = await open();
      const other = await open();
      expect(await fetchStatus(surface, 'lazy-chunk.js')).toBe(200);

      const closed = await control.call('plugin.surface.close', {
        sessionToken: surface.sessionToken,
      });
      expect(closed.result).toEqual({ closed: true });
      expect(await fetchStatus(surface, 'index.html')).toBe(404);
      expect(await fetchStatus(surface, 'lazy-chunk.js')).toBe(404);
      // 只吊销这一枚，别的会话照常。
      expect(await fetchStatus(other, 'lazy-chunk.js')).toBe(200);

      const again = await control.call('plugin.surface.close', {
        sessionToken: surface.sessionToken,
      });
      expect(again.result).toEqual({ closed: false });
      const renew = await control.call('plugin.surface.renew', {
        sessionToken: surface.sessionToken,
      });
      expect(renew.error?.data).toMatchObject({
        code: 'PLUGIN_SURFACE_RENEWAL_REJECTED',
        reason: 'unknown',
      });
    });
  });
});

describe('续期被拒的原因', () => {
  async function rejectionOf(
    control: Awaited<ReturnType<typeof controlClient>>,
    surface: OpenedSurface,
  ): Promise<string | undefined> {
    const reply = await control.call('plugin.surface.renew', {
      sessionToken: surface.sessionToken,
    });
    expect(reply.error?.data?.code).toBe('PLUGIN_SURFACE_RENEWAL_REJECTED');
    return reply.error?.data?.reason;
  }

  it('续晚了：已过期的会话回 expired，不会被续活', async () => {
    await withSurfaceHost(async ({ control, open, fetchStatus }) => {
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      const surface = await open();
      clock.mockReturnValue(start + 5 * MINUTE);
      expect(await rejectionOf(control, surface)).toBe('expired');
      expect(await fetchStatus(surface, 'lazy-chunk.js')).toBe(404);
    });
  });

  it('插件停用：运行期界面回 unavailable 并立即吊销；管理界面照常续期', async () => {
    await withSurfaceHost(async ({ control, catalog, open, fetchStatus }) => {
      const page = await open();
      const settings = await open('fixture-settings');
      const [entry] = catalog;
      if (entry === undefined) {
        throw new Error('夹具目录为空');
      }
      catalog[0] = { ...entry, state: 'disabled' };

      expect(await rejectionOf(control, page)).toBe('unavailable');
      // 拒绝即吊销：不等到原到期时间。
      expect(await fetchStatus(page, 'lazy-chunk.js')).toBe(404);
      const managed = await control.call('plugin.surface.renew', {
        sessionToken: settings.sessionToken,
      });
      expect(managed.result).toHaveProperty('expiresAt');
      expect(await fetchStatus(settings, 'lazy-chunk.js')).toBe(200);
    });
  });

  it('包摘要变化：回 digest-changed 并立即吊销', async () => {
    await withSurfaceHost(async ({ control, catalog, open, fetchStatus }) => {
      const surface = await open();
      const [entry] = catalog;
      if (entry === undefined) {
        throw new Error('夹具目录为空');
      }
      // 目录换成了另一版包（升级、重装）；磁盘上的文件没动，所以 404 只可能来自吊销。
      catalog[0] = { ...entry, digest: `${entry.digest}-next` };

      expect(await rejectionOf(control, surface)).toBe('digest-changed');
      expect(await fetchStatus(surface, 'lazy-chunk.js')).toBe(404);
    });
  });
});
