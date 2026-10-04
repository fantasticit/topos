import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, ScopeExpiredError } from '@topos/plugin-runtime';

import {
  closeHostPluginDataScopes,
  closeHostPluginSessionScope,
  openHostPluginRunScope,
} from '@/plugin-data-scopes.js';
import type { ToposHost } from '@/host.js';

describe('Host 插件四层生命周期', () => {
  it('同一产品会话复用 session 层，run 独立；关闭会话会排空仍打开的 run', async () => {
    const registry = createPluginContributionRegistry();
    const work = { id: '@topos/plugin-work', version: '0.0.1', generation: 1 };
    const team = { id: '@topos/plugin-team', version: '0.0.1', generation: 1 };
    registry.register(work, 'provided-slot', '@topos/plugin-work.executors', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(team, 'consumed-slot', '@topos/plugin-work.executors', { provider: true });
    const host = {
      pluginContributions: registry,
      userId: 'u1',
      process: {},
    } as ToposHost;

    const first = await openHostPluginRunScope(host, 'w1', 's1', 'r1');
    const second = await openHostPluginRunScope(host, 'w1', 's1', 'r2');
    const firstLease = first?.extensionSlots.consumers('@topos/plugin-work.executors')[0];
    const secondLease = second?.extensionSlots.consumers('@topos/plugin-work.executors')[0];
    await first?.close();
    expect(() => firstLease?.value()).toThrowError(ScopeExpiredError);
    expect(secondLease?.value()).toEqual({ provider: true });

    await second?.close();
    await closeHostPluginSessionScope(host, 'w1', 's1');
    expect(() => secondLease?.value()).toThrowError(ScopeExpiredError);
    await closeHostPluginDataScopes(host);
  });

  it('相同 sessionId 在不同 workspace 中使用独立 session scope', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/lifecycle', version: '1.0.0', generation: 1 };
    const opened: string[] = [];
    registry.register(plugin, 'lifecycle', 'main', {
      openSession(context: { scope: { assertActive(): { id: string } } }) {
        opened.push(context.scope.assertActive().id);
        return { close() {} };
      },
    });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;

    const first = await openHostPluginRunScope(host, 'w1', 'same', 'r1');
    const second = await openHostPluginRunScope(host, 'w2', 'same', 'r2');

    expect(opened).toEqual(['same', 'same']);
    await first?.close();
    await second?.close();
    await closeHostPluginSessionScope(host, 'w1', 'same');
    await closeHostPluginSessionScope(host, 'w2', 'same');
    await closeHostPluginDataScopes(host);
  });

  it('run scope 只签发本轮启用插件的执行槽，停用者下一轮立即消失', async () => {
    const registry = createPluginContributionRegistry();
    const work = { id: '@topos/plugin-work', version: '0.0.1', generation: 1 };
    const team = { id: '@topos/plugin-team', version: '0.0.1', generation: 1 };
    registry.register(work, 'provided-slot', '@topos/plugin-work.executors', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(team, 'consumed-slot', '@topos/plugin-work.executors', { provider: true });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;

    const enabled = await openHostPluginRunScope(
      host,
      'w1',
      's1',
      'r1',
      undefined,
      new Set([work.id, team.id]),
    );
    expect(enabled?.extensionSlots.consumers('@topos/plugin-work.executors')).toHaveLength(1);
    await enabled?.close();

    const disabled = await openHostPluginRunScope(
      host,
      'w1',
      's1',
      'r2',
      undefined,
      new Set([work.id]),
    );
    expect(disabled?.extensionSlots.consumers('@topos/plugin-work.executors')).toEqual([]);
    await disabled?.close();
    await closeHostPluginDataScopes(host);
  });
});
