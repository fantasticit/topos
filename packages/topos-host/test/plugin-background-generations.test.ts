import { describe, expect, it, vi } from 'vitest';

import {
  backgroundServiceContribution,
  type PluginBackgroundServiceHandle,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { createPluginBackgroundServices } from '@/plugin-background-services.js';

const FIRST = { id: '@fixture/background', version: '1.0.0', generation: 1 } as const;
const SECOND = { id: '@fixture/background', version: '1.0.0', generation: 2 } as const;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function hostOf(registry: ReturnType<typeof createPluginContributionRegistry>): ToposHost {
  return {
    pluginContributions: registry,
    process: { home: '/fixture-home' },
    env: {},
    userId: 'fixture-user',
    listWorkspaces: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    createSession: vi.fn(async () => undefined),
    requireModel: vi.fn(async () => undefined),
    sessions: { get: vi.fn(() => undefined) },
    emitDesktop: () => undefined,
    onPluginNotice: () => undefined,
  } as unknown as ToposHost;
}

function handleFixture() {
  const release = vi.fn();
  const handle = { retain: vi.fn(() => release), close: vi.fn(), release };
  return handle;
}

describe('后台服务按 generation 与 revision 协调', () => {
  it('停用后又启用，期间旧那次启动迟到兑现：旧实例被关闭且不被占用，只安装新实例', async () => {
    const registry = createPluginContributionRegistry();
    const starts: ReturnType<typeof deferred<PluginBackgroundServiceHandle>>[] = [];
    registry.register(
      FIRST,
      'background-service',
      'one',
      backgroundServiceContribution(() => {
        const start = deferred<PluginBackgroundServiceHandle>();
        starts.push(start);
        return start.promise;
      }),
    );
    const services = createPluginBackgroundServices(hostOf(registry));
    services.start();
    const lease = services.retain();
    expect(starts).toHaveLength(1);

    const disabled = services.setEnabledPluginIds(new Set());
    const enabled = services.setEnabledPluginIds(new Set([FIRST.id]));
    await vi.waitFor(() => expect(starts).toHaveLength(2));
    const stale = handleFixture();
    const current = handleFixture();
    starts[0]!.resolve(stale);
    starts[1]!.resolve(current);
    await Promise.all([disabled, enabled]);

    expect(stale.close).toHaveBeenCalledOnce();
    expect(stale.retain).not.toHaveBeenCalled();
    expect(current.retain).toHaveBeenCalledOnce();
    expect(current.close).not.toHaveBeenCalled();
    lease();
    await services.close();
    expect(current.close).toHaveBeenCalledOnce();
  });

  it('换代后现读注册表，启动的是新 generation 的贡献对象', async () => {
    const registry = createPluginContributionRegistry();
    const firstStart = vi.fn(() => handleFixture());
    const secondStart = vi.fn(() => handleFixture());
    registry.register(
      FIRST,
      'background-service',
      'one',
      backgroundServiceContribution(firstStart),
    );
    const services = createPluginBackgroundServices(hostOf(registry));
    services.start();
    expect(firstStart).toHaveBeenCalledOnce();

    await registry.drain(FIRST);
    const closed = firstStart.mock.results[0]!.value as ReturnType<typeof handleFixture>;
    expect(closed.close).toHaveBeenCalledOnce();

    registry.beginActivation(SECOND);
    registry.register(
      SECOND,
      'background-service',
      'one',
      backgroundServiceContribution(secondStart),
    );
    await registry.completeActivation(SECOND);
    await services.setEnabledPluginIds(new Set([FIRST.id]));

    expect(firstStart).toHaveBeenCalledOnce();
    expect(secondStart).toHaveBeenCalledOnce();
    await services.close();
  });

  it('并发两次切换启用集合，最终状态等于后一次', async () => {
    const registry = createPluginContributionRegistry();
    const handles: ReturnType<typeof handleFixture>[] = [];
    registry.register(
      FIRST,
      'background-service',
      'one',
      backgroundServiceContribution(async () => {
        const handle = handleFixture();
        handles.push(handle);
        return handle;
      }),
    );
    const services = createPluginBackgroundServices(hostOf(registry));
    services.start();

    await Promise.all([
      services.setEnabledPluginIds(new Set([FIRST.id])),
      services.setEnabledPluginIds(new Set()),
    ]);

    expect(handles.every((handle) => handle.close.mock.calls.length === 1)).toBe(true);
    await services.close();
  });

  it('排空等待本代服务关闭；关闭不结束则由注册表截止时间判为泄漏', async () => {
    const registry = createPluginContributionRegistry();
    const closing = deferred<void>();
    const close = vi.fn(() => closing.promise);
    registry.register(
      FIRST,
      'background-service',
      'one',
      backgroundServiceContribution(() => ({ close })),
    );
    const services = createPluginBackgroundServices(hostOf(registry));
    services.start();

    await expect(registry.drain(FIRST, { deadlineMs: 5 })).resolves.toMatchObject({
      state: 'disabled-with-leaks',
    });
    expect(close).toHaveBeenCalledOnce();
    closing.resolve();
    await services.close();
  });

  it('排空等待尚未兑现的启动，迟到实例在排空完成前被关闭', async () => {
    const registry = createPluginContributionRegistry();
    const start = deferred<PluginBackgroundServiceHandle>();
    registry.register(
      FIRST,
      'background-service',
      'one',
      backgroundServiceContribution(() => start.promise),
    );
    const services = createPluginBackgroundServices(hostOf(registry));
    services.start();

    const draining = registry.drain(FIRST);
    // 冲刷微任务，确保排空那一轮协调已经把槽撤掉，下面兑现的才是真正的迟到实例。
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    const late = handleFixture();
    start.resolve(late);

    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
    expect(late.close).toHaveBeenCalledOnce();
    expect(late.retain).not.toHaveBeenCalled();
    await services.close();
  });
});
