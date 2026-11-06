import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { SURFACE_LOAD_TIMEOUT_MS } from '@/app/routing/plugin-surface-load.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { FolderPickerProvider } from '@/shared/ui/FolderPickerProvider.js';

const NativeMessageChannel = globalThis.MessageChannel;

class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  peer?: TestPort;

  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data } as MessageEvent));
  }

  start(): void {}

  close(): void {
    this.onmessage = null;
  }
}

class TestMessageChannel {
  readonly port1 = new TestPort();
  readonly port2 = new TestPort();

  constructor() {
    this.port1.peer = this.port2;
    this.port2.peer = this.port1;
  }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  globalThis.MessageChannel = NativeMessageChannel;
});

const surface: PluginCatalogSurface = {
  pluginId: '@fixture/unseen-plugin',
  pluginState: 'active',
  id: 'fixture-route',
  title: '夹具页面',
  icon: 'puzzle',
  slot: 'route',
  layout: 'workspace',
  lifecycle: 'runtime',
};
const inputSurface: PluginCatalogSurface = {
  ...surface,
  slot: 'input-request',
  layout: 'inline',
};

function bridgeOf(call: HostBridge['call']): HostBridge {
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call,
    attach() {},
    subscribe: () => () => {},
    close() {},
    closed: new Promise(() => undefined),
  };
}

