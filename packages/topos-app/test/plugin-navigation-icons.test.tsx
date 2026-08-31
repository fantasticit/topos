import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { appUiExtensions } from '@/ui-extensions.js';
import { AppSidebar } from '@/AppSidebar.js';
import { initialState } from '@/app-state.js';
afterEach(cleanup);
it('折叠侧栏真实挂载插件图标并在插件撤销时清理', async () => {
  let mounted = 0;
  let disposed = 0;
  const off = await appUiExtensions.activate('navigation-fixture', (registrar) => {
    registrar.register('nav.item', {
      id: 'navigation-fixture:main',
      label: '外部工具',
      route: 'plugin:navigation-fixture:main',
      mount: () => undefined,
      mountIcon(container, _input, context) {
        mounted++;
        const icon = document.createElement('span');
        icon.dataset.navigationFixture = context.owner;
        container.append(icon);
        return () => {
          disposed++;
          icon.remove();
        };
      },
    });
  });
  try {
    render(
      <AppSidebar
        state={{ ...initialState(), sidebarCollapsed: true }}
        workspaces={[]}
        dispatch={() => undefined}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-navigation-fixture]')).not.toBeNull());
    expect(mounted).toBe(1);
    await act(async () => off());
    expect(document.querySelector('[data-navigation-fixture]')).toBeNull();
    expect(disposed).toBe(1);
  } finally {
    off();
  }
});
