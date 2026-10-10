import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, ScopeExpiredError } from '@topos/plugin-runtime';

import {
  closeHostPluginDataScopes,
  closeHostPluginSessionScope,
  openHostPluginRunScope,
  openHostPluginUserScope,
  openHostPluginWorkspaceScope,
} from '@/plugin-data-scopes.js';
import type { ToposHost } from '@/host.js';

describe('Host 插件四层生命周期', () => {
  it('并发关闭共享同一门闩，立即失效既有句柄并拒绝迟到打开', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/closing-latch', version: '1.0.0', generation: 1 };
    let releaseWorkspace!: () => void;
    let enteredWorkspace!: () => void;
    let markQuiesced!: () => void;
    const workspaceGate = new Promise<void>((resolve) => {
      releaseWorkspace = resolve;
    });
    const workspaceEntered = new Promise<void>((resolve) => {
      enteredWorkspace = resolve;
    });
    const quiesced = new Promise<void>((resolve) => {
      markQuiesced = resolve;
    });
    registry.register(plugin, 'lifecycle', 'main', {
      openUser: () => ({ quiesce: markQuiesced, close() {} }),
      async openWorkspace() {
        enteredWorkspace();
        await workspaceGate;
        return { close() {} };
      },
    });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;
    const user = await openHostPluginUserScope(host);
    const pendingWorkspace = openHostPluginWorkspaceScope(host, 'pending');
    await workspaceEntered;

    const first = closeHostPluginDataScopes(host);
    const second = closeHostPluginDataScopes(host);
    expect(second).toBe(first);
    const closing = expect(first).rejects.toBeInstanceOf(AggregateError);
    const rejectedWorkspace = expect(pendingWorkspace).rejects.toBeInstanceOf(ScopeExpiredError);
    await quiesced;
    expect(() => user?.scopeOf(plugin.id).assertActive()).toThrowError(ScopeExpiredError);
    await expect(openHostPluginRunScope(host, 'late', 'late', 'late')).rejects.toThrow(
      'Host 插件数据作用域正在关闭',
    );

    releaseWorkspace();
    await rejectedWorkspace;
    await closing;
  });

  it('收场按父到子静默所有层，再按子到父关闭所有层', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/quiesce', version: '1.0.0', generation: 1 };
    const order: string[] = [];
    const resource = (kind: string) => ({
      quiesce() {
        order.push(`quiesce:${kind}`);
      },
      close() {
        order.push(`close:${kind}`);
      },
    });
    registry.register(plugin, 'lifecycle', 'main', {
      openUser: () => resource('user'),
      openWorkspace: () => resource('workspace'),
      openSession: () => resource('session'),
      openRun: () => resource('run'),
    });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;

    await openHostPluginRunScope(host, 'w1', 's1', 'r1');
    await closeHostPluginDataScopes(host);

    expect(order).toEqual([
      'quiesce:user',
      'quiesce:workspace',
      'quiesce:session',
      'quiesce:run',
      'close:run',
      'close:session',
      'close:workspace',
      'close:user',
    ]);
  });

  it('任一层静默或关闭失败仍回收其余层，并聚合报告失败', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/failure', version: '1.0.0', generation: 1 };
    const order: string[] = [];
    const resource = (kind: string, fail?: 'quiesce' | 'close') => ({
      quiesce() {
        order.push(`quiesce:${kind}`);
        if (fail === 'quiesce') {
          throw new Error(`静默失败：${kind}`);
        }
      },
      close() {
        order.push(`close:${kind}`);
        if (fail === 'close') {
          throw new Error(`关闭失败：${kind}`);
        }
      },
    });
    registry.register(plugin, 'lifecycle', 'main', {
      openUser: () => resource('user'),
      openWorkspace: () => resource('workspace', 'quiesce'),
      openSession: () => resource('session'),
      openRun: () => resource('run', 'close'),
    });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;

    await openHostPluginRunScope(host, 'w1', 's1', 'r1');
    const closing = closeHostPluginDataScopes(host);
    await expect(closing).rejects.toBeInstanceOf(AggregateError);

    expect(order).toEqual([
      'quiesce:user',
      'quiesce:workspace',
      'quiesce:session',
      'quiesce:run',
      'close:run',
      'close:session',
      'close:workspace',
      'close:user',
    ]);
    expect(closeHostPluginDataScopes(host)).toBe(closing);
    await expect(closeHostPluginDataScopes(host)).rejects.toBeInstanceOf(AggregateError);
  });

  it('同一产品会话复用 session 层，run 独立；关闭会话会排空仍打开的 run', async () => {
    const registry = createPluginContributionRegistry();
    const provider = { id: '@fixture/provider', version: '0.0.1', generation: 1 };
    const consumer = { id: '@fixture/consumer', version: '0.0.1', generation: 1 };
    registry.register(provider, 'provided-slot', '@fixture/provider.executors', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(consumer, 'consumed-slot', '@fixture/provider.executors', { provider: true });
    const host = {
      pluginContributions: registry,
      userId: 'u1',
      process: {},
    } as ToposHost;

    const first = await openHostPluginRunScope(host, 'w1', 's1', 'r1');
    const second = await openHostPluginRunScope(host, 'w1', 's1', 'r2');
    const firstLease = first?.extensionSlots.consumers('@fixture/provider.executors')[0];
    const secondLease = second?.extensionSlots.consumers('@fixture/provider.executors')[0];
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
    const provider = { id: '@fixture/provider', version: '0.0.1', generation: 1 };
    const consumer = { id: '@fixture/consumer', version: '0.0.1', generation: 1 };
    registry.register(provider, 'provided-slot', '@fixture/provider.executors', {
      cardinality: 'many',
      scope: 'run',
    });
    registry.register(consumer, 'consumed-slot', '@fixture/provider.executors', { provider: true });
    const host = { pluginContributions: registry, userId: 'u1', process: {} } as ToposHost;

    const enabled = await openHostPluginRunScope(
      host,
      'w1',
      's1',
      'r1',
      undefined,
      new Set([provider.id, consumer.id]),
    );
    expect(enabled?.extensionSlots.consumers('@fixture/provider.executors')).toHaveLength(1);
    await enabled?.close();

    const disabled = await openHostPluginRunScope(
      host,
      'w1',
      's1',
      'r2',
      undefined,
      new Set([provider.id]),
    );
    expect(disabled?.extensionSlots.consumers('@fixture/provider.executors')).toEqual([]);
    await disabled?.close();
    await closeHostPluginDataScopes(host);
  });
});