describe('通用插件界面容器', () => {
  it('embedded 界面经平台契约使用已装配的本地文件夹选择器', async () => {
    const pick = vi.fn(async () => '/tmp/research');
    const result: unknown[] = [];
    const mount = async (
      _element: HTMLElement,
      client: { call(method: string, input?: object): Promise<unknown> },
    ) => {
      result.push(await client.call('folder.pick', {}));
    };
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/surface.js',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
      execution: 'embedded',
      exportName: 'mountPluginSurface',
    }));
    render(
      <FolderPickerProvider pick={pick} pickWithError={pick}>
        <PluginSurfaceHost
          active
          bridge={bridgeOf(call)}
          loadModule={async () => ({ mountPluginSurface: mount })}
          surface={{ ...surface, execution: 'embedded' }}
        />
      </FolderPickerProvider>,
    );
    await waitFor(() => expect(result).toEqual([{ path: '/tmp/research' }]));
    expect(pick).toHaveBeenCalledOnce();
  });

  it('隐藏期间的主题请求只记录意图，返回后才连接宿主', async () => {
    let subscribe!: () => Promise<unknown>;
    const loadModule = vi.fn(async () => ({
      mountPluginSurface: (
        _element: HTMLElement,
        client: { call(method: string, input?: object): Promise<unknown> },
      ) => {
        subscribe = () =>
          client.call('topic.subscribe', {
            subscriptionId: 'sub-hidden',
            topic: 'fixture.updates',
          });
      },
    }));
    const bridge = Object.assign(
      bridgeOf(
        vi.fn(async () => ({
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        })),
      ),
      {
        openPluginTopic: vi.fn(async () => ({
          subscriptionId: 'host-1',
          plugin: {
            id: surface.pluginId,
            version: '1.0.0',
            generation: 1,
            topic: 'fixture.updates',
          },
          close() {},
          closed: new Promise(() => undefined),
        })),
      },
    );
    const descriptor = {
      ...surface,
      execution: 'embedded' as const,
      topics: ['fixture.updates'],
    };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const view = render(<PluginSurfaceHost {...props} visible />);
    await waitFor(() => expect(loadModule).toHaveBeenCalledTimes(1));

    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
    await expect(subscribe()).resolves.toEqual({ accepted: true });
    expect(bridge.openPluginTopic).not.toHaveBeenCalled();

    view.rerender(<PluginSurfaceHost {...props} visible />);
    await waitFor(() => expect(bridge.openPluginTopic).toHaveBeenCalledTimes(1));
  });

  it('返回页面触发重新同步时可立即读取数据', async () => {
    let sync: Promise<unknown> | undefined;
    const loadModule = vi.fn(async () => ({
      mountPluginSurface: (
        _element: HTMLElement,
        client: {
          subscribe(topic: string, onMessage: () => void, onResync: () => void): () => void;
          callControl(method: string): Promise<unknown>;
        },
      ) => {
        client.subscribe(
          'fixture.updates',
          () => undefined,
          () => {
            sync = client.callControl('fixture.refresh');
            void sync.catch(() => undefined);
          },
        );
      },
    }));
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : { value: 'current' },
    );
    const bridge = Object.assign(bridgeOf(call), {
      openPluginTopic: vi.fn(async () => ({
        subscriptionId: 'host-1',
        plugin: {
          id: surface.pluginId,
          version: '1.0.0',
          generation: 1,
          topic: 'fixture.updates',
        },
        close() {},
        closed: new Promise(() => undefined),
      })),
    });
    const descriptor = {
      ...surface,
      execution: 'embedded' as const,
      topics: ['fixture.updates'],
    };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const view = render(<PluginSurfaceHost {...props} visible />);
    await waitFor(() => expect(bridge.openPluginTopic).toHaveBeenCalledTimes(1));

    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
    view.rerender(<PluginSurfaceHost {...props} visible />);

    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toHaveLength(1),
    );
    await expect(sync).resolves.toEqual({ value: 'current' });
  });

  it('缓存路由隐藏时拒绝新平台请求和跨越隐藏期的迟到响应，返回后复用会话', async () => {
    let invoke!: () => Promise<unknown>;
    let complete!: (value: unknown) => void;
    const pending = new Promise<unknown>((resolve) => {
      complete = resolve;
    });
    const loadModule = vi.fn(async () => ({
      mountPluginSurface: (
        _element: HTMLElement,
        client: { callControl(method: string): Promise<unknown> },
      ) => {
        invoke = () => client.callControl('fixture.read');
        return () => undefined;
      },
    }));
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.surface.open') {
        return {
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        };
      }
      return pending;
    });
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const view = render(<PluginSurfaceHost {...props} visible />);
    await waitFor(() => expect(loadModule).toHaveBeenCalledTimes(1));

    const inFlight = invoke();
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toHaveLength(1),
    );
    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
    const hidden = invoke();
    expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toHaveLength(1);
    complete({ value: 'late' });
    await expect(hidden).rejects.toThrow();
    await expect(inFlight).rejects.toThrow();

    view.rerender(<PluginSurfaceHost {...props} visible />);
    await expect(invoke()).resolves.toEqual({ value: 'late' });
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(call.mock.calls.filter(([method]) => method === 'plugin.surface.open')).toHaveLength(1);
  });

  it('缓存路由在隐藏期间加载完模块，返回后才挂载并读取初始数据', async () => {
    let finish!: (module: { mountPluginSurface: typeof mount }) => void;
    const mount = vi.fn(
      async (_element: HTMLElement, client: { callControl(method: string): Promise<unknown> }) => {
        await client.callControl('fixture.read');
      },
    );
    const module = new Promise<{ mountPluginSurface: typeof mount }>((resolve) => {
      finish = resolve;
    });
    const loadModule = vi.fn(() => module);
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : { value: 'ready' },
    );
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const onFailure = vi.fn();
    const view = render(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(loadModule).toHaveBeenCalledOnce());

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible={false} />);
    await act(async () => finish({ mountPluginSurface: mount }));
    expect(mount).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(mount).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toHaveLength(1),
    );
    expect(onFailure).not.toHaveBeenCalled();
    expect(loadModule).toHaveBeenCalledOnce();
  });

  it('首次挂载进行中切走页面，返回后重试被取消的初始请求', async () => {
    let continueMount!: () => void;
    const paused = new Promise<void>((resolve) => {
      continueMount = resolve;
    });
    const mount = vi.fn(
      async (_element: HTMLElement, client: { callControl(method: string): Promise<unknown> }) => {
        if (mount.mock.calls.length === 1) {
          await paused;
        }
        await client.callControl('fixture.read');
      },
    );
    const loadModule = vi.fn(async () => ({ mountPluginSurface: mount }));
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : { value: 'ready' },
    );
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const onFailure = vi.fn();
    const view = render(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(mount).toHaveBeenCalledOnce());

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible={false} />);
    await act(async () => continueMount());
    expect(onFailure).not.toHaveBeenCalled();

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(mount).toHaveBeenCalledTimes(2));
    expect(mount.mock.calls[1]?.[0]).not.toBe(mount.mock.calls[0]?.[0]);
    await waitFor(() =>
      expect(call.mock.calls.filter(([method]) => method === 'plugin.call')).toHaveLength(1),
    );
    expect(onFailure).not.toHaveBeenCalled();
    expect(loadModule).toHaveBeenCalledOnce();
  });

  it('首次宿主读取未结算时切走页面，返回后立即重试', async () => {
    const mount = vi.fn(
      async (_element: HTMLElement, client: { callControl(method: string): Promise<unknown> }) => {
        await client.callControl('fixture.read');
      },
    );
    const loadModule = vi.fn(async () => ({ mountPluginSurface: mount }));
    let reads = 0;
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.surface.open') {
        return {
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        };
      }
      reads += 1;
      return reads === 1 ? new Promise<unknown>(() => undefined) : { value: 'ready' };
    });
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const onFailure = vi.fn();
    const view = render(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(reads).toBe(1));

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible={false} />);
    expect(onFailure).not.toHaveBeenCalled();
    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);

    await waitFor(() => expect(reads).toBe(2));
    expect(mount).toHaveBeenCalledTimes(2);
    expect(onFailure).not.toHaveBeenCalled();
    expect(loadModule).toHaveBeenCalledOnce();
  });

  it('挂载入口已返回但首帧读取被切换取消时，清理旧实例并在返回后重挂载', async () => {
    let finish!: (value: unknown) => void;
    const firstRead = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const dispose = vi.fn();
    const mount = vi.fn(
      (_element: HTMLElement, client: { callControl(method: string): Promise<unknown> }) => {
        queueMicrotask(() => {
          void client.callControl('fixture.read').catch(() => undefined);
        });
        return dispose;
      },
    );
    const loadModule = vi.fn(async () => ({ mountPluginSurface: mount }));
    let reads = 0;
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.surface.open') {
        return {
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        };
      }
      reads += 1;
      return reads === 1 ? firstRead : { value: 'ready' };
    });
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const props = { active: true, bridge, loadModule, surface: descriptor };
    const onFailure = vi.fn();
    const view = render(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(reads).toBe(1));

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible={false} />);
    await act(async () => finish({ value: 'stale' }));
    await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    expect(onFailure).not.toHaveBeenCalled();

    view.rerender(<PluginSurfaceHost {...props} onFailure={onFailure} visible />);
    await waitFor(() => expect(mount).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(reads).toBe(2));
    expect(onFailure).not.toHaveBeenCalled();
    expect(loadModule).toHaveBeenCalledOnce();
  });

  it('缓存路由隐藏时取消进行中的本机程序授权，保留页面会话', async () => {
    let authorize!: () => Promise<unknown>;
    const loadModule = vi.fn(async () => ({
      mountPluginSurface: (
        _element: HTMLElement,
        client: { call(method: string, input?: object): Promise<unknown> },
      ) => {
        authorize = () =>
          client.call('process-grants.authorize', {
            requests: [{ requestId: 'check', executableId: 'worker', command: 'worker' }],
          });
        return () => undefined;
      },
    }));
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.surface.open') {
        return {
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        };
      }
      if (method === 'plugin.process-grants.preview') {
        return {
          token: 'preview-token',
          offers: [
            {
              path: '/usr/local/bin/worker',
              sha256: `sha256:${'a'.repeat(64)}`,
              cwdKinds: ['workspace'],
              network: false,
              alreadyGranted: false,
            },
          ],
        };
      }
      return {};
    });
    const bridge = bridgeOf(call);
    const descriptor = { ...surface, execution: 'embedded' as const };
    const view = render(
      <PluginSurfaceHost
        active
        visible
        bridge={bridge}
        loadModule={loadModule}
        surface={descriptor}
      />,
    );
    await waitFor(() => expect(loadModule).toHaveBeenCalledTimes(1));
    let decision!: Promise<unknown>;
    act(() => {
      decision = authorize();
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.process-grants.preview', expect.anything()),
    );
    await screen.findByRole('dialog');

    view.rerender(
      <PluginSurfaceHost
        active
        visible={false}
        bridge={bridge}
        loadModule={loadModule}
        surface={descriptor}
      />,
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.process-grants.cancel', { token: 'preview-token' }),
    );
    await expect(decision).rejects.toThrow();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith('plugin.surface.open', {
      pluginId: descriptor.pluginId,
      surfaceId: descriptor.id,
    });
    expect(call.mock.calls.filter(([method]) => method === 'plugin.surface.open')).toHaveLength(1);
  });

  it.each(['settings', 'conversation-overlay', 'composer-addon'] as const)(
    '%s 槽同样在 150 ms 内不显示加载占位，超过才显示',
    (slot) => {
      vi.useFakeTimers();
      render(
        <PluginSurfaceHost
          active
          bridge={bridgeOf(() => new Promise(() => undefined))}
          surface={{ ...surface, slot, layout: 'page' }}
        />,
      );
      expect(document.querySelector('[data-surface-state="loading"]')).toBeNull();
      act(() => vi.advanceTimersByTime(150));
      expect(document.querySelector('[data-surface-state="loading"]')).not.toBeNull();
      vi.useRealTimers();
    },
  );

  it('快速就绪时不显示骨架，持续加载才显示稳定占位', async () => {
    vi.useFakeTimers();
    let finish!: (value: () => void) => void;
    const mounted = new Promise<() => void>((resolve) => {
      finish = resolve;
    });
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/surface.js',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
      execution: 'embedded',
      exportName: 'mountPluginSurface',
    }));
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        loadModule={async () => ({ mountPluginSurface: () => mounted })}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );

    expect(screen.queryByRole('status')).toBeNull();
    expect(document.querySelector('[data-surface-ready="false"]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByRole('status')).toBeTruthy();
    vi.useRealTimers();
    finish(() => undefined);
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('页面在加载阈值前就绪时始终不显示骨架', async () => {
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => ({
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        }))}
        loadModule={async () => ({ mountPluginSurface: () => undefined })}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );
    expect(screen.queryByRole('status')).toBeNull();
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('目录刷新同一嵌入式界面时保留已挂载内容与就绪状态', async () => {
    const dispose = vi.fn();
    const mount = vi.fn(() => dispose);
    const loadModule = vi.fn(async () => ({ mountPluginSurface: mount }));
    const bridge = bridgeOf(async () => ({
      path: '/plugin-surface/opaque/dist/surface.js',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
      execution: 'embedded',
      exportName: 'mountPluginSurface',
    }));
    const descriptor = { ...surface, execution: 'embedded' as const };
    const view = render(
      <PluginSurfaceHost active bridge={bridge} loadModule={loadModule} surface={descriptor} />,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
    const root = document.querySelector('[data-plugin-surface-root]');

    view.rerender(
      <PluginSurfaceHost
        active
        bridge={bridge}
        loadModule={loadModule}
        surface={{ ...descriptor }}
      />,
    );

    expect(document.querySelector('[data-plugin-surface-root]')).toBe(root);
    expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull();
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('目录刷新主题清单后，保留的嵌入式页面按新清单订阅', async () => {
    let subscribe!: (topic: string, onError: (error: Error) => void) => void;
    const closeTopic = vi.fn();
    const openPluginTopic = vi.fn(async (request: { pluginId: string; topic: string }) => ({
      subscriptionId: 'fixture-subscription',
      plugin: { id: request.pluginId, version: '1.0.0', generation: 1, topic: request.topic },
      close: closeTopic,
      closed: new Promise<never>(() => undefined),
    }));
    const bridge = {
      ...bridgeOf(async () => ({
        path: '/plugin-surface/opaque/dist/surface.js',
        nonce: 'surface-nonce',
        sessionToken: 'surface-session',
        expiresAt: Date.now() + 300000,
        generation: 1,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
      })),
      openPluginTopic,
    };
    const descriptor = { ...surface, execution: 'embedded' as const, topics: ['fixture.old'] };
    const loadModule = async () => ({
      mountPluginSurface: (
        _element: HTMLElement,
        client: {
          subscribe(
            topic: string,
            onMessage: () => void,
            onResync: () => void,
            onError: (error: Error) => void,
          ): () => void;
        },
      ) => {
        subscribe = (topic, onError) => {
          client.subscribe(
            topic,
            () => undefined,
            () => undefined,
            onError,
          );
        };
      },
    });
    const view = render(
      <PluginSurfaceHost active bridge={bridge} loadModule={loadModule} surface={descriptor} />,
    );
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
    subscribe('fixture.old', vi.fn());
    await waitFor(() => expect(openPluginTopic).toHaveBeenCalledTimes(1));
    view.rerender(
      <PluginSurfaceHost
        active
        bridge={bridge}
        loadModule={loadModule}
        surface={{ ...descriptor, topics: ['fixture.new'] }}
      />,
    );
    await waitFor(() => expect(closeTopic).toHaveBeenCalledTimes(1));
    const onError = vi.fn();
    subscribe('fixture.new', onError);
    await waitFor(() => expect(openPluginTopic).toHaveBeenCalledTimes(2));
    expect(onError).not.toHaveBeenCalled();
  });

  it('取消页面后迟到的嵌入式模块不注入样式也不执行挂载', async () => {
    let finish!: (module: { __toposSurfaceCss: string; mountPluginSurface: () => void }) => void;
    const module = new Promise<{
      __toposSurfaceCss: string;
      mountPluginSurface: () => void;
    }>((resolve) => {
      finish = resolve;
    });
    const mount = vi.fn();
    const loadModule = vi.fn(() => module);
    const bridge = bridgeOf(async () => ({
      path: '/plugin-surface/opaque/dist/surface.js',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
      execution: 'embedded',
      exportName: 'mountPluginSurface',
    }));
    const descriptor = { ...surface, execution: 'embedded' as const };
    const view = render(
      <PluginSurfaceHost active bridge={bridge} loadModule={loadModule} surface={descriptor} />,
    );
    await waitFor(() => expect(loadModule).toHaveBeenCalledTimes(1));
    const container = document.querySelector('[data-plugin-surface]');
    view.rerender(
      <PluginSurfaceHost
        active={false}
        bridge={bridge}
        loadModule={loadModule}
        surface={descriptor}
      />,
    );
    await act(async () =>
      finish({ __toposSurfaceCss: '.late-module {}', mountPluginSurface: mount }),
    );

    expect(mount).not.toHaveBeenCalled();
    expect(container?.querySelector('style')).toBeNull();
  });

  it('嵌入式挂载入口已返回但首轮请求未完成时继续显示骨架', async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : pending,
    );
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        surface={{ ...surface, execution: 'embedded' }}
        loadModule={async () => ({
          mountPluginSurface: (
            _element: HTMLElement,
            client: { callControl(method: string): Promise<unknown> },
          ) => {
            void client.callControl('fixture.read');
            return () => undefined;
          },
        })}
      />,
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'plugin.call',
        expect.objectContaining({ method: 'fixture.read' }),
      ),
    );
    expect(document.querySelector('[data-surface-ready="false"]')).not.toBeNull();
    finish({ workspaces: [] });
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
  });

  it('嵌入式会话缺少挂载入口时直接显示失败态', async () => {
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => ({
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
        }))}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );

    await screen.findByRole('alert');
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.querySelector('[data-surface-ready="false"]')).toBeNull();
  });

  it('界面打开失败后可从失败态重新请求会话', async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(new Error('暂不可用'))
      .mockResolvedValue({
        path: '/plugin-surface/opaque/dist/surface.html',
        nonce: 'retry-nonce',
        sessionToken: 'retry-session',
        expiresAt: Date.now() + 300000,
        generation: 2,
      });
    render(<PluginSurfaceHost active bridge={bridgeOf(call)} surface={surface} />);

    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    await screen.findByTitle('夹具页面');
  });

  it('重试成功后不会夺走嵌入式页面子控件的焦点', async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(new Error('暂不可用'))
      .mockResolvedValue({
        path: '/plugin-surface/opaque/dist/surface.js',
        nonce: 'retry-nonce',
        sessionToken: 'retry-session',
        expiresAt: Date.now() + 300000,
        generation: 2,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
      });
    let child!: HTMLButtonElement;
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        loadModule={async () => ({
          mountPluginSurface: (element: HTMLElement) => {
            child = document.createElement('button');
            element.append(child);
            child.focus();
          },
        })}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );
    fireEvent.click(await screen.findByRole('button'));
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
    expect(document.activeElement).toBe(child);
  });

  it('嵌入式资源加载失败时向外层报告资源原因', async () => {
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => ({
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        }))}
        loadModule={async () => {
          throw new Error('资源加载中断');
        }}
        onFailure={onFailure}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );
    await waitFor(() => expect(onFailure).toHaveBeenCalledWith('resource'));
  });

  it('嵌入式挂载失败时报告启动阶段原因', async () => {
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => ({
          path: '/plugin-surface/opaque/dist/surface.js',
          nonce: 'surface-nonce',
          sessionToken: 'surface-session',
          expiresAt: Date.now() + 300000,
          generation: 1,
          execution: 'embedded',
          exportName: 'mountPluginSurface',
        }))}
        loadModule={async () => ({
          mountPluginSurface: () => {
            throw new Error('挂载中断');
          },
        })}
        onFailure={onFailure}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );
    await waitFor(() => expect(onFailure).toHaveBeenCalledWith('resource'));
  });

  it('会话有效但界面地址不可用时报告地址原因', async () => {
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={{
          ...bridgeOf(async () => ({
            path: '/plugin-surface/opaque/dist/surface.html',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
          })),
          previewOrigin: undefined,
        }}
        onFailure={onFailure}
        surface={surface}
      />,
    );
    await waitFor(() => expect(onFailure).toHaveBeenCalledWith('address'));
  });

  it('连续首批读取尚未全部结束时不提前展示嵌入式页面', async () => {
    const finishReads: Array<(value: unknown) => void> = [];
    const call = vi.fn((method: string) =>
      method === 'plugin.surface.open'
        ? Promise.resolve({
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          })
        : new Promise<unknown>((resolve) => {
            finishReads.push(resolve);
          }),
    );
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        surface={{ ...surface, execution: 'embedded' }}
        loadModule={async () => ({
          mountPluginSurface: (
            _element: HTMLElement,
            client: { callControl(method: string): Promise<unknown> },
          ) => {
            void (async () => {
              for (let index = 0; index < 10; index += 1) {
                await client.callControl('fixture.read');
              }
            })();
            return () => undefined;
          },
        })}
      />,
    );

    for (let index = 0; index < 9; index += 1) {
      await waitFor(() => expect(finishReads).toHaveLength(index + 1));
      await act(async () => finishReads[index]?.({}));
      await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    }
    await waitFor(() => expect(finishReads).toHaveLength(10));
    expect(document.querySelector('[data-surface-ready="false"]')).not.toBeNull();
    await act(async () => finishReads[9]?.({}));
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
  });

  it('embedded surface 动态挂载插件注册模块，卸载时调用 disposer，且不创建 iframe', async () => {
    const dispose = vi.fn();
    const onCreateConversation = vi.fn();
    const mount = vi.fn(
      async (element: HTMLElement, client: { call(method: string, input?: object): unknown }) => {
        element.textContent = '插件已挂载';
        await client.call('workspace.list');
        await client.call('conversation.create', {
          summon: { provider: 'expert-package', id: 'ui-designer' },
          prompt: '审查当前页面',
        });
        await client.call('conversation.create', { prompt: '@skill{research}' });
        return dispose;
      },
    );
    const loadModule = vi.fn(async () => ({ mountPluginSurface: mount }));
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : { workspaces: [] },
    );
    const view = render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        loadModule={loadModule}
        onCreateConversation={onCreateConversation}
        surface={{ ...surface, execution: 'embedded' }}
      />,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-plugin-surface]')?.textContent).toContain('插件已挂载'),
    );
    expect(screen.queryByTitle('夹具页面')).toBeNull();
    expect(loadModule).toHaveBeenCalledTimes(1);
    expect(onCreateConversation).toHaveBeenCalledWith(
      { provider: 'expert-package', id: 'ui-designer' },
      '审查当前页面',
    );
    expect(onCreateConversation).toHaveBeenCalledWith(undefined, '@skill{research}');
    expect(call).toHaveBeenCalledWith('plugin.surface.open', {
      pluginId: '@fixture/unseen-plugin',
      surfaceId: 'fixture-route',
    });
    view.unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('新建任务的召唤提供方按发起界面的插件与其目录依赖裁决', async () => {
    const onCreateConversation = vi.fn();
    const outcomes: string[] = [];
    const mount = vi.fn(async (_element: HTMLElement, client: { call: typeof call }) => {
      for (const provider of ['@fixture/roster', '@fixture/unseen-plugin', '@fixture/stranger']) {
        outcomes.push(
          await client
            .call('conversation.create', { summon: { provider, id: 'lead' }, prompt: '开始' })
            .then(
              () => `${provider}:accepted`,
              () => `${provider}:rejected`,
            ),
        );
      }
      return () => undefined;
    });
    const call = vi.fn(async (method: string, _input?: object): Promise<unknown> =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.js',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
            execution: 'embedded',
            exportName: 'mountPluginSurface',
          }
        : {},
    );
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(call)}
        loadModule={async () => ({ mountPluginSurface: mount })}
        onCreateConversation={onCreateConversation}
        surface={{ ...surface, execution: 'embedded', ownerDependencies: ['@fixture/roster'] }}
      />,
    );

    await waitFor(() => expect(outcomes).toHaveLength(3));
    expect(outcomes).toEqual([
      '@fixture/roster:accepted',
      '@fixture/unseen-plugin:accepted',
      '@fixture/stranger:rejected',
    ]);
    expect(onCreateConversation).toHaveBeenCalledTimes(2);
  });

  it('只凭目录 surface 请求短期会话，并创建仅 allow-scripts 的 iframe', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/surface.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
    }));

    render(<PluginSurfaceHost active bridge={bridgeOf(call)} surface={surface} />);

    const frame = await screen.findByTitle('夹具页面');
    expect(call).toHaveBeenCalledWith('plugin.surface.open', {
      pluginId: '@fixture/unseen-plugin',
      surfaceId: 'fixture-route',
    });
    expect(frame.getAttribute('src')).toBe(
      'http://127.0.0.1:43110/plugin-surface/opaque/dist/surface.html',
    );
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('allow')).toBeNull();
  });

  it('iframe 握手后目录对象刷新仍保留会话，文档加载完成才切换', async () => {
    const bridge = bridgeOf(async () => ({
      path: '/plugin-surface/opaque/dist/surface.html',
      nonce: 'surface-nonce',
      sessionToken: 'surface-session',
      expiresAt: Date.now() + 300000,
      generation: 1,
    }));
    const view = render(<PluginSurfaceHost active bridge={bridge} surface={surface} />);
    const frame = (await screen.findByTitle('夹具页面')) as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: frame.contentWindow,
          data: {
            kind: 'topos.surface.connect',
            nonce: 'surface-nonce',
            protocol: { major: 1 },
            surfaceId: 'fixture-route',
            generation: 1,
          },
        }),
      );
    });
    expect(document.querySelector('[data-surface-ready="false"]')).not.toBeNull();
    view.rerender(<PluginSurfaceHost active bridge={bridge} surface={{ ...surface }} />);
    fireEvent.load(frame);
    await waitFor(() =>
      expect(document.querySelector('[data-surface-ready="true"]')).not.toBeNull(),
    );
  });

  it('单个 surface 会话失败只替换自己的容器为失败态', async () => {
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => Promise.reject(new Error('session failed')))}
        surface={surface}
      />,
    );

    await waitFor(() => expect(screen.getByRole('alert').dataset.surfaceState).toBe('failed'));
    expect(screen.queryByTitle('夹具页面')).toBeNull();
  });

  it('未激活时不签发会话也不创建 iframe', () => {
    const call = vi.fn();
    render(<PluginSurfaceHost active={false} bridge={bridgeOf(call)} surface={surface} />);
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByTitle('夹具页面')).toBeNull();
  });

  it('用 source 与 nonce 建立独占端口，并把调用锁定到 surface session', async () => {
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const call = vi.fn(async (method: string) =>
      method === 'plugin.surface.open'
        ? {
            path: '/plugin-surface/opaque/dist/surface.html',
            nonce: 'surface-nonce',
            sessionToken: 'surface-session',
            expiresAt: Date.now() + 300000,
            generation: 1,
          }
        : { value: 9 },
    );
    const onWorkspace = vi.fn();
    const onSaveKeepAwake = vi.fn(async () => undefined);
    const onConversation = vi.fn();
    const answerInputRequest = vi.fn();
    const openNavigation = vi.fn();
    const appearance = {
      tokens: vi.fn(() => ({ scheme: 'dark', themeId: 'theme-one' })),
      installThemePack: vi.fn(async () => ({ accepted: true })),
      applyTheme: vi.fn(async () => ({ accepted: true })),
      previewThemePack: vi.fn(async () => ({ accepted: true })),
      clearPreview: vi.fn(async () => ({ accepted: true })),
    };
    const bridge = bridgeOf(call);
    const workspaces = [
      { id: 'one', name: '一号工作区' },
      { id: 'two', name: '二号工作区' },
    ];
    const view = render(
      <PluginSurfaceHost
        active
        appearance={appearance}
        assets={[{ id: 'skill-one' }]}
        bridge={bridge}
        keepAwake
        inputRequest={{
          pendingId: 'pending-one',
          request: { type: 'input', prompt: '请选择' },
          answer: answerInputRequest,
        }}
        models={[{ id: 'model-one' }]}
        navigation={{
          targets: { configureModel: 'opaque:model' },
          open: openNavigation,
        }}
        onSaveKeepAwake={onSaveKeepAwake}
        onConversation={onConversation}
        onWorkspace={onWorkspace}
        conversation={{ sessionId: 'session-one', title: '第一问', pulse: 7 }}
        surface={inputSurface}
        summons={[{ id: 'summon-one' }]}
        workspace={workspaces[0]}
        workspaces={workspaces}
        conversations={[
          { workspaceId: 'one', sessionId: 'session-one' },
          { workspaceId: 'two', sessionId: 'session-two' },
        ]}
      />,
    );
    const frame = (await screen.findByTitle('夹具页面')) as HTMLIFrameElement;
    const post = vi.spyOn(frame.contentWindow as Window, 'postMessage');

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { kind: 'topos.surface.connect', nonce: 'wrong-nonce' },
      }),
    );
    expect(post).not.toHaveBeenCalled();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          kind: 'topos.surface.connect',
          nonce: 'surface-nonce',
          protocol: { major: 1, minor: 0 },
          surfaceId: 'fixture-route',
          generation: 1,
        },
      }),
    );
    expect(post).toHaveBeenCalledTimes(1);
    const calls = post.mock.calls as unknown as readonly [unknown, unknown, TestPort[]][];
    const transferred = calls[0]?.[2] ?? [];
    const clientPort = transferred[0];
    if (clientPort === undefined) {
      throw new Error('握手没有转交 MessagePort。');
    }
    const response = vi.fn();
    clientPort.onmessage = (event) => {
      if ((event.data as { kind: string }).kind === 'topos.surface.response') {
        response(event);
      }
    };
    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-1',
      capability: 'control.call',
      input: { method: 'fixture.read', params: { value: 9 } },
    });

    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('plugin.call', {
        pluginId: '@fixture/unseen-plugin',
        method: 'fixture.read',
        params: { value: 9 },
        surfaceSession: 'surface-session',
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(1));

    view.rerender(
      <PluginSurfaceHost
        active
        appearance={appearance}
        assets={[{ id: 'skill-one' }]}
        bridge={bridge}
        keepAwake
        inputRequest={{
          pendingId: 'pending-one',
          request: { type: 'input', prompt: '请选择' },
          answer: answerInputRequest,
        }}
        models={[{ id: 'model-one' }]}
        navigation={{
          targets: { configureModel: 'opaque:model' },
          open: openNavigation,
        }}
        onSaveKeepAwake={onSaveKeepAwake}
        onConversation={onConversation}
        onWorkspace={onWorkspace}
        conversation={{ sessionId: 'session-one', title: '第一问', pulse: 7 }}
        surface={inputSurface}
        summons={[{ id: 'summon-one' }]}
        workspace={workspaces[1]}
        workspaces={workspaces}
        conversations={[
          { workspaceId: 'one', sessionId: 'session-one' },
          { workspaceId: 'two', sessionId: 'session-two' },
        ]}
      />,
    );
    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-2',
      capability: 'workspace.current',
      input: {},
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(2));
    expect(response.mock.calls[1]?.[0].data.outcome.value).toEqual({
      workspace: workspaces[1],
    });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-3',
      capability: 'workspace.select',
      input: { workspaceId: 'one' },
    });
    await waitFor(() => expect(onWorkspace).toHaveBeenCalledWith('one'));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(3));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-4',
      capability: 'catalog.read',
      input: { kind: 'models' },
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(4));
    expect(response.mock.calls[3]?.[0].data.outcome.value).toEqual({
      items: [{ id: 'model-one' }],
    });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-5',
      capability: 'preference.write',
      input: { key: 'keepAwake', value: false },
    });
    await waitFor(() => expect(onSaveKeepAwake).toHaveBeenCalledWith(false));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(5));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-6',
      capability: 'navigation.open',
      input: { handle: 'opaque:model' },
    });
    await waitFor(() => expect(openNavigation).toHaveBeenCalledWith('opaque:model'));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(6));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-7',
      capability: 'catalog.read',
      input: { kind: 'plugin', id: 'fixture-records' },
    });
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('plugin.catalog.read', {
        id: 'fixture-records',
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(7));
    expect(response.mock.calls[6]?.[0].data.outcome.value).toEqual({ value: 9 });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-8',
      capability: 'appearance.tokens',
      input: {},
    });
    await waitFor(() => expect(appearance.tokens).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(8));
    expect(response.mock.calls[7]?.[0].data.outcome.value).toEqual({
      scheme: 'dark',
      themeId: 'theme-one',
    });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-conversation-current',
      capability: 'conversation.current',
      input: {},
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(9));
    expect(response.mock.calls[8]?.[0].data.outcome.value).toEqual({
      sessionId: 'session-one',
      title: '第一问',
      pulse: 7,
    });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-conversation-replay',
      capability: 'conversation.replay',
      input: {},
    });
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('session.replay', { sessionId: 'session-one' }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(10));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-9',
      capability: 'appearance.installThemePack',
      input: { pack: { id: 'theme-two', tokens: { accent: '#336699' } } },
    });
    await waitFor(() =>
      expect(appearance.installThemePack).toHaveBeenCalledWith({
        id: 'theme-two',
        tokens: { accent: '#336699' },
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(11));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-10',
      capability: 'appearance.applyTheme',
      input: { appearance: { scheme: 'light', themeId: 'theme-two' } },
    });
    await waitFor(() =>
      expect(appearance.applyTheme).toHaveBeenCalledWith({
        scheme: 'light',
        themeId: 'theme-two',
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(12));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-11',
      capability: 'appearance.previewThemePack',
      input: { pack: { id: 'theme-two', heroComposition: { maskOpacity: 0.5 } } },
    });
    await waitFor(() =>
      expect(appearance.previewThemePack).toHaveBeenCalledWith({
        id: 'theme-two',
        heroComposition: { maskOpacity: 0.5 },
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(13));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-12',
      capability: 'appearance.clearPreview',
      input: {},
    });
    await waitFor(() => expect(appearance.clearPreview).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(14));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-conversation-open',
      capability: 'conversation.open',
      input: { workspaceId: 'two', sessionId: 'session-two' },
    });
    await waitFor(() => expect(onConversation).toHaveBeenCalledWith('two', 'session-two'));
    await waitFor(() => expect(response).toHaveBeenCalledTimes(15));

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-conversation-forged',
      capability: 'conversation.open',
      input: { workspaceId: 'one', sessionId: 'session-two' },
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(16));
    expect(response.mock.calls[15]?.[0].data.outcome.ok).toBe(false);
    expect(onConversation).toHaveBeenCalledTimes(1);

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-input-current',
      capability: 'input-request.current',
      input: {},
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(17));
    expect(response.mock.calls[16]?.[0].data.outcome.value).toEqual({
      pendingId: 'pending-one',
      request: { type: 'input', prompt: '请选择' },
    });

    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-input-answer',
      capability: 'input-request.answer',
      input: { action: { kind: 'choice', choiceId: 'ready', value: '继续' } },
    });
    await waitFor(() =>
      expect(answerInputRequest).toHaveBeenCalledWith({
        kind: 'choice',
        choiceId: 'ready',
        value: '继续',
      }),
    );
    await waitFor(() => expect(response).toHaveBeenCalledTimes(18));

    const bridgeCallsBeforeRejectedCatalog = call.mock.calls.length;
    clientPort.postMessage({
      kind: 'topos.surface.request',
      requestId: 'request-legacy-catalog-kind',
      capability: 'catalog.read',
      input: { kind: 'fixture-catalog' },
    });
    await waitFor(() => expect(response).toHaveBeenCalledTimes(19));
    expect(response.mock.calls[18]?.[0].data.outcome.ok).toBe(false);
    expect(call).toHaveBeenCalledTimes(bridgeCallsBeforeRejectedCatalog);
  });
});

