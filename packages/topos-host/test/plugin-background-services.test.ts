import { describe, expect, it, vi } from 'vitest';

import {
  backgroundServiceContribution,
  type PluginBackgroundServiceContext,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { startPluginBackgroundServices } from '@/plugin-background-services.js';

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

describe('通用插件后台服务', () => {
  it('由 Host 启动、随客户端占用，并在收场时关闭', () => {
    const release = vi.fn();
    const retain = vi.fn(() => release);
    const close = vi.fn();
    const start = vi.fn((_context: PluginBackgroundServiceContext) => ({ retain, close }));
    const services = startPluginBackgroundServices(hostWith(backgroundServiceContribution(start)));

    const drop = services.retain();
    drop();
    services.close();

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
        subscribe: expect.any(Function),
      }),
    });
    expect(retain).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('单个服务启动失败被隔离并留下诊断', () => {
    const notices: string[] = [];
    const services = startPluginBackgroundServices(
      hostWith(
        backgroundServiceContribution(() => {
          throw new Error('boom');
        }),
        notices,
      ),
    );

    expect(() => services.close()).not.toThrow();
    expect(notices).toEqual([
      '[topos-host] 插件 @fixture/background 后台服务启动失败：Error: boom',
    ]);
  });

  it('占用、释放与关闭失败均被隔离并留下诊断', () => {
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
    expect(() => services.close()).not.toThrow();
    expect(notices).toEqual([
      '[topos-host] 插件 @fixture/background 后台服务占用失败：Error: retain-boom',
      '[topos-host] 插件 @fixture/background 后台服务关闭失败：Error: close-boom',
    ]);
  });

  it('释放失败被隔离，关闭后再次占用与关闭都是空操作', () => {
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
    services.close();
    expect(() => services.retain()()).not.toThrow();
    services.close();

    expect(close).toHaveBeenCalledOnce();
    expect(notices).toEqual(['[topos-host] 插件后台服务释放失败：Error: release-boom']);
  });

  it('迁移期旧描述符不是可执行服务，明确跳过', () => {
    for (const value of [null, { entry: './node.js' }]) {
      const services = startPluginBackgroundServices(hostWith(value));
      expect(() => {
        services.retain()();
        services.close();
      }).not.toThrow();
    }
  });

  it('没有占用钩子的后台服务仍可正常收场', () => {
    const close = vi.fn();
    const services = startPluginBackgroundServices(
      hostWith(backgroundServiceContribution(() => ({ close }))),
    );

    expect(() => services.retain()()).not.toThrow();
    services.close();
    expect(close).toHaveBeenCalledOnce();
  });
});
