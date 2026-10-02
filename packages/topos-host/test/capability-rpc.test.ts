import { describe, expect, it } from 'vitest';

import { readDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import { backgroundServiceContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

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

async function list(host: Parameters<typeof dispatchControl>[0]): Promise<CapabilityRowShape[]> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'capability.list' });
  if (!('result' in reply)) {
    throw new Error('capability.list 没有回结果');
  }
  return reply.result as CapabilityRowShape[];
}

function rowOf(rows: readonly CapabilityRowShape[], id: string): CapabilityRowShape {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`清单里没有 ${id}`);
  }
  return found;
}

describe('capability.list / capability.set', () => {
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
          method: 'capability.set',
          params: { id: 'independent', enabled: false },
        });

        expect('result' in reply && (reply.result as CapabilityRowShape[]).length).toBe(4);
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
          method: 'capability.set',
          params: { id: 'independent', enabled: false },
        });
        expect(closes).toBe(1);

        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 21,
          method: 'capability.set',
          params: { id: 'independent', enabled: true },
        });
        expect(starts).toBe(2);
      },
      { pluginCatalog: PLUGIN_CATALOG, pluginContributions: registry },
    );
  });

  it('停用地基时回执立即给出依赖阻断关系', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: 'capability.set',
          params: { id: 'base', enabled: false },
        });
        const rows = ('result' in reply ? reply.result : []) as CapabilityRowShape[];

        expect(rowOf(rows, 'base').enabled).toBe(false);
        expect(rowOf(rows, 'dependent').enabled).toBe(false);
        expect(rowOf(rows, 'dependent').blockedBy).toBe('base');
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
          method: 'capability.set',
          params: { id: 'pinned', enabled: false },
        });

        expect('error' in reply && reply.error.message.length > 0).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });

  it('环境变量锁定项拒绝用户覆盖', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'dependent').lockedBy).toBe('TOPOS_FIXTURE_DEPENDENT');
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 5,
          method: 'capability.set',
          params: { id: 'dependent', enabled: true },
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
          method: 'capability.set',
          params: { id: 'independent', enabled: false },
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
          method: 'capability.set',
          params: { id: 'missing', enabled: false },
        });

        expect('error' in reply).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
      },
      { pluginCatalog: PLUGIN_CATALOG },
    );
  });
});
