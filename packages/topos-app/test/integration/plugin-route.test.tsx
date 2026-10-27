import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState, type AppState } from '@/app/composition/app-state.js';
import { MAIN_ROUTES } from '@/app/routing/nav.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

describe('工作栏：每一页都说得出自己是哪一页', () => {
  it('对话页与起始页之外的每一条主路由都有抬头', () => {
    for (const route of MAIN_ROUTES.filter((one) => one !== 'transcript' && one !== 'launchpad')) {
      cleanup();
      render(<AppWorkbar route={route} connected={true} />);

      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(route);
    }
  });
});

function sidebarState(route: AppState['route']): AppState {
  return { ...initialState(), route };
}

describe('插件路由：有一个够得着的去处', () => {
  it('未注册插件入口时不出现写死的入口', () => {
    const view = render(
      <AppSidebar state={sidebarState('launchpad')} dispatch={vi.fn()} workspaces={[]} />,
    );
    expect(view.container.querySelector('[data-nav-route="sample-route"]')).toBeNull();
  });

  it('缺省目录入口收进更多，选择后切到对应路由并关闭菜单', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'sample-route', title: '示例插件甲', icon: null }]}
        state={sidebarState('launchpad')}
        dispatch={dispatch}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav-route="sample-route"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(document.querySelector('[data-nav-route="sample-route"]') as Element);

    expect(dispatch.mock.calls).toEqual([[{ type: 'route', route: 'sample-route' }]]);
    await waitFor(() =>
      expect(document.querySelector('[data-nav-route="sample-route"]')).toBeNull(),
    );
  });

  it('当前缺省插件页让更多入口和对应菜单项都处于选中状态', async () => {
    const user = userEvent.setup();
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'sample-route', title: '示例插件甲', icon: null }]}
        state={sidebarState('sample-route')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav-more]')?.getAttribute('data-active')).toBe(
      'true',
    );
    expect(view.container.querySelector('[data-nav-more]')?.getAttribute('aria-current')).toBe(
      'page',
    );
    await user.click(screen.getByRole('button', { name: '更多' }));
    expect(
      document.querySelector('[data-nav-route="sample-route"]')?.getAttribute('aria-current'),
    ).toBe('page');
  });

  it('插件入口不进入一级导航闭集', () => {
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'sample-route', title: '示例插件甲', icon: null }]}
        state={sidebarState('sample-route')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav="sample-route"]')).toBeNull();
  });

  it('没有缺省目录入口时不显示空的更多菜单', () => {
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'featured', title: '精选', icon: null, primary: true }]}
        state={sidebarState('launchpad')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav-more]')).toBeNull();
  });

  it('primary 插件页只选中自己，不保留新建任务的选中态', () => {
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'featured', title: '精选', icon: null, primary: true }]}
        state={sidebarState('featured')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav="new"]')?.getAttribute('data-active')).toBe(
      'false',
    );
    expect(
      view.container.querySelector('[data-nav-route="featured"]')?.getAttribute('data-active'),
    ).toBe('true');
  });

  it('primary 插件入口紧邻新建任务，宿主插件目录随后，缺省页面最后聚合进更多', () => {
    const view = render(
      <AppSidebar
        additionalNav={[
          { id: 'featured', title: '精选', icon: null, primary: true },
          { id: 'gallery', title: '图库', icon: null, primary: true },
          { id: 'sample-route', title: '示例插件甲', icon: null },
        ]}
        state={sidebarState('launchpad')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(
      [...view.container.querySelectorAll('[data-nav]')].map((node) =>
        node.getAttribute('data-nav'),
      ),
    ).toEqual(['new', 'featured', 'gallery', 'catalog', 'more']);
  });
});

