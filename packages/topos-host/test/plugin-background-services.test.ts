import { describe, expect, it, vi } from 'vitest';

import {
  backgroundServiceContribution,
  type PluginBackgroundServiceContext,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { createPluginBackgroundServices } from '@/plugin-background-services.js';

function hostWith(value: unknown, notices: string[] = []): ToposHost {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/background', version: '1.0.0', generation: 1 },
    'background-service',
    'one',
    value,
  );
  return {
    pluginContributions: registry,
    process: { home: '/fixture-home' },
    userId: 'fixture-user',
    listWorkspaces: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    createSession: vi.fn(async () => undefined),
    requireModel: vi.fn(async () => undefined),
    sessions: { get: vi.fn(() => undefined) },
    emitDesktop: () => undefined,
    onPluginNotice: (line: string) => notices.push(line),
  } as unknown as ToposHost;
}

function startPluginBackgroundServices(host: ToposHost) {
  const services = createPluginBackgroundServices(host);
  services.start();
  return services;
}

describe('通用插件后台服务', () => {
  it('可先挂入 Host 再显式启动，避免贡献在字段初始化期间反向调用半成品宿主', async () => {
    const close = vi.fn();
    const start = vi.fn(() => ({ close }));
    const services = createPluginBackgroundServices(hostWith(backgroundServiceContribution(start)));

    expect(start).not.toHaveBeenCalled();
    services.start();
    services.start();
    expect(start).toHaveBeenCalledOnce();
    await services.close();
    expect(close).toHaveBeenCalledOnce();
  });

  it('由 Host 启动、随客户端占用，并在收场时关闭', async () => {
    const release = vi.fn();
    const retain = vi.fn(() => release);
    const close = vi.fn();
    const start = vi.fn((_context: PluginBackgroundServiceContext) => ({ retain, close }));
    const services = startPluginBackgroundServices(hostWith(backgroundServiceContribution(start)));

    const drop = services.retain();
    drop();
    await services.close();

    expect(start).toHaveBeenCalledOnce();
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      home: '/fixture-home',
      runtime: { home: '/fixture-home' },
      userId: 'fixture-user',
      sessions: expect.objectContaining({
        list: expect.any(Function),
        create: expect.any(Function),
        phase: expect.any(Function),
      }),
      models: expect.objectContaining({ require: expect.any(Function) }),
      workspace: expect.objectContaining({
        list: expect.any(Function),
        rootOf: expect.any(Function),
      }),
      extensionSlots: expect.objectContaining({ consumers: expect.any(Function) }),
      agent: expect.objectContaining({
        session: expect.any(Function),
        submit: expect.any(Function),
        selectSummon: expect.any(Function),
        subscribe: expect.any(Function),
      }),
    });
    expect(retain).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('单个服务启动失败被隔离并留下诊断', async () => {
    const notices: string[] = [];
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(() => {
          throw new Error('boom');
        }),
        notices,
      ),
    );

    await expect(services.close()).resolves.toBeUndefined();
    expect(notices).toEqual([
      '[topos-host] 插件 @fixture/background 后台服务启动失败：Error: boom',
    ]);
  });

  it('占用、释放与关闭失败均被隔离并留下诊断', async () => {
    const notices: string[] = [];
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(() => ({
          retain() {
            throw new Error('retain-boom');
          },
          close() {
            throw new Error('close-boom');
          },
        })),
        notices,
      ),
    );

    expect(() => services.retain()()).not.toThrow();
    await expect(services.close()).resolves.toBeUndefined();
    expect(notices).toEqual([
      '[topos-host] 插件 @fixture/background 后台服务占用失败：Error: retain-boom',
      '[topos-host] 插件 @fixture/background 后台服务关闭失败：Error: close-boom',
    ]);
  });

  it('释放失败被隔离，关闭后再次占用与关闭都是空操作', async () => {
    const notices: string[] = [];
    const close = vi.fn();
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(() => ({
          retain: () => () => {
            throw new Error('release-boom');
          },
          close,
        })),
        notices,
      ),
    );

    expect(() => services.retain()()).not.toThrow();
    const firstClose = services.close();
    expect(services.close()).toBe(firstClose);
    await firstClose;
    expect(() => services.retain()()).not.toThrow();
    await services.close();

    expect(close).toHaveBeenCalledOnce();
    expect(notices).toEqual(['[topos-host] 插件后台服务释放失败：Error: release-boom']);
  });

  it('迁移期旧描述符不是可执行服务，明确跳过', async () => {
    for (const value of [null, { entry: './node.js' }]) {
      const services = startPluginBackgroundServices(hostWith(value));
      expect(() => services.retain()()).not.toThrow();
      await expect(services.close()).resolves.toBeUndefined();
    }
  });

  it('没有占用钩子的后台服务仍可正常收场', async () => {
    const close = vi.fn();
    const services = startPluginBackgroundServices(
      hostWith(backgroundServiceContribution(() => ({ close }))),
    );

    expect(() => services.retain()()).not.toThrow();
    await services.close();
    expect(close).toHaveBeenCalledOnce();
  });

  it('按插件集合停用并重新启动服务，异步关闭完成后才返回', async () => {
    const registry = createPluginContributionRegistry();
    const closed: string[] = [];
    const starts = { one: 0, two: 0 };
    for (const id of ['one', 'two'] as const) {
      registry.register(
        { id: `@fixture/${id}`, version: '1.0.0', generation: 1 },
        'background-service',
        id,
        backgroundServiceContribution(() => {
          starts[id] += 1;
          return { close: async () => void closed.push(id) };
        }),
      );
    }
    const host = hostWith(null) as unknown as ToposHost & {
      pluginContributions: typeof registry;
    };
    host.pluginContributions = registry;
    const services = startPluginBackgroundServices(host);

    await services.setEnabledPluginIds(new Set(['@fixture/two']));
    expect(closed).toEqual(['one']);
    expect(starts).toEqual({ one: 1, two: 1 });

    await services.setEnabledPluginIds(new Set(['@fixture/one', '@fixture/two']));
    expect(starts).toEqual({ one: 2, two: 1 });
    await services.close();
    expect(closed).toEqual(['one', 'two', 'one']);
  });

  it('等待异步启动完成后再收场，不把 Promise 当成服务句柄', async () => {
    let resolveStart: ((handle: { close(): void }) => void) | undefined;
    const close = vi.fn();
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(
          () =>
            new Promise((resolve) => {
              resolveStart = resolve;
            }),
        ),
      ),
    );

    const closing = services.close();
    let settled = false;
    void closing.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(close).not.toHaveBeenCalled();
    resolveStart?.({ close });
    await closing;

    expect(close).toHaveBeenCalledOnce();
  });

  it('异步启动失败被隔离并留下诊断', async () => {
    const notices: string[] = [];
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(async () => {
          throw new Error('async-boom');
        }),
        notices,
      ),
    );

    await services.close();
    expect(notices).toEqual([
      '[topos-host] 插件 @fixture/background 后台服务启动失败：Error: async-boom',
    ]);
  });

  it('启动尚未完成时被停用，句柄落地后立即关闭且不会再被占用', async () => {
    let resolveStart: ((handle: { retain(): () => void; close(): void }) => void) | undefined;
    const release = vi.fn();
    const retain = vi.fn(() => release);
    const close = vi.fn();
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(
          () =>
            new Promise((resolve) => {
              resolveStart = resolve;
            }),
        ),
      ),
    );

    const disabled = services.setEnabledPluginIds(new Set());
    resolveStart?.({ retain, close });
    await disabled;
    services.retain()();

    expect(close).toHaveBeenCalledOnce();
    expect(retain).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });
});
