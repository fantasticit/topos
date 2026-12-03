import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SidebarSectionsProvider } from '@/app/composition/SidebarSections.js';
import { useShellContributions } from '@/app/shell/shell-contributions.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const mounted = vi.hoisted(() => vi.fn());
vi.mock('@/app/routing/PluginSurfaceHost.js', () => ({
  PluginSurfaceHost: (props: { appearance?: unknown }) => {
    mounted(props);
    return <div data-drawer-surface />;
  },
}));
afterEach(() => {
  cleanup();
  mounted.mockClear();
});

const catalog = pluginCatalogRowsOf([
  {
    id: '@fixture/owner',
    version: '1',
    digest: 'digest',
    source: 'bundled',
    state: 'active',
    capability: { title: '资源', description: '', icon: null },
    controls: ['items.read'],
    surfaces: [
      {
        id: 'fixture-home',
        title: '资源',
        icon: 'folder',
        slot: 'route',
        layout: 'page',
        lifecycle: 'runtime',
        sidebarSection: { method: 'items.read', order: 1 },
      },
    ],
  },
]);

function Slots() {
  return <>{useShellContributions().beforeTasks}</>;
}

it('侧栏条目以抽屉打开插件界面时，带上与会话内入口相同的外观端口', async () => {
  const bridge = {
    call: vi.fn(async () => ({
      items: [
        {
          key: 'row',
          title: '条目',
          input: {},
          actions: [
            { key: 'profile', title: '设置', presentation: 'drawer', input: { view: 'p' } },
          ],
        },
      ],
      actions: [],
    })),
  } as unknown as HostBridge;
  const appearance = { tokens: vi.fn() } as unknown as AppearancePlatformPort;
  render(
    <SidebarSectionsProvider
      appearance={appearance}
      catalog={catalog}
      bridge={bridge}
      workspaceId="w1"
      onOpen={() => undefined}
    >
      <Slots />
    </SidebarSectionsProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: '条目操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '设置' }));
  await waitFor(() => expect(mounted).toHaveBeenCalled());
  expect(mounted.mock.calls.at(-1)?.[0]).toMatchObject({ appearance });
});