describe('统一加载时限', () => {
  const opened = {
    path: '/plugin-surface/opaque/dist/surface.html',
    nonce: 'surface-nonce',
    sessionToken: 'surface-session',
    expiresAt: Date.now() + 300000,
    generation: 1,
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  async function advance(ms: number): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function failureOf(): string | null {
    return (
      document
        .querySelector('[data-surface-state="failed"]')
        ?.getAttribute('data-surface-failure') ?? null
    );
  }

  it('握手后一直不连接的界面在时限后进入未能加载态，并通知外层原因', async () => {
    vi.useFakeTimers();
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => opened)}
        surface={surface}
        onFailure={onFailure}
      />,
    );
    await advance(0);
    expect(screen.queryByTitle('夹具页面')).not.toBeNull();

    await advance(SURFACE_LOAD_TIMEOUT_MS - 1);
    expect(failureOf()).toBeNull();
    expect(onFailure).not.toHaveBeenCalled();

    await advance(1);
    expect(failureOf()).toBe('timeout');
    expect(screen.queryByTitle('夹具页面')).toBeNull();
    expect(onFailure).toHaveBeenCalledWith('timeout');
  });

  it('会话请求一直不答复时同样在时限后失败', async () => {
    vi.useFakeTimers();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(() => new Promise(() => undefined))}
        surface={surface}
      />,
    );
    await advance(SURFACE_LOAD_TIMEOUT_MS);
    expect(failureOf()).toBe('timeout');
  });

  it('嵌入页面首次加载时隐藏超过时限，返回后继续挂载而不误报超时', async () => {
    vi.useFakeTimers();
    let finish!: (module: { mountPluginSurface: typeof mount }) => void;
    const mount = vi.fn();
    const module = new Promise<{ mountPluginSurface: typeof mount }>((resolve) => {
      finish = resolve;
    });
    const loadModule = vi.fn(() => module);
    const onFailure = vi.fn();
    const props = {
      active: true,
      bridge: bridgeOf(async () => ({
        ...opened,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
        path: '/plugin-surface/opaque/dist/surface.js',
      })),
      loadModule,
      onFailure,
      surface: { ...surface, execution: 'embedded' as const },
    };
    const view = render(<PluginSurfaceHost {...props} visible />);
    await advance(0);
    expect(loadModule).toHaveBeenCalledOnce();

    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
    await act(async () => finish({ mountPluginSurface: mount }));
    await advance(SURFACE_LOAD_TIMEOUT_MS * 2);
    expect(failureOf()).toBeNull();
    expect(onFailure).not.toHaveBeenCalled();
    expect(mount).not.toHaveBeenCalled();

    view.rerender(<PluginSurfaceHost {...props} visible />);
    await advance(100);
    expect(mount).toHaveBeenCalledOnce();
    expect(failureOf()).toBeNull();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('会话打不开时保留「打开时出错」，不被随后的时限覆盖', async () => {
    vi.useFakeTimers();
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => Promise.reject(new Error('session failed')))}
        surface={surface}
        onFailure={onFailure}
      />,
    );
    await advance(SURFACE_LOAD_TIMEOUT_MS * 2);
    expect(failureOf()).toBe('open');
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith('open');
  });

  it('时限内完成握手和文档加载的界面不受时限影响', async () => {
    vi.useFakeTimers();
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => opened)}
        surface={surface}
        onFailure={onFailure}
      />,
    );
    await advance(0);
    const frame = screen.getByTitle('夹具页面') as HTMLIFrameElement;
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          kind: 'topos.surface.connect',
          nonce: 'surface-nonce',
          protocol: { major: 1, minor: 0 },
          surfaceId: 'fixture-route',
          generation: 1,
        },
      }),
    );
    fireEvent.load(frame);
    await advance(SURFACE_LOAD_TIMEOUT_MS * 3);
    expect(failureOf()).toBeNull();
    expect(screen.queryByTitle('夹具页面')).not.toBeNull();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('握手成功但文档未加载完成时仍受统一时限约束', async () => {
    vi.useFakeTimers();
    globalThis.MessageChannel = TestMessageChannel as unknown as typeof MessageChannel;
    const onFailure = vi.fn();
    render(
      <PluginSurfaceHost
        active
        bridge={bridgeOf(async () => opened)}
        surface={surface}
        onFailure={onFailure}
      />,
    );
    await advance(0);
    const frame = screen.getByTitle('夹具页面') as HTMLIFrameElement;
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          kind: 'topos.surface.connect',
          nonce: 'surface-nonce',
          protocol: { major: 1, minor: 0 },
          surfaceId: 'fixture-route',
          generation: 1,
        },
      }),
    );
    await advance(SURFACE_LOAD_TIMEOUT_MS);
    expect(failureOf()).toBe('timeout');
    expect(onFailure).toHaveBeenCalledWith('timeout');
  });
});

