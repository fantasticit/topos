import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { startDaemon } from '@/main.js';
import { waitForAuditCleanup } from '@test/setup-audit-cleanup.js';
import { tempHome } from '@test/support.js';

const pluginId = '@fixture/local-candidate';

async function plantCandidate(home: string, id = pluginId, dependency?: string): Promise<string> {
  const root = path.join(home, 'plugins', id.slice(id.lastIndexOf('/') + 1));
  await mkdir(root, { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'index.mjs' },
        capability: {
          key: id,
          title: '本地扩展',
          description: '本地扩展测试夹具',
          defaultEnabled: true,
          dependencies:
            dependency === undefined ? [] : [{ id: dependency, range: '^1.0.0', required: true }],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: ['fixture.read'],
          surfaces: [
            {
              id: 'local-settings',
              title: '本地扩展设置',
              icon: 'settings',
              slot: 'settings',
              layout: 'panel',
              lifecycle: 'management',
              entry: 'surface.html',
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
    }),
  );
  await writeFile(path.join(root, 'surface.html'), '<!doctype html><title>本地扩展</title>');
  await writeFile(
    path.join(root, 'index.mjs'),
    `export function activate(registrar) {
      registrar.register('control', 'fixture.read', {
        api: 'topos.platform-control.v1',
        methods: ['fixture.read'],
        handle: () => ({ loaded: true }),
      });
      registrar.register('surface', 'local-settings', { entry: 'surface.html' });
    }`,
  );
  return root;
}

describe('桌面宿主发现本地插件', () => {
  it('经桌面后台启动、目录与控制面启停本地插件', async () => {
    const home = await tempHome();
    const packageRoot = await plantCandidate(home);
    const daemon = await startDaemon({
      target: { home, userId: 'local' },
      argv: [],
      deferPluginActivation: true,
    });
    const rpc = (method: string, params: Record<string, unknown> = {}) =>
      dispatchControl(daemon.host, { jsonrpc: '2.0', id: 1, method, params });

    try {
      await vi.waitFor(async () => {
        expect(await rpc('plugin.list')).toMatchObject({
          result: [expect.objectContaining({ id: pluginId, source: 'local', state: 'active' })],
        });
      });
      expect(
        await rpc('plugin.call', { pluginId, method: 'fixture.read', params: {} }),
      ).toMatchObject({
        result: { loaded: true },
      });
      expect(await rpc('plugin.set-enabled', { pluginId, enabled: false })).toMatchObject({
        result: [expect.objectContaining({ id: pluginId, source: 'local', state: 'disabled' })],
      });
      const opened = (await rpc('plugin.surface.open', {
        pluginId,
        surfaceId: 'local-settings',
      })) as { result: { execution: string; path: string } };
      expect(opened.result.execution).toBe('isolated');
      const response = await fetch(
        `http://127.0.0.1:${String(daemon.listening.port)}${opened.result.path}`,
      );
      expect(response.status).toBe(200);
      await response.arrayBuffer();
      expect(await rpc('plugin.set-enabled', { pluginId, enabled: true })).toMatchObject({
        result: [expect.objectContaining({ id: pluginId, source: 'local', state: 'active' })],
      });
      await rm(packageRoot, { recursive: true });
      const removed = await fetch(
        `http://127.0.0.1:${String(daemon.listening.port)}${opened.result.path}`,
        { signal: AbortSignal.timeout(2000) },
      );
      expect(removed.status).toBe(403);
      await removed.arrayBuffer();
    } finally {
      await daemon.stop();
      try {
        await waitForAuditCleanup();
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }
  });

  it.each([false, true])('停用清理失败后不能绕过重启（连带停用：%s）', async (cascades) => {
    const home = await tempHome();
    const dependencyId = '@fixture/dependency-candidate';
    if (cascades) {
      await plantCandidate(home, dependencyId);
    }
    const root = await plantCandidate(home, pluginId, cascades ? dependencyId : undefined);
    const healthyId = '@fixture/healthy-candidate';
    await plantCandidate(home, healthyId);
    await writeFile(
      path.join(root, 'index.mjs'),
      `export function activate(registrar) {
        registrar.register('control', 'fixture.read', {
          api: 'topos.platform-control.v1', methods: ['fixture.read'], handle: () => null,
        }, () => { throw new Error('夹具清理失败'); });
        registrar.register('surface', 'local-settings', { entry: 'surface.html' });
      }`,
    );
    try {
      const daemon = await startDaemon({ target: { home, userId: 'local' }, argv: [] });
      try {
        const rpc = (method: string, params: Record<string, unknown> = {}) =>
          dispatchControl(daemon.host, { jsonrpc: '2.0', id: 1, method, params });
        const cleanupPending = {
          error: { data: { code: 'PLUGIN_CLEANUP_PENDING', pluginIds: [pluginId] } },
        };
        expect(
          await rpc('plugin.set-enabled', {
            pluginId: cascades ? dependencyId : pluginId,
            enabled: false,
          }),
        ).toMatchObject(cleanupPending);
        expect(
          await rpc('plugin.set-enabled', { pluginId: healthyId, enabled: false }),
        ).toMatchObject({
          result: expect.arrayContaining([
            expect.objectContaining({
              id: pluginId,
              state: 'disabled-with-leaks',
              enablement: expect.objectContaining({ enabled: false, selfEnabled: cascades }),
            }),
            expect.objectContaining({ id: healthyId, state: 'disabled' }),
          ]),
        });
        if (cascades) {
          expect(
            await rpc('plugin.set-enabled', { pluginId: dependencyId, enabled: true }),
          ).toMatchObject({
            result: expect.arrayContaining([
              expect.objectContaining({ id: dependencyId, state: 'active' }),
            ]),
          });
        }
        expect(await rpc('plugin.set-enabled', { pluginId, enabled: true })).toMatchObject(
          cleanupPending,
        );
        expect(await rpc('plugin.list')).toMatchObject({
          result: expect.arrayContaining([
            expect.objectContaining({
              id: pluginId,
              state: 'disabled-with-leaks',
              enablement: expect.objectContaining({ selfEnabled: true }),
            }),
          ]),
        });
      } finally {
        await daemon.stop();
      }
    } finally {
      await waitForAuditCleanup();
      await rm(home, { recursive: true, force: true });
    }
  });

  it.each([
    ['failed', "throw new Error('夹具载入失败');"],
    [
      'disabled-with-leaks',
      `export function activate(registrar) {
      registrar.register('control', 'fixture.read', {
        api: 'topos.platform-control.v1',
        methods: ['fixture.read'],
        handle: () => null,
      }, () => { throw new Error('夹具清理失败'); });
      throw new Error('夹具激活失败');
    }`,
    ],
  ])('坏本地包处于 %s 时，依赖方有提示且健康插件可切换', async (state, source) => {
    const home = await tempHome();
    const root = await plantCandidate(home);
    await writeFile(path.join(root, 'index.mjs'), source);
    const healthyId = '@fixture/healthy-candidate';
    await plantCandidate(home, healthyId);
    const dependentId = '@fixture/dependent-candidate';
    await plantCandidate(home, dependentId, pluginId);
    try {
      const daemon = await startDaemon({ target: { home, userId: 'local' }, argv: [] });
      try {
        const rpc = (method: string, params: Record<string, unknown> = {}) =>
          dispatchControl(daemon.host, { jsonrpc: '2.0', id: 1, method, params });
        expect(await rpc('plugin.list')).toMatchObject({
          result: expect.arrayContaining([
            expect.objectContaining({
              id: pluginId,
              state,
              enablement: expect.objectContaining({ needsConfig: expect.any(String) }),
            }),
            expect.objectContaining({ id: healthyId, state: 'active' }),
            expect.objectContaining({
              id: dependentId,
              state: 'disabled',
              enablement: expect.objectContaining({
                enabled: true,
                needsConfig: expect.any(String),
              }),
            }),
          ]),
        });
        expect(
          await rpc('plugin.set-enabled', { pluginId: healthyId, enabled: false }),
        ).toMatchObject({
          result: expect.arrayContaining([
            expect.objectContaining({
              id: pluginId,
              state,
              enablement: expect.objectContaining({ needsConfig: expect.any(String) }),
            }),
            expect.objectContaining({ id: healthyId, state: 'disabled' }),
          ]),
        });
      } finally {
        await daemon.stop();
      }
    } finally {
      await waitForAuditCleanup();
      await rm(home, { recursive: true, force: true });
    }
  });
});
