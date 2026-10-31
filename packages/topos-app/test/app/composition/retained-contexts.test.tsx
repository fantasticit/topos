import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RetainedConversationOverlays } from '@/app/composition/ConversationOverlays.js';
import { RetainedRouteSurfaces } from '@/app/composition/RetainedPluginRoutes.js';
import { SurfaceContextsProvider, type SurfaceContexts } from '@/app/routing/surface-retention.js';
import type {
  PluginCatalogRow,
  PluginCatalogSurface,
} from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

const route: PluginCatalogSurface = {
  pluginId: '@fixture/owner',
  pluginState: 'active',
  id: 'fixture-page',
  title: '示例页面',
  icon: 'puzzle',
  slot: 'route',
  layout: 'page',
  lifecycle: 'runtime',
};
const overlay: PluginCatalogSurface = {
  ...route,
  id: 'fixture-overlay',
  slot: 'conversation-overlay',
  layout: 'panel',
};
const catalog = [
  { id: route.pluginId, digest: 'sha256:1', state: 'active', surfaces: [route, overlay] },
] as unknown as readonly PluginCatalogRow[];

/** 假宿主：每次签发一枚带序号的凭证，记下吊销了哪些。 */
function fakeHost() {
  let issued = 0;
  const closed: string[] = [];
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'plugin.surface.open') {
      issued += 1;
      return {
        path: `/plugin-surface/token-${String(issued)}/dist/index.html`,
        nonce: `nonce-${String(issued)}`,
        sessionToken: `token-${String(issued)}`,
        generation: 1,
      };
    }
    if (method === 'plugin.surface.close') {
      closed.push(String(params?.sessionToken));
    }
    return {};
  });
  const bridge = {
    previewOrigin: 'http://127.0.0.1:43110',
    call,
    attach() {},
    subscribe: () => () => {},
    close() {},
    closed: new Promise(() => undefined),
  } as unknown as HostBridge;
  return { bridge, closed };
}

const contextsOf = (workspaces: string[], sessions: string[] = []): SurfaceContexts => ({
  workspaces: new Set(workspaces),
  sessions: new Set(sessions),
  listedWorkspaces: new Set(workspaces),
});
const frames = () => document.querySelectorAll('iframe[data-plugin-surface]');
const within = (contexts: SurfaceContexts, node: ReactNode) => (
  <SurfaceContextsProvider value={contexts}>{node}</SurfaceContextsProvider>
);

describe('工作区或会话被删除时释放保留着的界面', () => {
  it('主窗口插件页：所在工作区被删除，隐藏着的那一份卸下并吊销', async () => {
    const host = fakeHost();
    const page = (workspaceId: string) => (
      <RetainedRouteSurfaces
        routes={[route]}
        catalog={catalog}
        route={route.id}
        workspaceId={workspaceId}
        workspace={{ id: workspaceId, name: workspaceId }}
        host={{ bridge: host.bridge }}
      />
    );
    const view = render(within(contextsOf(['w1', 'w2']), page('w1')));
    await waitFor(() => expect(frames()).toHaveLength(1));
    view.rerender(within(contextsOf(['w1', 'w2']), page('w2')));
    await waitFor(() => expect(frames()).toHaveLength(2));

    view.rerender(within(contextsOf(['w2']), page('w2')));
    expect(frames()).toHaveLength(1);
    expect(host.closed).toEqual(['token-1']);
  });

  it('工作栏弹窗：所属会话被删除，隐藏着的那一份卸下并吊销', async () => {
    const host = fakeHost();
    const dialogs = (sessionId: string, known: string[]) =>
      within(
        contextsOf(['w1'], known),
        <RetainedConversationOverlays
          bridge={host.bridge}
          catalog={catalog}
          surfaces={[overlay]}
          conversation={{ sessionId, title: sessionId, pulse: 0 }}
          workspaceId="w1"
          open={overlay}
          onClose={() => undefined}
        />,
      );
    const view = render(dialogs('s1', ['s1', 's2']));
    await waitFor(() => expect(frames()).toHaveLength(1));
    view.rerender(dialogs('s2', ['s1', 's2']));
    await waitFor(() => expect(frames()).toHaveLength(2));

    view.rerender(dialogs('s2', ['s2']));
    expect(frames()).toHaveLength(1);
    expect(host.closed).toEqual(['token-1']);
  });
});
