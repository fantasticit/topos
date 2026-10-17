import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readDisabledCapabilities, writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import { backgroundServiceContribution, controlContribution } from '@topos/plugin-node-api';
import {
  activatePlugin,
  createPluginContributionRegistry,
  pluginPackageDigest,
  ScopeExpiredError,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
} from '@topos/plugin-runtime';

import { openHostPluginSessionScope } from '@/plugin-data-scopes.js';

import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

interface CapabilityRowShape {
  readonly id: string;
  readonly packageName: string;
  readonly enabled: boolean;
  readonly pinned?: string;
  readonly lockedBy?: string;
  readonly blockedBy?: string;
}

/** 钉死项必需依赖一个普通插件。 */
const PINNED_CONSUMER_CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: '@fixture/foundation', key: 'foundation' }),
  syntheticPluginManifest({
    id: '@fixture/pinned-consumer',
    key: 'pinned-consumer',
    pinnedReason: '平台测试需要验证固定启用。',
    dependencies: [{ id: '@fixture/foundation', range: '0.0.1', required: true }],
  }),
]);

const PLUGIN_CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: '@fixture/base', key: 'base' }),
  syntheticPluginManifest({
    id: '@fixture/dependent',
    key: 'dependent',
    requires: ['@fixture/base'],
    environmentKey: 'TOPOS_FIXTURE_DEPENDENT',
  }),
  syntheticPluginManifest({
    id: '@fixture/pinned',
    key: 'pinned',
    pinnedReason: '平台测试需要验证固定启用。',
  }),
  syntheticPluginManifest({ id: '@fixture/independent', key: 'independent' }),
]);

interface PluginListRowShape {
  readonly id: string;
  readonly capability: { readonly key: string };
  readonly enablement: Omit<CapabilityRowShape, 'id' | 'packageName'>;
}

/** 按能力键标识（与落盘偏好同一个键）。 */
function rowsOf(value: unknown): CapabilityRowShape[] {
  return (value as readonly PluginListRowShape[]).map((row) => ({
    id: row.capability.key,
    packageName: row.id,
    ...row.enablement,
  }));
}

async function list(host: Parameters<typeof dispatchControl>[0]): Promise<CapabilityRowShape[]> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
  if (!('result' in reply)) {
    throw new Error('plugin.list 没有回结果');
  }
  return rowsOf(reply.result);
}

function rowOf(rows: readonly CapabilityRowShape[], id: string): CapabilityRowShape {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`清单里没有 ${id}`);
  }
  return found;
}

function lifecycleResource(kind: string, generation: number, opened: string[], closed: string[]) {
  const key = `${kind}:${String(generation)}`;
  opened.push(key);
  return { close: () => void closed.push(key) };
}

