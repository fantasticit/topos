import { MAIN_ROUTES } from '@/app/routing/nav.js';
/**
 * 「定时任务」这条主路由**接全了没有**。
 *
 * 一条路由不是一处改动，是一串：路由表 → 侧栏那个去处 → 工作栏标题 → 主区那个分支。
 * 少任何一环都不会报错，只会以各自的方式坏掉，而其中最阴的是**工作栏标题**：
 * 漏掉 `ROUTE_TITLES` 的现象是一整页没有抬头——页面本身好好的，没有任何一处出错。
 * 因此这里守的是"每一条有正文的主路由都说得出自己叫什么"，不是单点一个 `automation`。
 *
 * **它叫「定时任务」不叫「任务」**：起始页正文已经负责说明正在新建任务，工作栏不再
 * 重复这一层；管理页仍需要稳定抬头。这条只在措辞里，不在断言里（断结构不断文案）。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState, type AppState } from '@/app/composition/app-state.js';
import { PLUGIN_SURFACES } from '@/app/routing/plugin-surfaces.js';
import { createFakeHost } from '../fake-host.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';

afterEach(cleanup);

describe('路由表认得这条路由', () => {
  it('「定时任务」不在 app 的编译期插件注册表里', () => {
    expect(PLUGIN_SURFACES.some((surface) => surface.id === 'automation')).toBe(false);
  });
});

describe('工作栏：每一页都说得出自己是哪一页', () => {
  /**
   * **除了对话页和自带主标题的起始页，每一条主路由都必须有标题。**
   *
   * 对话页故意没有（那一格让给会话标题，见 `AppWorkbar` 的注释）。其余每一条漏一格
   * 就是一页没有抬头，而这条用例是唯一挡得住它的东西——单独断 `automation` 的话，
   * 下一条新路由照样会漏。
   */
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

describe('侧栏：有一个够得着的去处', () => {
  it('未注册插件入口时不出现写死的定时任务', () => {
    const view = render(
      <AppSidebar state={sidebarState('launchpad')} dispatch={vi.fn()} workspaces={[]} />,
    );
    expect(view.container.querySelector('[data-nav-route="automation"]')).toBeNull();
  });
  it('点它就切到「定时任务」', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'automation', title: '定时任务', icon: null }]}
        state={sidebarState('launchpad')}
        dispatch={dispatch}
        workspaces={[]}
      />,
    );

    await user.click(view.container.querySelector('[data-nav-route="automation"]') as Element);

    expect(dispatch.mock.calls).toEqual([[{ type: 'route', route: 'automation' }]]);
  });

  it('人在这一页时那一项是选中的', () => {
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'automation', title: '定时任务', icon: null }]}
        state={sidebarState('automation')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(
      view.container.querySelector('[data-nav-route="automation"]')?.getAttribute('data-active'),
    ).toBe('true');
  });

  /**
   * **不进 `PRIMARY_NAV`。** 那张表是一级导航的闭集（`app.behavior` 那条用例逐字钉着
   * `['library', 'catalog']`），而「定时任务」是它旁边的一个去处，不是它的第三项。
   * 这条断言守的是那个闭集没被顺手撑开。
   */
  it('它是一个去处，不是一级导航的第三项', () => {
    const view = render(
      <AppSidebar
        additionalNav={[{ id: 'automation', title: '定时任务', icon: null }]}
        state={sidebarState('automation')}
        dispatch={vi.fn()}
        workspaces={[]}
      />,
    );

    expect(view.container.querySelector('[data-nav="automation"]')).toBeNull();
  });
});

describe('主区：这条路由真有正文', () => {
  it('停在目录声明的插件路由时挂载隔离页面', async () => {
    const bridge = createFakeHost();
    Object.defineProperty(bridge, 'previewOrigin', { value: 'http://127.0.0.1:43110' });
    const inner = bridge.call.bind(bridge);
    bridge.call = async (method, params) => {
      if (method === 'plugin.list') {
        return [
          {
            id: '@topos/plugin-automation',
            version: '0.0.1',
            digest: 'sha256:automation',
            source: 'bundled',
            state: 'active',
            capability: { title: '定时任务', description: '按计划执行任务。', icon: null },
            surfaces: [
              {
                id: 'automation',
                title: '定时任务',
                icon: 'calendar-clock',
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
          nonce: 'automation-nonce',
          sessionToken: 'automation-session',
          generation: 1,
        };
      }
      return inner(method, params);
    };
    render(<App bridge={bridge} initial={{ ...initialState(), route: 'automation' }} />);
    await waitFor(() => {
      const frame = document.querySelector('iframe[data-plugin-surface="automation"]');
      expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
      expect(frame?.getAttribute('src')).toContain('/dist/surface-app/index.html');
      expect(screen.getByTestId('workbar-title').getAttribute('data-workbar-route')).toBe(
        'automation',
      );
    });
  });

  /** 这一页没有输入框——它不是一段对话（`composerPlacementOf` 的兜底就是这条）。 */
  it('这一页不摆输入框', () => {
    render(<App initial={{ ...initialState(), route: 'automation' }} />);

    expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('automation');
    expect(document.querySelector('[data-composer]')).toBeNull();
  });
});
