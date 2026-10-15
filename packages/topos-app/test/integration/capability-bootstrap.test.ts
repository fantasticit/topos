/**
 * Wire：**首轮拉取真的问了一次插件开关表**（`plugin.list` 的启用栏）。
 *
 * 不问的后果没有任何现象——插件页上那一组永远是空的，而用户只会以为这台机器上
 * 没有那八块能力。它与插件表同为进程级，因此在同一层拉一次。
 */
import { describe, expect, it } from 'vitest';

import { bootstrapHost } from '@/app/composition/host-commands.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

import { createFakeHost } from '../fake-host.js';
import { pluginListWireOf } from '../plugin-list-wire.js';

const ROWS = [
  {
    id: 'fixture-foundation',
    packageName: '@fixture/plugin-foundation',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'fixture-secondary',
    packageName: '@fixture/plugin-secondary',
    enabled: true,
    selfEnabled: true,
  },
];

function hostWithCapabilities(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method: string, params?: Record<string, unknown>) => {
    await inner(method, params);
    if (method === 'plugin.list') {
      return pluginListWireOf(ROWS);
    }
    return inner(method, params);
  };
  return host;
}

describe('首轮拉取带上插件开关表', () => {
  it('问过 plugin.list，并把启用栏灌进状态', async () => {
    const host = hostWithCapabilities();
    const seen: CapabilityRow[] = [];

    await bootstrapHost(host, (action: LiveAction) => {
      if (action.type === 'hydrate' && action.capabilities !== undefined) {
        seen.push(...action.capabilities);
      }
    });

    expect(host.calls.filter((call) => call.method === 'plugin.list')).toHaveLength(1);
    expect(seen.map((one) => one.id)).toEqual(['fixture-foundation', 'fixture-secondary']);
  });

  /**
   * **老宿主不认这条方法时不许把首轮拉取整个带塌。** 那一栏空着是可接受的降级；
   * 首轮拉取失败则会让一台其实有工作区的机器弹出"建一个工作区"的引导。
   */
  it('宿主不认这条方法时那一栏空着，而其余照常拉完', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method: string, params?: Record<string, unknown>) => {
      if (method === 'plugin.list') {
        throw new Error('Method not found');
      }
      return inner(method, params);
    };
    let bootstrapped = false;

    await bootstrapHost(host, (action: LiveAction) => {
      if (action.type === 'hydrate' && action.bootstrapped === true) {
        bootstrapped = true;
      }
    });

    expect(bootstrapped).toBe(true);
  });
});
