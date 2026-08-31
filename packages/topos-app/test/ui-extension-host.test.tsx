import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginMountPoint, appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('fixture');
});

describe('通用插件挂载点', () => {
  it('失败后切换贡献可恢复，并清理失败前登记的资源', () => {
    const dispose = vi.fn();
    const broken = {
      owner: 'fixture',
      id: 'fixture:broken',
      mount(
        container: HTMLElement,
        _input: unknown,
        context: { onDispose?: ((dispose: () => void) => void) | undefined },
      ) {
        context.onDispose?.(dispose);
        container.append(document.createElement('span'));
        throw new Error('failed');
      },
    };
    const view = render(<PluginMountPoint contribution={broken} />);
    expect(dispose).toHaveBeenCalledTimes(1);
    const mount = vi.fn();
    view.rerender(
      <PluginMountPoint contribution={{ owner: 'fixture', id: 'fixture:good', mount }} />,
    );
    expect(mount).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-plugin-fallback]')).toBeNull();
  });
  it('把容器交给贡献并在组件卸载时执行清理', () => {
    let disposed = false;
    appUiExtensions.register('fixture', 'panes.route', {
      id: 'fixture:main',
      key: 'plugin:fixture:main',
      title: 'Fixture',
      mount(container) {
        container.dataset.fixtureMounted = 'true';
        return () => {
          disposed = true;
        };
      },
    });
    const route = appUiExtensions.keyed('panes.route', 'plugin:fixture:main');
    if (route === undefined) {
      throw new Error('fixture route missing');
    }

    const view = render(<PluginMountPoint contribution={route} input={{ value: 1 }} />);
    expect(document.querySelector('[data-fixture-mounted="true"]')).not.toBeNull();
    view.unmount();
    expect(disposed).toBe(true);
  });

  it('外来 mount 抛出时退回宿主提供的 L0 表面', () => {
    appUiExtensions.register('fixture', 'panes.route', {
      id: 'fixture:broken',
      key: 'plugin:fixture:broken',
      title: 'Fixture',
      mount() {
        throw new Error('broken');
      },
    });
    const route = appUiExtensions.keyed('panes.route', 'plugin:fixture:broken');
    if (route === undefined) {
      throw new Error('fixture route missing');
    }

    const view = render(
      <PluginMountPoint contribution={route} fallback={<div data-l0-fallback="true" />} />,
    );
    expect(view.container.querySelector('[data-l0-fallback="true"]')).not.toBeNull();
  });
});
it('输入更新复用插件实例，只有宿主卸载才dispose', () => {
  const update = vi.fn();
  const dispose = vi.fn();
  const mount = vi.fn(() => ({ update, dispose }));
  const contribution = { owner: 'fixture', id: 'fixture:live', mount };
  const view = render(<PluginMountPoint contribution={contribution} input={{ count: 1 }} />);
  view.rerender(<PluginMountPoint contribution={{ ...contribution }} input={{ count: 2 }} />);
  expect(mount).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({ count: 2 });
  expect(dispose).not.toHaveBeenCalled();
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('同owner同renderer的事件贡献切换只更新输入，不丢失插件实例', () => {
  const update = vi.fn();
  const dispose = vi.fn();
  const mount = vi.fn(() => ({ update, dispose }));
  const view = render(
    <PluginMountPoint
      contribution={{ owner: 'fixture', id: 'fixture:started', mount }}
      input={{ status: 'running' }}
    />,
  );
  view.rerender(
    <PluginMountPoint
      contribution={{ owner: 'fixture', id: 'fixture:status', mount }}
      input={{ status: 'completed' }}
    />,
  );
  expect(mount).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({ status: 'completed' });
  expect(dispose).not.toHaveBeenCalled();
});