async function optionalDependencyRuntime() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-host-optional-dependency-'));
  const manifests = [
    syntheticPluginManifest({ id: '@fixture/provider', key: 'provider' }),
    syntheticPluginManifest({
      id: '@fixture/consumer',
      key: 'consumer',
      dependencies: [{ id: '@fixture/provider', range: '0.0.1', required: false }],
    }),
  ];
  const entries: BundledPluginCatalog['entries'][number][] = [];
  for (const manifest of manifests) {
    const key = manifest.capability.key;
    const packageRoot = path.join(root, 'packages', key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export function activate() {}\n');
    entries.push({
      manifest,
      packageRoot: `packages/${key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: key,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: manifest.capability.dependencies.map((dependency) => dependency.id),
    });
  }
  const runtime = await startPluginRuntimeHost({
    bundled: { root, catalog: { version: 1, profile: 'fixture', entries } },
  });
  return { root, runtime };
}

describe('plugin.list / plugin.set-enabled', () => {
  it('旧的 capability.* 管理方法已退役，按未知方法拒绝', async () => {
    await withHost(
      async (host) => {
        for (const method of ['capability.list', 'capability.set', 'capability.set-model']) {
          const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 9, method, params: {} });
          expect('error' in reply && reply.error.code).toBe(-32601);
        }
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('目录中的插件全部列出且缺省启用', async () => {
    await withHost(
      async (host) => {
        const rows = await list(host);

        expect(rows.map((one) => one.id)).toEqual(['base', 'independent', 'pinned', 'dependent']);
        expect(rows.every((one) => one.enabled)).toBe(true);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('停用一项后回执、落盘偏好与再次读取保持一致', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/independent', enabled: false },
        });

        expect('result' in reply && rowsOf(reply.result).length).toBe(4);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual(['independent']);
        expect(rowOf(await list(host), 'independent').enabled).toBe(false);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('能力切换同步停止并重新启动该插件的后台服务', async () => {
    const registry = createPluginContributionRegistry();
    let starts = 0;
    let closes = 0;
    const activationSets: string[][] = [];
    registry.register(
      { id: '@fixture/independent', version: '0.0.1', generation: 1 },
      'background-service',
      'fixture-service',
      backgroundServiceContribution(() => {
        starts += 1;
        return { close: () => void (closes += 1) };
      }),
    );
    await withHost(
      async (host) => {
        expect(starts).toBe(1);
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 20,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/independent', enabled: false },
        });
        expect(closes).toBe(1);

        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 21,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/independent', enabled: true },
        });
        expect(starts).toBe(2);
      },
      {
        pluginCatalog: PLUGIN_CATALOG,
        pluginContributions: registry,
        pluginActivationControl: {
          setEnabledPluginIds(ids) {
            activationSets.push([...ids].sort());
            return Promise.resolve();
          },
        },
      },
    );
    expect(activationSets).toEqual([
      ['@fixture/base', '@fixture/dependent', '@fixture/pinned'],
      ['@fixture/base', '@fixture/dependent', '@fixture/independent', '@fixture/pinned'],
    ]);
  });

  it('能力 RPC 经真实 runtime 控制器动态投影 optional 消费方状态', async () => {
    const { root, runtime } = await optionalDependencyRuntime();
    const initialCatalog = runtime.catalog;
    const pluginRow = async (host: Parameters<typeof list>[0], pluginId: string) => {
      const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 24, method: 'plugin.list' });
      if (!('result' in reply)) {
        throw new Error('plugin.list 没有回结果');
      }
      const rows = reply.result as readonly {
        readonly id: string;
        readonly state: string;
        readonly code?: string;
      }[];
      return rows.find((row) => row.id === pluginId);
    };
    try {
      await withHost(
        async (host) => {
          const before = await pluginRow(host, '@fixture/consumer');
          expect(before?.state).toBe('active');
          expect(before?.code).toBeUndefined();

          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 25,
            method: 'plugin.set-enabled',
            params: { pluginId: '@fixture/provider', enabled: false },
          });
          // 可选依赖缺席不算降级：仍 active，但诊断码经 plugin.list 动态投影出来。
          const during = await pluginRow(host, '@fixture/consumer');
          expect(during?.state).toBe('active');
          expect(during?.code).toBe('PLUGIN_OPTIONAL_DEPENDENCY_MISSING');
          expect(
            initialCatalog.find((entry) => entry.manifest.id === '@fixture/consumer')?.state,
          ).toBe('active');

          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 26,
            method: 'plugin.set-enabled',
            params: { pluginId: '@fixture/provider', enabled: true },
          });
          const after = await pluginRow(host, '@fixture/consumer');
          expect(after?.state).toBe('active');
          expect(after?.code).toBeUndefined();
        },
        {
          pluginCatalog: runtime.catalog,
          pluginContributions: runtime.registry,
          pluginActivationControl: runtime,
        },
      );
    } finally {
      await runtime.revoke();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('能力 RPC 停用立即排空旧 generation，重新启用后只留下新 generation', async () => {
    const registry = createPluginContributionRegistry();
    const pluginId = '@fixture/independent';
    const manifest = syntheticPluginManifest({
      id: pluginId,
      key: 'independent',
      controls: ['ping'],
      lifecycles: [{ id: 'main' }],
    });
    const catalog = syntheticPluginCatalog([manifest]);
    let generation = 1;
    const opened: string[] = [];
    const closed: string[] = [];
    const activate = () =>
      activatePlugin({
        manifest,
        generation,
        contributionSink: registry,
        activate(registrar) {
          registrar.register('lifecycle', 'main', {
            openUser: () => lifecycleResource('user', generation, opened, closed),
            openWorkspace: () => lifecycleResource('workspace', generation, opened, closed),
            openSession: () => lifecycleResource('session', generation, opened, closed),
          });
          registrar.register(
            'control',
            'ping',
            controlContribution(['ping'], async () => generation),
          );
        },
      });
    let activation: Awaited<ReturnType<typeof activatePlugin>> | undefined = await activate();
    const activationControl = {
      async setEnabledPluginIds(ids: ReadonlySet<string>) {
        if (!ids.has(pluginId) && activation !== undefined) {
          await activation.revoke();
          activation = undefined;
          return;
        }
        if (ids.has(pluginId) && activation === undefined) {
          generation += 1;
          activation = await activate();
        }
      },
    };
    try {
      await withHost(
        async (host) => {
          await host.createWorkspace('w', '工作空间');
          await host.createSession('s', 'w');
          const session = await openHostPluginSessionScope(host, 'w', 's');
          const stale = session!.scopeOf(pluginId);
          expect(opened).toEqual(['user:1', 'workspace:1', 'session:1']);

          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 22,
            method: 'plugin.set-enabled',
            params: { pluginId: '@fixture/independent', enabled: false },
          });
          expect(() => stale.assertActive()).toThrowError(ScopeExpiredError);
          expect([...closed].sort()).toEqual(['session:1', 'user:1', 'workspace:1']);
          expect(registry.list('control')).toEqual([]);

          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 23,
            method: 'plugin.set-enabled',
            params: { pluginId: '@fixture/independent', enabled: true },
          });
          const reattached = await openHostPluginSessionScope(host, 'w', 's');
          expect(reattached).toBe(session);
          expect(opened.slice(-3)).toEqual(['user:2', 'workspace:2', 'session:2']);
          expect(reattached!.scopeOf(pluginId).assertActive().plugin.generation).toBe(2);
          expect(registry.list('control')[0]?.plugin.generation).toBe(2);
        },
        {
          pluginCatalog: catalog,
          pluginContributions: registry,
          pluginActivationControl: activationControl,
        },
      );
    } finally {
      await activation?.revoke();
    }
  });

  it('停用地基时回执立即给出依赖阻断关系', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/base', enabled: false },
        });
        const rows = rowsOf('result' in reply ? reply.result : []);

        expect(rowOf(rows, 'base').enabled).toBe(false);
        expect(rowOf(rows, 'dependent').enabled).toBe(false);
        expect(rowOf(rows, 'dependent').blockedBy).toBe('@fixture/base');
        expect(rowOf(rows, 'independent').enabled).toBe(true);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('固定启用项拒绝写入停用偏好', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 4,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/pinned', enabled: false },
        });

        expect('error' in reply && reply.error.message.length > 0).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /** 用户裁决 2026-10-11：钉死项永远开启，环境变量对它不起作用。 */
  it('钉死项不受环境变量关闭，拨动时按钉死拒绝而不是按环境变量锁定', async () => {
    await withHost(
      async (host) => {
        const row = rowOf(await list(host), 'pinned-env');
        expect(row.enabled).toBe(true);
        expect(row.lockedBy).toBeUndefined();

        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 10,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/pinned-env', enabled: false },
        });
        expect('error' in reply && (reply.error.data as { code?: string } | undefined)?.code).toBe(
          'PLUGIN_PINNED',
        );
      },
      {
        env: { TOPOS_FIXTURE_PINNED: '0' },
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({
            id: '@fixture/pinned-env',
            key: 'pinned-env',
            pinnedReason: '平台测试需要验证固定启用。',
            environmentKey: 'TOPOS_FIXTURE_PINNED',
          }),
        ]),
      },
    );
  });

  it('enabled 不是布尔（漏传、字符串）一律按参数错误拒绝，不当成关', async () => {
    await withHost(
      async (host) => {
        for (const params of [
          { pluginId: '@fixture/independent' },
          { pluginId: '@fixture/independent', enabled: 'false' },
          { pluginId: '@fixture/independent', enabled: 0 },
        ]) {
          const reply = await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 11,
            method: 'plugin.set-enabled',
            params,
          });
          expect('error' in reply && reply.error.code).toBe(-32602);
        }
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  /** 钉死项永远开启（用户裁决 2026-10-11）延伸到它的必需依赖：用户关不掉，states 与运行集合不分岔。 */
  it('钉死项的必需依赖：旧偏好关着也照常开启，行上说出被谁钉住', async () => {
    await withHost(
      async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['foundation']));
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 14,
          method: 'plugin.list',
        });
        const rows = ('result' in reply ? reply.result : []) as readonly {
          id: string;
          enablement: { enabled: boolean; requiredBy?: readonly string[] };
        }[];
        const foundation = rows.find((row) => row.id === '@fixture/foundation')?.enablement;
        expect(foundation).toMatchObject({
          enabled: true,
          requiredBy: ['@fixture/pinned-consumer'],
        });
        expect(rows.find((row) => row.id === '@fixture/pinned-consumer')?.enablement.enabled).toBe(
          true,
        );
      },
      { pluginCatalog: PINNED_CONSUMER_CATALOG },
    );
  });

  it('钉死项的必需依赖拒绝停用且不写盘；重新启用照常', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 12,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/foundation', enabled: false },
        });
        expect('error' in reply && (reply.error.data as { code?: string } | undefined)?.code).toBe(
          'PLUGIN_REQUIRED_BY_PINNED',
        );
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);

        const enable = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 13,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/foundation', enabled: true },
        });
        expect('result' in enable).toBe(true);
      },
      { pluginCatalog: PINNED_CONSUMER_CATALOG },
    );
  });

  it('环境变量锁定项拒绝用户覆盖', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'dependent').lockedBy).toBe('TOPOS_FIXTURE_DEPENDENT');
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 5,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/dependent', enabled: true },
        });

        expect('error' in reply).toBe(true);
      },
      {
        env: { TOPOS_FIXTURE_DEPENDENT: '0' },
        pluginCatalog: PLUGIN_CATALOG,
      },
    );
  });

  it('无关环境变量不会锁住插件', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'independent').lockedBy).toBeUndefined();
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 6,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/independent', enabled: false },
        });

        expect('result' in reply).toBe(true);
      },
      { env: { TOPOS_UNRELATED: '0' }, pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('未知标识当场拒绝且不写盘', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 7,
          method: 'plugin.set-enabled',
          params: { pluginId: '@fixture/missing', enabled: false },
        });

        expect('error' in reply).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });
});
