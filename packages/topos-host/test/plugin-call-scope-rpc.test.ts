import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import {
  controlContribution,
  type PluginDataScopeHandle,
  type PluginIdentity,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { callPluginControl } from '@/plugin-call-rpc.js';
import { withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const OWNER_ID = '@fixture/control-owner';
const MANIFEST = syntheticPluginManifest({
  id: OWNER_ID,
  key: 'control-owner',
  controls: ['fixture.read'],
  lifecycles: [{ id: 'fixture-user' }],
});

function catalogOf(
  state: PluginRuntimeCatalogEntry['state'],
): readonly PluginRuntimeCatalogEntry[] {
  return syntheticPluginCatalog([MANIFEST]).map((entry) => ({ ...entry, state }));
}

function request(method: string, params: unknown = {}, surfaceSession?: string) {
  return {
    jsonrpc: '2.0' as const,
    id: 1,
    method: 'plugin.call',
    params: {
      pluginId: OWNER_ID,
      method,
      params,
      ...(surfaceSession === undefined ? {} : { surfaceSession }),
    },
  };
}

function registerScopedControl(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: PluginIdentity,
  opened: PluginDataScopeHandle[],
  handled: PluginDataScopeHandle[],
): void {
  registry.register(plugin, 'lifecycle', 'fixture-user', {
    openUser(context: { readonly scope: PluginDataScopeHandle }) {
      opened.push(context.scope);
      return { close() {} };
    },
  });
  registry.register(
    plugin,
    'control',
    'fixture.read',
    controlContribution(
      ['fixture.read'],
      async (context) => {
        if (context.userScope === undefined) {
          throw new Error('缺少 control 所属的用户作用域');
        }
        handled.push(context.userScope);
        return context.userScope.assertActive();
      },
      { dataScope: 'user' },
    ),
  );
}

describe('plugin.call user scope', () => {
  it('Host 已关闭数据作用域后稳定返回 control unavailable', async () => {
    const registry = createPluginContributionRegistry();
    const handled: PluginDataScopeHandle[] = [];
    registerScopedControl(registry, { id: OWNER_ID, version: '1.0.0', generation: 1 }, [], handled);

    await withHost(
      async (host) => {
        await host.closePluginDataScopes();

        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { code: -32000, data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
        expect(handled).toEqual([]);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('首次调用打开 owner user scope，后续调用复用同一份 handle', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    const opened: PluginDataScopeHandle[] = [];
    const handled: PluginDataScopeHandle[] = [];
    registerScopedControl(registry, plugin, opened, handled);

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          result: { plugin, kind: 'user', id: 'local' },
        });
        expect(await dispatchControl(host, request('fixture.read'))).toHaveProperty('result');
        expect(opened).toHaveLength(1);
        expect(handled).toEqual([opened[0], opened[0]]);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('前置校验失败时不打开 user scope', async () => {
    for (const fixture of [
      { catalog: [] as readonly PluginRuntimeCatalogEntry[], call: request('fixture.read') },
      { catalog: catalogOf('disabled'), call: request('fixture.read') },
      { catalog: catalogOf('failed'), call: request('fixture.read') },
      { catalog: catalogOf('active'), call: request('fixture.write') },
      { catalog: catalogOf('active'), call: request('fixture.read', 'invalid') },
      { catalog: catalogOf('active'), call: request('fixture.read', {}, 'forged-session') },
    ]) {
      const registry = createPluginContributionRegistry();
      const opened: PluginDataScopeHandle[] = [];
      registerScopedControl(
        registry,
        { id: OWNER_ID, version: '1.0.0', generation: 1 },
        opened,
        [],
      );
      await withHost(
        async (host) => {
          expect(await dispatchControl(host, fixture.call)).toHaveProperty('error');
          expect(opened).toEqual([]);
        },
        { pluginCatalog: fixture.catalog, pluginContributions: registry },
      );
    }
  });

  it('缺失 control 或 control shape 非法时不打开 user scope', async () => {
    for (const invalid of [
      undefined,
      {
        api: 'topos.platform-control.v1',
        methods: ['fixture.read'],
        dataScope: 'workspace',
        handle: async () => undefined,
      },
    ]) {
      const registry = createPluginContributionRegistry();
      let opens = 0;
      registry.register(
        { id: OWNER_ID, version: '1.0.0', generation: 1 },
        'lifecycle',
        'fixture-user',
        {
          openUser() {
            opens += 1;
            return { close() {} };
          },
        },
      );
      if (invalid !== undefined) {
        registry.register(
          { id: OWNER_ID, version: '1.0.0', generation: 1 },
          'control',
          'fixture.read',
          invalid,
        );
      }
      await withHost(
        async (host) => {
          expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
          });
          expect(opens).toBe(0);
        },
        { pluginCatalog: catalogOf('active'), pluginContributions: registry },
      );
    }
  });

  it('failed 新代不得劫持 active scope，drain 后不得回退旧 control', async () => {
    const registry = createPluginContributionRegistry();
    const active = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    const failed = { ...active, generation: 2 };
    const opened: PluginDataScopeHandle[] = [];
    const handled: PluginDataScopeHandle[] = [];
    registerScopedControl(registry, active, opened, handled);
    registry.beginActivation(failed);
    registry.register(
      failed,
      'control',
      'fixture.read',
      controlContribution(['fixture.read'], async () => ({ generation: 2 }), {
        dataScope: 'user',
      }),
    );
    registry.failActivation(failed);

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          result: { plugin: active },
        });
        await registry.drain(active);
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
        expect(handled).toEqual([opened[0]]);
        expect(() => opened[0]?.assertActive()).toThrow();
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('完成 lifecycle 附加后下一次调用精确命中新 generation', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    const second = { ...first, generation: 2 };
    const firstOpened: PluginDataScopeHandle[] = [];
    const secondOpened: PluginDataScopeHandle[] = [];
    const secondHandled: PluginDataScopeHandle[] = [];
    registerScopedControl(registry, first, firstOpened, []);

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toHaveProperty('result');
        await registry.drain(first);
        registry.beginActivation(second);
        registerScopedControl(registry, second, secondOpened, secondHandled);
        await registry.completeActivation(second);

        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          result: { plugin: second },
        });
        expect(secondHandled).toEqual([secondOpened[0]]);
        expect(secondOpened[0]).not.toBe(firstOpened[0]);
        expect(() => firstOpened[0]?.assertActive()).toThrow();
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('未显式申请 data scope 的 v1 与 legacy control 不打开 user scope', async () => {
    for (const value of [
      controlContribution(['fixture.read'], async () => ({ available: true })),
      { methods: ['fixture.read'], handle: async () => ({ available: true }) },
    ]) {
      const registry = createPluginContributionRegistry();
      let unrelatedOpens = 0;
      registry.register(
        { id: '@fixture/unrelated', version: '1.0.0', generation: 1 },
        'lifecycle',
        'broken-user',
        {
          openUser() {
            unrelatedOpens += 1;
            throw new Error('无关插件不应被打开');
          },
        },
      );
      registry.register(
        { id: OWNER_ID, version: '1.0.0', generation: 1 },
        'control',
        'fixture.read',
        value,
      );
      await withHost(
        async (host) => {
          expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
            result: { available: true },
          });
          expect(unrelatedOpens).toBe(0);
        },
        { pluginCatalog: catalogOf('active'), pluginContributions: registry },
      );
    }
  });

  it('显式申请 user scope 的 control 保持 canonical 全图 fail-closed', async () => {
    const registry = createPluginContributionRegistry();
    const handled: PluginDataScopeHandle[] = [];
    registerScopedControl(registry, { id: OWNER_ID, version: '1.0.0', generation: 1 }, [], handled);
    registry.register(
      { id: '@fixture/unrelated', version: '1.0.0', generation: 1 },
      'lifecycle',
      'broken-user',
      { openUser: () => Promise.reject(new Error('canonical user scope 打开失败')) },
    );

    await withHost(
      async (host) => {
        expect(await dispatchControl(host, request('fixture.read'))).toMatchObject({
          error: { code: -32000, data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
        expect(handled).toEqual([]);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('owner handler 自身错误不归一化成 control unavailable', async () => {
    const registry = createPluginContributionRegistry();
    const ownerError = new Error('fixture owner failure');
    const plugin = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    registry.register(plugin, 'lifecycle', 'fixture-user', {
      openUser: () => ({ close() {} }),
    });
    registry.register(
      plugin,
      'control',
      'fixture.read',
      controlContribution(
        ['fixture.read'],
        async () => {
          throw ownerError;
        },
        { dataScope: 'user' },
      ),
    );

    await withHost(
      async (host) => {
        await expect(callPluginControl(host, request('fixture.read').params)).rejects.toBe(
          ownerError,
        );
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('调用等到 lifecycle 附加完成才进入新 generation handler', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    const second = { ...first, generation: 2 };
    registerScopedControl(registry, first, [], []);

    await withHost(
      async (host) => {
        await dispatchControl(host, request('fixture.read'));
        await registry.drain(first);
        let entered!: () => void;
        const hookEntered = new Promise<void>((resolve) => void (entered = resolve));
        let release!: () => void;
        const hookGate = new Promise<void>((resolve) => void (release = resolve));
        let readyHandle: PluginDataScopeHandle | undefined;
        let handlerCalls = 0;
        registry.beginActivation(second);
        registry.register(second, 'lifecycle', 'fixture-user', {
          async openUser(context: { readonly scope: PluginDataScopeHandle }) {
            readyHandle = context.scope;
            entered();
            await hookGate;
            return { close() {} };
          },
        });
        registry.register(
          second,
          'control',
          'fixture.read',
          controlContribution(
            ['fixture.read'],
            async (context) => {
              handlerCalls += 1;
              return { same: context.userScope === readyHandle };
            },
            { dataScope: 'user' },
          ),
        );
        const activation = registry.completeActivation(second);
        await hookEntered;
        const calling = dispatchControl(host, request('fixture.read'));
        await Promise.resolve();
        expect(handlerCalls).toBe(0);

        release();
        await activation;
        expect(await calling).toMatchObject({ result: { same: true } });
        expect(handlerCalls).toBe(1);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });

  it('等待 lifecycle 时被 revoke 的 generation 不得进入 handler', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: OWNER_ID, version: '1.0.0', generation: 1 };
    const second = { ...first, generation: 2 };
    registerScopedControl(registry, first, [], []);

    await withHost(
      async (host) => {
        await dispatchControl(host, request('fixture.read'));
        await registry.drain(first);
        let entered!: () => void;
        const hookEntered = new Promise<void>((resolve) => void (entered = resolve));
        let release!: () => void;
        const hookGate = new Promise<void>((resolve) => void (release = resolve));
        let handlerCalls = 0;
        registry.beginActivation(second);
        registry.register(second, 'lifecycle', 'fixture-user', {
          async openUser() {
            entered();
            await hookGate;
            return { close() {} };
          },
        });
        registry.register(
          second,
          'control',
          'fixture.read',
          controlContribution(['fixture.read'], async () => void (handlerCalls += 1), {
            dataScope: 'user',
          }),
        );
        const activation = registry.completeActivation(second);
        await hookEntered;
        const calling = dispatchControl(host, request('fixture.read'));
        const draining = registry.drain(second);
        release();

        await expect(activation).rejects.toThrow();
        await expect(draining).resolves.toMatchObject({ state: 'disabled' });
        expect(await calling).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
        expect(handlerCalls).toBe(0);
      },
      { pluginCatalog: catalogOf('active'), pluginContributions: registry },
    );
  });
});
