import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  EmbeddedPluginSurface,
  type EmbeddedSurfaceModule,
} from '@/app/routing/EmbeddedPluginSurface.js';
import { SurfaceNotVisibleError } from '@/app/routing/plugin-surface-activity.js';
import type { EmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';
import type { OpenPluginTopicRequest } from '@/platform/host/plugin-topic-client.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';

afterEach(cleanup);

const surface: PluginCatalogSurface = {
  pluginId: '@fixture/embedded',
  pluginState: 'active',
  id: 'fixture-route',
  title: '夹具页面',
  icon: 'puzzle',
  slot: 'route',
  layout: 'workspace',
  lifecycle: 'runtime',
  execution: 'embedded',
};

type Mount = (element: HTMLElement, client: EmbeddedSurfaceClient) => unknown;

function renderSurface(
  module: EmbeddedSurfaceModule | Promise<EmbeddedSurfaceModule>,
  overrides: Partial<Parameters<typeof EmbeddedPluginSurface>[0]> = {},
) {
  const props = {
    exportName: 'mountPluginSurface',
    loadModule: vi.fn(async () => module),
    onFailure: vi.fn(),
    onReady: vi.fn(),
    perform: vi.fn(async () => ({ ok: true })),
    source: {},
    src: 'topos-plugin://localhost/plugin-surface/token/dist/surface.js',
    surface,
    ...overrides,
  };
  return { props, view: render(<EmbeddedPluginSurface {...props} />) };
}

describe('EmbeddedPluginSurface', () => {
  it('隐藏后暂停主题订阅，返回时原页面续订并通知同步', async () => {
    let client: EmbeddedSurfaceClient | undefined;
    const close = vi.fn();
    const openPluginTopic = vi.fn(async (request: OpenPluginTopicRequest) => ({
      subscriptionId: 'host-sub',
      plugin: { id: request.pluginId, version: '1.0.0', generation: 1, topic: request.topic },
      close,
      closed: new Promise<never>(() => undefined),
    }));
    const onResync = vi.fn();
    const { props, view } = renderSurface(
      {
        mountPluginSurface: ((_element, received) => {
          client = received;
        }) satisfies Mount,
      },
      {
        source: { openPluginTopic },
        surface: { ...surface, topics: ['fixture.updates'] },
        visible: true,
      },
    );
    await waitFor(() => expect(client).toBeDefined());
    client?.subscribe('fixture.updates', () => undefined, onResync);
    await waitFor(() => expect(openPluginTopic).toHaveBeenCalledTimes(1));

    view.rerender(<EmbeddedPluginSurface {...props} visible={false} />);
    expect(close).toHaveBeenCalledTimes(1);
    view.rerender(<EmbeddedPluginSurface {...props} visible />);
    await waitFor(() => expect(openPluginTopic).toHaveBeenCalledTimes(2));
    expect(onResync).toHaveBeenCalledTimes(1);
    expect(props.loadModule).toHaveBeenCalledTimes(1);
  });

  it('按签发地址加载模块、调用声明的导出挂到独立根上，卸载时调用 disposer 并关闭 client', async () => {
    const dispose = vi.fn();
    let captured: { element: HTMLElement; client: EmbeddedSurfaceClient } | undefined;
    const mount: Mount = (element, client) => {
      captured = { element, client };
      return dispose;
    };
    const { props, view } = renderSurface({ mountPluginSurface: mount });

    await waitFor(() => expect(props.onReady).toHaveBeenCalledTimes(1));
    expect(props.loadModule).toHaveBeenCalledWith(props.src);
    expect(captured?.element.dataset.pluginSurfaceRoot).toBe('fixture-route');
    expect(view.container.contains(captured?.element ?? null)).toBe(true);

    view.unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(captured?.client.call('workspace.list')).rejects.toThrow(Error);
    expect(props.onFailure).not.toHaveBeenCalled();
  });

  it('client 请求经共用裁决转发，带上能力名与输入', async () => {
    let client: EmbeddedSurfaceClient | undefined;
    const { props } = renderSurface({
      mountPluginSurface: ((_element, received) => {
        client = received;
      }) satisfies Mount,
    });

    await waitFor(() => expect(client).toBeDefined());
    await expect(client?.call('workspace.list', { a: 1 })).resolves.toEqual({ ok: true });
    expect(props.perform).toHaveBeenCalledWith(
      { capability: 'workspace.list', input: { a: 1 } },
      expect.objectContaining({ topics: expect.any(Object) }),
    );
  });

  it.each([
    ['模块缺少声明的导出', async () => ({ other: () => undefined })],
    [
      '模块加载失败',
      async (): Promise<EmbeddedSurfaceModule> => {
        throw new Error('load failed');
      },
    ],
  ])('%s 时只报失败，不报就绪', async (_label, load) => {
    const { props } = renderSurface({}, { loadModule: vi.fn(load) });

    await waitFor(() => expect(props.onFailure).toHaveBeenCalledTimes(1));
    expect(props.onReady).not.toHaveBeenCalled();
  });

  it('挂载完成前就卸载：立即调用迟到的 disposer，不报就绪', async () => {
    let finish: (value: () => void) => void = () => undefined;
    const dispose = vi.fn();
    const { props, view } = renderSurface({
      mountPluginSurface: (() =>
        new Promise<() => void>((resolve) => {
          finish = resolve;
        })) satisfies Mount,
    });
    await waitFor(() => expect(props.loadModule).toHaveBeenCalled());

    view.unmount();
    finish(dispose);

    await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
    expect(props.onReady).not.toHaveBeenCalled();
  });

  it('模块自带的样式注入到界面容器里，卸载时随容器一起清掉', async () => {
    const { props, view } = renderSurface({
      __toposSurfaceCss: '.fixture { color: inherit; }',
      mountPluginSurface: (() => undefined) satisfies Mount,
    });
    await waitFor(() => expect(props.onReady).toHaveBeenCalled());
    const host = view.container.querySelector('[data-plugin-surface="fixture-route"]');

    expect(host?.querySelector('style')?.textContent).toBe('.fixture { color: inherit; }');
    view.unmount();
    expect(
      [...document.querySelectorAll('style')].some((one) => one.textContent?.includes('.fixture')),
    ).toBe(false);
  });

  it('非路由界面的挂载失败不进入缓存路由重试', async () => {
    let first = true;
    const mount = vi.fn(async () => {
      if (first) {
        first = false;
        throw new SurfaceNotVisibleError('界面已隐藏');
      }
    });
    const { props } = renderSurface(
      { mountPluginSurface: mount },
      { surface: { ...surface, slot: 'settings' } },
    );

    await waitFor(() => expect(props.onFailure).toHaveBeenCalledTimes(1));
    expect(mount).toHaveBeenCalledTimes(1);
    expect(props.onReady).not.toHaveBeenCalled();
  });

  it('挂载前给出的实时卡实例在挂载后可读到', async () => {
    const seen = vi.fn();
    const instances = [{ key: 'k1', payload: { n: 1 } }];
    const { props } = renderSurface(
      {
        mountPluginSurface: ((_element, client) => {
          client.onInstances(seen);
        }) satisfies Mount,
      },
      { instances },
    );

    await waitFor(() => expect(props.onReady).toHaveBeenCalled());
    expect(seen).toHaveBeenCalledWith(instances);
  });
});
