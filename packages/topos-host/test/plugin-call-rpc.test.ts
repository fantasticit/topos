import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { invokePeerControl } from '@/plugin-call-rpc.js';

import { openWorkspace, withHost } from './support.js';

function catalogOf(
  state: PluginRuntimeCatalogEntry['state'],
  peerOnlyControls?: readonly string[],
): readonly PluginRuntimeCatalogEntry[] {
  return [
    {
      manifest: {
        id: '@fixture/control-owner',
        version: '1.0.0',
        protocol: { major: 1, minor: 0 },
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'control-owner',
          title: '控制夹具',
          description: '验证通用插件控制路由。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: ['fixture.read'],
          ...(peerOnlyControls === undefined ? {} : { peerOnlyControls }),
          surfaces: [
            {
              id: 'fixture-route',
              title: '控制页面',
              icon: 'puzzle',
              slot: 'route',
              layout: 'workspace',
              entry: 'dist/surface.html',
              lifecycle: 'runtime',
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
      packageRoot: '/fixture/control-owner',
      digest: 'sha256:fixture',
      state,
    },
  ];
}

function request(method: string, params: unknown = {}, surfaceSession?: string) {
  return {
    jsonrpc: '2.0' as const,
    id: 1,
    method: 'plugin.call',
    params: {
      pluginId: '@fixture/control-owner',
      method,
      params,
      ...(surfaceSession === undefined ? {} : { surfaceSession }),
    },
  };
}

describe('plugin.call', () => {
  it('区分插件缺失、加载失败与非法 control 形状', async () => {
    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { data: { code: 'PLUGIN_NOT_FOUND' } },
        });
      },
      { pluginCatalog: [] },
    );

    for (const state of ['incompatible', 'failed'] as const) {
      await withHost(
        async (host) => {
          expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
            error: { data: { code: 'PLUGIN_UNAVAILABLE' } },
          });
        },
        { pluginCatalog: catalogOf(state) },
      );
    }

    // 旧式贡献（不带平台 control 契约标记）一律不可用：它曾把整个宿主对象交给插件。
    for (const value of [
      null,
      { methods: 'fixture.read', handle: vi.fn() },
      { methods: ['fixture.read'], handle: vi.fn() },
    ]) {
      const registry = createPluginContributionRegistry();
      registry.register(
        { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
        'control',
        'fixture.read',
        value,
      );
      await withHost(
        async (host) => {
          expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
          });
        },
        { pluginCatalog: catalogOf('active'), pluginContributions: registry },
      );
    }
  });

  it('只按插件归属和静态声明调用运行时注册的 control', async () => {
    const registry = createPluginContributionRegistry();
    const handle = vi.fn(async (_context, method: string, params: Record<string, unknown>) => ({
      method,
      value: params.value,
    }));
    registry.register(
      { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], handle),
    );

    await withHost(
      async (host) => {
        const opened = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/control-owner', surfaceId: 'fixture-route' },
        });
        const sessionToken =
          'result' in opened ? (opened.result as { sessionToken: string }).sessionToken : '';
        const reply = await dispatchControl(
          host,
          request('fixture.read', { value: 7 }, sessionToken),
        );
        expect(reply).toMatchObject({ result: { method: 'fixture.read', value: 7 } });
        expect(handle).toHaveBeenCalledWith(expect.anything(), 'fixture.read', { value: 7 });
        // 交给插件的是收窄过的平台上下文，绝不是宿主对象本身。
        expect(handle.mock.calls[0]?.[0]).not.toBe(host);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('拒绝未声明方法、错误归属贡献和停用插件', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/other-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], vi.fn()),
    );

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.write'))).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNDECLARED' } },
        });
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
        expect(
          await dispatchControl(host, request('fixture.read', {}, 'forged-session')),
        ).toMatchObject({
          error: { data: { code: 'PLUGIN_SURFACE_CONTROL_FORBIDDEN' } },
        });
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { data: { code: 'PLUGIN_DISABLED' } },
        });
      },
      { pluginCatalog: catalogOf('disabled'), pluginContributions: registry },
    );
  });

  it('仅限插件间调用的方法拒绝经 plugin.call 直接调用，无论是否带界面会话', async () => {
    const registry = createPluginContributionRegistry();
    const handle = vi.fn(async () => ({ ok: true }));
    registry.register(
      { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], handle),
    );

    await withHost(
      async (host) => {
        const opened = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.surface.open',
          params: { pluginId: '@fixture/control-owner', surfaceId: 'fixture-route' },
        });
        const sessionToken =
          'result' in opened ? (opened.result as { sessionToken: string }).sessionToken : '';
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_PEER_ONLY' } },
        });
        expect(
          await dispatchControl(host, request('fixture.read', {}, sessionToken)),
        ).toMatchObject({ error: { data: { code: 'PLUGIN_CONTROL_PEER_ONLY' } } });
        expect(handle).not.toHaveBeenCalled();
      },
      {
        pluginCatalog: catalogOf('active', ['fixture.read']),
        pluginContributions: registry,
      },
    );
  });

  it('params 只接受对象，不把任意 wire 值交给插件', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], vi.fn()),
    );
    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read', 'not-an-object'))).toMatchObject(
          {
            error: { code: -32602, data: { code: 'INVALID_PARAMS' } },
          },
        );
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('向标准 control 注入与插件无关的工作区端口', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], async (context, _method, params) => {
        const workspace = context.workspace;
        if (workspace === undefined) {
          throw new Error('缺少工作区端口');
        }
        const workspaceId = String(params.workspaceId);
        const root = await workspace.rootOf(workspaceId);
        const renamed = await workspace.renameFile(
          workspaceId,
          'fixture',
          'before.txt',
          'after.txt',
        );
        await workspace.deleteFile(workspaceId, 'fixture', 'delete.txt', true);
        return { renamed, root };
      }),
    );

    await withHost(
      async (host) => {
        const root = (await host.workspaceOf('workspace-port')).scope.root;
        await mkdir(path.join(root, 'fixture'), { recursive: true });
        await writeFile(path.join(root, 'fixture/before.txt'), 'before');
        await writeFile(path.join(root, 'fixture/delete.txt'), 'delete');

        expect(
          await dispatchControl(host, request('fixture.read', { workspaceId: 'workspace-port' })),
        ).toMatchObject({ result: { renamed: 'after.txt', root } });
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('向标准 control 注入通用运行时、用户与会话端口', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/control-owner', version: '1.0.0', generation: 1 },
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], async (context) => {
        const workspace = context.workspace;
        const sessions = context.sessions;
        if (
          context.runtime === undefined ||
          workspace?.list === undefined ||
          sessions === undefined
        ) {
          throw new Error('缺少通用控制端口');
        }
        const listed = await workspace.list();
        const workspaceId = listed[0]?.id ?? '';
        await sessions.create('plugin-session', workspaceId);
        return {
          userId: context.userId,
          workspaceId: context.workspaceId,
          environmentValue: context.environment?.FIXTURE_CONTROL_ENV,
          hasExtensionSlots: context.extensionSlots?.consumers instanceof Function,
          hasDocs: context.runtime.docs !== undefined,
          sessions: await sessions.list(workspaceId),
        };
      }),
    );

    await withHost(
      async (host) => {
        await openWorkspace(host);
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          result: {
            userId: 'local',
            workspaceId: 'w1',
            environmentValue: 'available',
            hasExtensionSlots: true,
            hasDocs: true,
            sessions: [{ sessionId: 'plugin-session', workspaceId: 'w1' }],
          },
        });
      },
      {
        env: { FIXTURE_CONTROL_ENV: 'available' },
        pluginCatalog: catalogOf('active'),
        pluginContributions: registry,
      },
    );
  });
});

it('宿主peer执行体注入来源身份，直接RPC参数不能提供该身份', async () => {
  const registry = createPluginContributionRegistry();
  const target = { id: '@fixture/control-owner', version: '1.0.0', generation: 1 };
  const caller = { id: '@fixture/source', version: '1.0.0', generation: 7 };
  registry.register(
    target,
    'control',
    'fixture.read',
    controlContribution(['fixture.read'], async (context) => context.peerCaller ?? null),
  );
  await withHost(
    async (host) => {
      const record = registry.list('control')[0]!;
      expect(
        await invokePeerControl(
          host,
          record,
          'fixture.read',
          { peerCaller: target },
          new AbortController().signal,
          caller,
        ),
      ).toEqual(caller);
      expect(
        await dispatchControl(host, request('fixture.read', { peerCaller: caller })),
      ).toMatchObject({ result: null });
    },
    { pluginCatalog: catalogOf('active'), pluginContributions: registry },
  );
});
