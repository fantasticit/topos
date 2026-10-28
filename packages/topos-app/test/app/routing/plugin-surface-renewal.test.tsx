import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { EmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('常驻嵌入界面到期后读取与确认均使用新凭证且不重挂载', async () => {
  let client: EmbeddedSurfaceClient | undefined;
  let version = 0;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const call = vi.fn(async (method: string) => {
    if (method === 'plugin.surface.open') {
      return {
        path: '/plugin-surface/session/dist/surface.js',
        nonce: 'nonce',
        sessionToken: `token-${++version}`,
        generation: 1,
        expiresAt: Date.now() + 300000,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
      };
    }
    return { saved: true };
  });
  const mount = vi.fn((_element: HTMLElement, provided: EmbeddedSurfaceClient) => {
    client = provided;
    return () => undefined;
  });
  const loadModule = async () => ({ mountPluginSurface: mount });
  render(
    <PluginSurfaceHost
      active
      bridge={{ call, previewOrigin: 'http://127.0.0.1:43110' }}
      loadModule={loadModule}
      surface={{
        pluginId: '@fixture/owner',
        pluginState: 'active',
        id: 'fixture-panel',
        title: '示例界面',
        icon: 'puzzle',
        slot: 'app-feedback',
        layout: 'inline',
        lifecycle: 'runtime',
        execution: 'embedded',
      }}
    />,
  );
  await waitFor(() => expect(client).toBeDefined());
  await client!.callControl('fixture.read');
  expect(call).toHaveBeenLastCalledWith('plugin.call', {
    pluginId: '@fixture/owner',
    method: 'fixture.read',
    params: {},
    surfaceSession: 'token-1',
  });
  clock.mockReturnValue(301001);
  await client!.callControl('fixture.confirm', { id: 'item-1' });
  expect(call).toHaveBeenLastCalledWith('plugin.call', {
    pluginId: '@fixture/owner',
    method: 'fixture.confirm',
    params: { id: 'item-1' },
    surfaceSession: 'token-2',
  });
  await client!.callControl('fixture.read');
  expect(call).toHaveBeenLastCalledWith('plugin.call', {
    pluginId: '@fixture/owner',
    method: 'fixture.read',
    params: {},
    surfaceSession: 'token-2',
  });
  expect(version).toBe(2);
  expect(mount).toHaveBeenCalledTimes(1);
});

it.each(['hide', 'unmount'] as const)('续签期间 %s 后不会继续提交写操作', async (action) => {
  let client: EmbeddedSurfaceClient | undefined;
  let release!: (value: unknown) => void;
  const renewed = new Promise((resolve) => {
    release = resolve;
  });
  let opens = 0;
  const session = {
    path: '/plugin-surface/session/dist/surface.js',
    nonce: 'nonce',
    sessionToken: 'old',
    generation: 1,
    expiresAt: 300000,
    execution: 'embedded',
    exportName: 'mountPluginSurface',
  };
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
  const call = vi.fn(async (method: string) => {
    if (method === 'plugin.surface.open') {
      return ++opens === 1 ? session : renewed;
    }
    return {};
  });
  const props = {
    active: true,
    bridge: { call, previewOrigin: 'http://127.0.0.1:43110' },
    loadModule: async () => ({
      mountPluginSurface: (_element: HTMLElement, provided: EmbeddedSurfaceClient) => {
        client = provided;
        return () => undefined;
      },
    }),
    surface: {
      pluginId: '@fixture/owner',
      pluginState: 'active' as const,
      id: 'fixture-panel',
      title: '示例界面',
      icon: 'puzzle',
      slot: 'app-feedback' as const,
      layout: 'inline' as const,
      lifecycle: 'runtime' as const,
      execution: 'embedded' as const,
    },
  };
  const view = render(<PluginSurfaceHost {...props} />);
  await waitFor(() => expect(client).toBeDefined());
  clock.mockReturnValue(300001);
  const rejected = expect(client!.callControl('fixture.confirm')).rejects.toThrow();
  await waitFor(() => expect(opens).toBe(2));
  if (action === 'hide') {
    view.rerender(<PluginSurfaceHost {...props} visible={false} />);
  } else {
    view.unmount();
  }
  await rejected;
  const { act } = await import('@testing-library/react');
  await act(async () => {
    release({ ...session, sessionToken: 'new', expiresAt: 600000 });
    await renewed;
  });
  expect(call.mock.calls.every(([method]) => method !== 'plugin.call')).toBe(true);
});
