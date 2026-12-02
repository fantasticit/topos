/**
 * P2-8 来源额度快照的宿主落点，穿过真实 Host 与控制面入口 `session.engines.quota`：
 *
 * - 只调声明了 `sessionEngines[].quota` 的引擎；拥有者与引擎标识由宿主盖章，插件自报的被丢弃。
 * - 快照闭合解析（未知有效性按暂不可用）；同一拥有者同一来源只留第一条。
 * - 一家失败只缺它自己并带回稳定错误码；没有任何声明时两格皆空、不调任何 control。
 *
 * 夹具一律中性（示例插件甲 / 乙）；断言落在答复结构上，不断言文案。
 */
import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { controlContribution, type PluginIdentity } from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { provisionModel, withHost } from '@test/support.js';

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
const A: PluginIdentity = { id: '@fixture/quota-a', version: '0.0.1', generation: 1 };
const B: PluginIdentity = { id: '@fixture/quota-b', version: '0.0.1', generation: 1 };
const C: PluginIdentity = { id: '@fixture/quota-c', version: '0.0.1', generation: 1 };

const keyOf = (plugin: PluginIdentity) => plugin.id.split('/')[1]!;
const modelsOf = (plugin: PluginIdentity) => `${keyOf(plugin)}.engines.models`;
const quotaOf = (plugin: PluginIdentity) => `${keyOf(plugin)}.engines.quota`;

/** `withQuota: false` 的插件只声明引擎、不声明额度 control。 */
function manifestOf(plugin: PluginIdentity, withQuota: boolean): ToposPluginManifest {
  const key = keyOf(plugin);
  return parseToposPluginManifest(
    JSON.stringify({
      name: plugin.id,
      version: plugin.version,
      toposPlugin: {
        protocol: '1.14',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key,
          title: key,
          description: `${key} fixture`,
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [modelsOf(plugin), ...(withQuota ? [quotaOf(plugin)] : [])],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: [],
          brandIcons: [{ id: 'seed', src: ICON }],
          sessionEngines: [
            {
              id: `engine-${key}`,
              title: `示例引擎 ${key}`,
              brandIcon: 'seed',
              models: modelsOf(plugin),
              ...(withQuota ? { quota: quotaOf(plugin) } : {}),
              permissionLevels: ['ask-outside'],
            },
          ],
        },
      },
    }),
  );
}

const CATALOG: readonly PluginRuntimeCatalogEntry[] = [
  manifestOf(A, true),
  manifestOf(B, true),
  manifestOf(C, false),
].map((manifest) => ({
  manifest,
  source: 'bundled',
  nativeCapabilities: [],
  packageRoot: `/fixture/${manifest.id}`,
  digest: `fixture:${manifest.id}`,
  state: 'active',
}));

function fixture() {
  const registry = createPluginContributionRegistry();
  const answers = new Map<string, unknown>();
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  for (const plugin of [A, B, C]) {
    for (const method of [modelsOf(plugin), quotaOf(plugin)]) {
      registry.register(
        plugin,
        'control',
        method,
        controlContribution([method], async (_context, _method, params) => {
          calls.push({ method, params });
          const value = answers.get(method);
          if (value instanceof Error) {
            throw value;
          }
          return value ?? { quotas: [] };
        }),
      );
    }
  }
  return { registry, answers, calls };
}

async function prepared(host: ToposHost): Promise<void> {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
}

async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result as Record<string, unknown>;
}

const SNAPSHOT = {
  sourceId: 'source-a',
  state: 'available',
  window: 'week',
  remainingPercent: 64,
  resetsAt: 1_700_000_000_000,
  capturedAt: 1_699_000_000_000,
};

describe('session.engines.quota', () => {
  it('只调声明了额度的引擎；拥有者与引擎标识由宿主盖章，自报的被丢弃；未知有效性按暂不可用', async () => {
    const f = fixture();
    f.answers.set(quotaOf(A), {
      quotas: [
        { ...SNAPSHOT, owner: '@fixture/forged', engineId: 'forged' },
        // 同一来源第二条被丢弃。
        { ...SNAPSHOT, remainingPercent: 3 },
      ],
    });
    f.answers.set(quotaOf(B), { quotas: [{ sourceId: 'source-b', state: 'future-state' }] });
    await withHost(
      async (host) => {
        await prepared(host);
        const result = await rpc(host, 'session.engines.quota', { workspaceId: 'w1' });
        expect(result.failures).toEqual([]);
        expect(result.quotas).toEqual([
          { owner: A.id, engineId: 'engine-quota-a', ...SNAPSHOT },
          { owner: B.id, engineId: 'engine-quota-b', sourceId: 'source-b', state: 'unavailable' },
        ]);
        expect(f.calls.map((one) => one.method)).toEqual([quotaOf(A), quotaOf(B)]);
        expect(f.calls[0]?.params).toEqual({ workspaceId: 'w1', engineId: 'engine-quota-a' });
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('一家抛错或答复不合形：只缺它自己并带回稳定错误码，另一家照常', async () => {
    for (const broken of [new Error('读取失败'), { quotas: 'x' }, [SNAPSHOT]]) {
      const f = fixture();
      f.answers.set(quotaOf(A), { quotas: [SNAPSHOT] });
      f.answers.set(quotaOf(B), broken);
      await withHost(
        async (host) => {
          await prepared(host);
          const result = await rpc(host, 'session.engines.quota', { workspaceId: 'w1' });
          expect((result.quotas as readonly { owner: string }[]).map((one) => one.owner)).toEqual([
            A.id,
          ]);
          expect(result.failures).toEqual([
            { owner: B.id, engineId: 'engine-quota-b', code: expect.any(String) },
          ]);
        },
        { pluginContributions: f.registry, pluginCatalog: CATALOG },
      );
    }
  });

  it('没有任何插件声明额度：两格皆空，不调用任何 control', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        expect(await rpc(host, 'session.engines.quota', { workspaceId: 'w1' })).toEqual({
          quotas: [],
          failures: [],
        });
        expect(f.calls).toEqual([]);
      },
      { pluginContributions: f.registry },
    );
  });
});
