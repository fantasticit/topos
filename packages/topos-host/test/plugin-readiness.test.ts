/**
 * 插件自报就绪状态并进 `plugin.list` 的 `needsConfig`（`topos-plugin-readiness-status`）。
 *
 * 只用合成插件：平台不认识任何具体插件，自报的那句话原样搬运、不解释。
 */
import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { pluginReadinessTextOf } from '@/plugin-readiness.js';
import { controlContribution, type PluginControlContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const STATUS = 'fixture.status';
const MISSING = '尚未找到所需的外部程序。请在本插件的配置页中指定位置。';

const CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({
    id: '@fixture/self-reporting',
    key: 'self-reporting',
    controls: [STATUS],
    readiness: STATUS,
  }),
  syntheticPluginManifest({ id: '@fixture/silent', key: 'silent', controls: [STATUS] }),
]);

function registryWith(answer: PluginControlContribution['handle']) {
  const registry = createPluginContributionRegistry();
  for (const id of ['@fixture/self-reporting', '@fixture/silent']) {
    registry.register(
      { id, version: '0.0.1', generation: 1 },
      'control',
      STATUS,
      controlContribution([STATUS], answer),
    );
  }
  return registry;
}

async function needsConfigOf(
  answer: PluginControlContribution['handle'],
  disabled: readonly string[] = [],
): Promise<Readonly<Record<string, string | undefined>>> {
  let rows: Readonly<Record<string, string | undefined>> = {};
  await withHost(
    async (host) => {
      for (const key of disabled) {
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.set-enabled',
          params: { pluginId: `@fixture/${key}`, enabled: false },
        });
      }
      const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 2, method: 'plugin.list' });
      const result = ('result' in reply ? reply.result : []) as readonly {
        readonly capability: { readonly key: string };
        readonly enablement: { readonly needsConfig?: string };
      }[];
      rows = Object.fromEntries(
        result.map((row) => [row.capability.key, row.enablement.needsConfig]),
      );
    },
    { pluginCatalog: CATALOG, pluginContributions: registryWith(answer) },
  );
  return rows;
}

describe('plugin.list 并入插件自报的就绪缺口', () => {
  it('自报差一件事 → 那句话原样进 needsConfig；没登记的插件不被询问', async () => {
    const handle = vi.fn(async () => ({ ready: false, needsConfig: MISSING }));
    const rows = await needsConfigOf(handle);

    expect(rows['self-reporting']).toBe(MISSING);
    expect(rows.silent).toBeUndefined();
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledWith(expect.anything(), STATUS, {});
  });

  it('自报就绪 → 没有 needsConfig', async () => {
    expect((await needsConfigOf(async () => ({ ready: true })))['self-reporting']).toBeUndefined();
  });

  it('停用的插件不被询问，也没有 needsConfig', async () => {
    const handle = vi.fn(async () => ({ ready: false, needsConfig: MISSING }));
    const rows = await needsConfigOf(handle, ['self-reporting']);

    expect(rows['self-reporting']).toBeUndefined();
    expect(handle).not.toHaveBeenCalled();
  });

  it.each([
    ['抛错', async () => Promise.reject(new Error('boom'))],
    ['答复形状认不出', async () => ({ ready: false })],
  ])('%s → 当作不知道：不写 needsConfig，列表照常返回', async (_label, answer) => {
    expect((await needsConfigOf(answer))['self-reporting']).toBeUndefined();
  });

  it('答得太慢 → 有界等待后当作不知道，并中止那次调用', async () => {
    let aborted: AbortSignal | undefined;
    const handle: PluginControlContribution['handle'] = (context) => {
      aborted = context.signal;
      return new Promise(() => undefined);
    };
    await withHost(
      async (host) => {
        const manifest = CATALOG[0]!.manifest;
        expect(await pluginReadinessTextOf(host, manifest, 20)).toBeUndefined();
        expect(aborted?.aborted).toBe(true);
      },
      { pluginCatalog: CATALOG, pluginContributions: registryWith(handle) },
    );
  });

  it('上一次询问还没回来（插件不理中止信号）→ 不再发起新的，复用在途那一次', async () => {
    const handle = vi.fn<PluginControlContribution['handle']>(() => new Promise(() => undefined));
    await withHost(
      async (host) => {
        const manifest = CATALOG[0]!.manifest;
        for (let round = 0; round < 3; round += 1) {
          expect(await pluginReadinessTextOf(host, manifest, 10)).toBeUndefined();
        }
        expect(handle).toHaveBeenCalledTimes(1);
      },
      { pluginCatalog: CATALOG, pluginContributions: registryWith(handle) },
    );
  });

  it('上一次回来之后再问 → 发起新的一次', async () => {
    const handle = vi.fn(async () => ({ ready: true }));
    await withHost(
      async (host) => {
        const manifest = CATALOG[0]!.manifest;
        await pluginReadinessTextOf(host, manifest);
        await pluginReadinessTextOf(host, manifest);
        expect(handle).toHaveBeenCalledTimes(2);
      },
      { pluginCatalog: CATALOG, pluginContributions: registryWith(handle) },
    );
  });
});