it('通知开关变化传入已挂载界面，不需重挂插件', async () => {
  const { PluginFeedbackLayer } = await import('@/app/composition/PluginFeedback.js');
  let notify!: () => Promise<unknown>;
  const mount = vi.fn(
    (_element: HTMLElement, client: { call(method: string, input?: object): Promise<unknown> }) => {
      notify = () => client.call('notification.deliver', { title: '提醒', body: '待处理' });
    },
  );
  const call = vi.fn(async () => ({
    path: '/plugin-surface/opaque/dist/surface.js',
    nonce: 'nonce',
    sessionToken: 'session',
    expiresAt: Date.now() + 300000,
    generation: 1,
    execution: 'embedded',
    exportName: 'mountPluginSurface',
  }));
  const bridge = bridgeOf(call);
  const loadModule = async () => ({ mountPluginSurface: mount });
  const notifySpy = vi.fn();
  window.__TOPOS_NOTIFY = notifySpy;
  const view = (enabled: boolean) => (
    <PluginFeedbackLayer clientNotifications={enabled} catalog={[]}>
      <PluginSurfaceHost
        active
        bridge={bridge}
        loadModule={loadModule}
        surface={{ ...surface, execution: 'embedded' }}
      />
    </PluginFeedbackLayer>
  );
  try {
    const rendered = render(view(false));
    await waitFor(() => expect(mount).toHaveBeenCalledOnce());
    await expect(notify()).resolves.toEqual({ status: 'disabled' });
    expect(notifySpy).not.toHaveBeenCalled();
    rendered.rerender(view(true));
    await expect(notify()).resolves.toEqual({ status: 'delivered' });
    expect(notifySpy).toHaveBeenCalledOnce();
    rendered.rerender(view(false));
    await expect(notify()).resolves.toEqual({ status: 'disabled' });
    expect(notifySpy).toHaveBeenCalledOnce();
    expect(mount).toHaveBeenCalledOnce();
  } finally {
    delete window.__TOPOS_NOTIFY;
  }
});
