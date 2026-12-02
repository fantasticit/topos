import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useReducer } from 'react';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { AppShell } from '@/app/shell/AppShell';
import { ShellNavigationTools } from '@/app/shell/ShellNavigationTools';
import { initialState, reduceApp, type AppAction } from '@/app/composition/app-state';

afterEach(cleanup);

it('设置期间移除可聚焦工具条，关闭后仍可返回设置前的导航位置', async () => {
  const toggleSidebar = vi.fn();
  let dispatch: (action: AppAction) => void;
  function Fixture() {
    const [state, send] = useReducer(reduceApp, { ...initialState(), workspaceId: 'a' });
    dispatch = send;
    const settingsOpen = state.overlay === 'settings';
    return (
      <AppShell
        scheme="light"
        connected
        settingsOpen={settingsOpen}
        sidebarCollapsed={false}
        compactViewport={false}
        compactSidebarOpen={false}
        onDismissSidebar={vi.fn()}
        sidebar={
          <AppSidebar state={state} dispatch={send} workspaces={[{ id: 'a', name: '工作区' }]} />
        }
        overlays={null}
        titlebarTools={
          <ShellNavigationTools
            hidden={settingsOpen}
            state={state}
            dispatch={send}
            collapsed={false}
            workspaces={[{ id: 'a', name: '工作区' }]}
            navigate={async (target) => {
              send({ type: 'restore-location', location: target });
              return true;
            }}
            actions={{ toggleSidebar, onNew: vi.fn() }}
          />
        }
      >
        <output data-route>{state.route}</output>
      </AppShell>
    );
  }
  const view = render(<Fixture />);
  expect(view.getByRole('button', { name: '后退' }).hasAttribute('disabled')).toBe(true);
  act(() => dispatch({ type: 'route', route: 'plugins' }));
  fireEvent.click(view.getByRole('button', { name: '收起侧边栏' }));
  expect(toggleSidebar).toHaveBeenCalledOnce();
  fireEvent.click(view.getByRole('button', { name: '设置' }));
  expect(view.container.querySelector('[data-shell-titlebar-tools]')).toBeNull();
  expect(view.container.querySelector('[data-shell-titlebar] button')).toBeNull();
  act(() => dispatch({ type: 'close-settings' }));
  expect(view.container.querySelector('[data-route]')?.textContent).toBe('plugins');
  expect(view.container.querySelector('[data-shell-titlebar-tools]')).not.toBeNull();
  await act(async () => fireEvent.click(view.getByRole('button', { name: '后退' })));
  expect(view.container.querySelector('[data-shell-titlebar-tools]')).toBeNull();
  await act(async () => {
    fireEvent.keyDown(window, { key: '[', code: 'BracketLeft', metaKey: true });
  });
  expect(view.container.querySelector('[data-route]')?.textContent).toBe('plugins');
  await act(async () => fireEvent.click(view.getByRole('button', { name: '后退' })));
  expect(view.container.querySelector('[data-route]')?.textContent).toBe('launchpad');
});

it.each([false, true])('设置整窗隔离主界面且关闭后恢复（壁纸=%s）', (wallpaper) => {
  document.documentElement.dataset.bgImage = wallpaper ? 'on' : 'off';
  const props = {
    scheme: 'light' as const,
    connected: true,
    sidebarCollapsed: false,
    compactViewport: false,
    compactSidebarOpen: false,
    onDismissSidebar: vi.fn(),
    sidebar: <button data-background-sidebar>侧栏动作</button>,
    children: <button data-background-content>正文动作</button>,
    overlays: <input data-settings-input />,
  };
  const view = render(<AppShell {...props} settingsOpen />);
  const frame = view.container
    .querySelector('[data-background-sidebar]')!
    .closest('.ant-layout-has-sider')!;
  expect(frame.hasAttribute('hidden')).toBe(true);
  expect(frame.hasAttribute('inert')).toBe(true);
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  expect(getComputedStyle(frame).display).toBe('none');
  expect(view.container.querySelector('[data-settings-input]')?.closest('[hidden]')).toBeNull();
  view.rerender(<AppShell {...props} settingsOpen={false} />);
  expect(frame.hasAttribute('hidden')).toBe(false);
  expect(frame.hasAttribute('inert')).toBe(false);
  expect(frame.getAttribute('aria-hidden')).not.toBe('true');
  delete document.documentElement.dataset.bgImage;
});
