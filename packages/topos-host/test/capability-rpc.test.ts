/**
 * 能力块的控制面：**列出来、拨一下**。
 *
 * 与 `plugin.*` 那四条**刻意分开的命名空间**：两类插件的极性、装载方式与「停用」的
 * 后果都不一样（内核级插件缺省不加载、批一次即不可逆；能力块缺省全开、拨掉了拨得回来）。
 * 合成一条方法就得让客户端在同一张表里记住
 * 「这一半是白名单、那一半是黑名单」——本仓为「同一件事两份语义」吃过亏。
 */
import { describe, expect, it, vi } from 'vitest';
import type { KernelPluginDefinition, KernelPluginRegistry, PluginCapability } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { readDisabledCapabilities } from '@/capability-state.js';

import { withHost } from './support.js';

// 用非官方名称和不匹配能力 ID 的 owner 验真实 RPC，不将发行目录当宿主协议。
vi.mock('@topos/builtin-plugins', () => {
  const capabilities: readonly PluginCapability[] = [
    { id: 'probe-child', requires: ['probe-base'] },
    { id: 'probe-base', requires: [], envKey: 'PROBE_BASE' },
    { id: 'probe-fixed', requires: [], pinned: '固定能力' },
    {
      id: 'probe-independent',
      requires: [],
      environment: [{ key: 'PROBE_NAME', description: '实例名称' }],
    },
  ];
  const definition: KernelPluginDefinition<KernelPluginRegistry> = {
    manifest: {
      id: 'vendor:capabilities',
      version: '1.0.0',
      entry: 'index.mjs',
      registers: {
        tools: [],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
        capabilities: capabilities.map((one) => one.id),
      },
    },
    activate(registry) {
      for (const capability of capabilities) {
        registry.addCapability(capability);
      }
    },
  };
  return { BUILTIN_PLUGIN_MODULES: [definition] };
});

interface CapabilityRowShape {
  readonly id: string;
  readonly packageName: string;
  readonly enabled: boolean;
  readonly pinned?: string;
  readonly lockedBy?: string;
  readonly blockedBy?: string;
}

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
  it('列出注入目录全部能力，缺省全开', async () => {
    await withHost(async (host) => {
      const rows = await list(host);

      expect(rows.map((one) => one.id).sort()).toEqual([
        'probe-base',
        'probe-child',
        'probe-fixed',
        'probe-independent',
      ]);
      expect(rows.every((one) => one.packageName === 'vendor:capabilities')).toBe(true);
      expect(rows.every((one) => one.enabled)).toBe(true);
    });
  });

  it('拨掉一块之后回执与盘上的偏好一致，再列一次仍然是关的', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'capability.set',
        params: { id: 'probe-base', enabled: false },
      });

      expect('result' in reply && reply.result).toEqual(await list(host));
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual(['probe-base']);
      expect(rowOf(await list(host), 'probe-base').enabled).toBe(false);
    });
  });

  /**
   * **回执给的是整张表，不是被点的那一行。** 停用一块会带着别的块一起变
   * （地基那条），只回一行的话界面上其余能力要等到下次刷新才跟上——而在那之前
   * 用户看到的是一份自相矛盾的表。
   */
  it('停用基础能力时回执里依赖它的依赖能力当场变成关着，且说得出被谁带的', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'capability.set',
        params: { id: 'probe-base', enabled: false },
      });
      const rows = ('result' in reply ? reply.result : []) as CapabilityRowShape[];

      for (const id of ['probe-child']) {
        expect(rowOf(rows, id).enabled).toBe(false);
        expect(rowOf(rows, id).blockedBy).toBe('probe-base');
      }
      expect(rowOf(rows, 'probe-fixed').enabled).toBe(true);
    });
  });

  it('钉死的那几块拨不动，且拒绝时说得出理由——不是静默无视', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'capability.set',
        params: { id: 'probe-fixed', enabled: false },
      });

      expect('error' in reply && reply.error.message.length > 0).toBe(true);
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
    });
  });

  it('环境变量锁住的那一档拨不动——那是部署方的决定，界面改不了', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'probe-base').lockedBy).toBe('PROBE_BASE');
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 5,
          method: 'capability.set',
          params: { id: 'probe-base', enabled: true },
        });

        expect('error' in reply).toBe(true);
      },
      { env: { PROBE_BASE: '0' } },
    );
  });

  /**
   * **`PROBE_NAME` 是实例名，不是开关。** 一台点名带队的机器上，实例这一块照样
   * 拨得动——把它当成一道环境锁的后果是：用户在界面上再也关不掉实例，
   * 而界面给出的理由（"由环境变量 PROBE_NAME 决定"）是一句假话。
   */
  it('点名了实例的机器上，实例这一块照样拨得动', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'probe-independent').lockedBy).toBeUndefined();
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 7,
          method: 'capability.set',
          params: { id: 'probe-independent', enabled: false },
        });

        expect('result' in reply).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([
          'probe-independent',
        ]);
      },
      { env: { PROBE_NAME: 'research-brief' } },
    );
  });

  it('不认识的标识当场拒绝，不写盘', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'capability.set',
        params: { id: 'nope', enabled: false },
      });

      expect('error' in reply).toBe(true);
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
    });
  });
});