describe('侧栏一级入口顺序', () => {
  it('平台的「插件」与插件声明的一级入口共用 order 数轴：order 小的在它之前，大的在它之后', () => {
    const view = render(
      <AppSidebar
        additionalNav={[
          { id: 'first-nav', title: '文件', icon: null, primary: true, order: 0 },
          { id: 'second-nav', title: '插件页二', icon: null, primary: true, order: 100 },
          { id: 'third-nav', title: '插件页三', icon: null, primary: true, order: 200 },
          { id: 'fourth-nav', title: '插件页四', icon: null, primary: true, order: 300 },
        ]}
        state={sidebarState('launchpad')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(
      [...view.container.querySelectorAll('[data-nav]')].map((node) =>
        node.getAttribute('data-nav'),
      ),
    ).toEqual(['new', 'first-nav', 'catalog', 'second-nav', 'third-nav', 'fourth-nav']);
  });
});

describe('插件路由：挂载目录声明的隔离页面', () => {
  it('根据插件目录打开 Surface，而不是识别具体插件', async () => {
    const bridge = createFakeHost();
    Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
    const inner = bridge.call.bind(bridge);
    bridge.call = async (method, params) => {
      if (method === 'plugin.list') {
        return [
          {
            id: '@fixture/sample-route',
            version: '0.0.1',
            digest: 'sha256:sample-route',
            source: 'bundled',
            state: 'active',
            capability: { title: '示例插件甲', description: '合成插件夹具。', icon: null },
            surfaces: [
              {
                id: 'sample-route',
                title: '示例插件甲',
                icon: 'squares-four',
                slot: 'route',
                layout: 'page',
                lifecycle: 'runtime',
              },
            ],
          },
        ];
      }
      if (method === 'plugin.surface.open') {
        return {
          path: '/plugin-surface/opaque/dist/surface-app/index.html',
          nonce: 'sample-route-nonce',
          sessionToken: 'sample-route-session',
          generation: 1,
        };
      }
      return inner(method, params);
    };

    render(<App bridge={bridge} initial={{ ...initialState(), route: 'sample-route' }} />);

    await waitFor(() => {
      const frame = document.querySelector('iframe[data-plugin-surface="sample-route"]');
      expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(frame?.getAttribute('src')).toContain('/dist/surface-app/index.html');
      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(
        'sample-route',
      );
    });
  });

  it('切到其他路由再返回时保留已访问页面与会话', async () => {
    const bridge = createFakeHost();
    Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
    const inner = bridge.call.bind(bridge);
    const open = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/surface-app/index.html',
      nonce: 'route-nonce',
      sessionToken: 'route-session',
      generation: 1,
    }));
    bridge.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: '工作区' }];
      }
      if (method === 'session.list') {
        return [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }];
      }
      if (method === 'plugin.list') {
        return [
          {
            id: '@fixture/route',
            version: '0.0.1',
            digest: 'sha256:route',
            source: 'bundled',
            state: 'active',
            capability: { title: '夹具', description: '路由夹具。', icon: null },
            surfaces: [
              {
                id: 'fixture-page',
                title: '夹具页面',
                icon: 'squares-four',
                slot: 'route',
                layout: 'page',
                lifecycle: 'runtime',
                navPlacement: 'primary',
                order: 10,
              },
            ],
          },
        ];
      }
      return method === 'plugin.surface.open' ? open() : inner(method, params);
    };
    render(
      <App
        bridge={bridge}
        initial={{ ...initialState(), route: 'fixture-page', workspaceId: 'w1' }}
      />,
    );
    const frame = await screen.findByTitle('夹具页面');
    expect(open).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector('[data-nav="catalog"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-main="plugins"]')).not.toBeNull());
    expect(frame.closest('[hidden]')).not.toBeNull();
    expect(frame.closest('[inert]')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-nav-route="fixture-page"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-main="fixture-page"]')).not.toBeNull(),
    );

    expect(screen.getByTitle('夹具页面')).toBe(frame);
    expect(open).toHaveBeenCalledTimes(1);
    expect(frame.closest('[hidden]')).toBeNull();

    fireEvent.click(await waitFor(() => document.querySelector('[data-session="s1"]') as Element));
    await waitFor(() => expect(document.querySelector('[data-main="transcript"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-nav-route="fixture-page"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-main="fixture-page"]')).not.toBeNull(),
    );
    expect(screen.getByTitle('夹具页面')).toBe(frame);
    expect(open).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector('[data-nav="new"]') as Element);
    await waitFor(() => expect(document.querySelector('[data-main="launchpad"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-nav-route="fixture-page"]') as Element);
    await waitFor(() =>
      expect(document.querySelector('[data-main="fixture-page"]')).not.toBeNull(),
    );
    expect(screen.getByTitle('夹具页面')).toBe(frame);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('插件页不摆输入框', () => {
    render(<App initial={{ ...initialState(), route: 'sample-route' }} />);

    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('sample-route');
    expect(document.querySelector('[data-composer]')).toBeNull();
  });
});
