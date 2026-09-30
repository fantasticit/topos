import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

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
  it('只凭目录 surface 请求短期会话，并创建仅 allow-scripts 的 iframe', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/opaque/dist/surface.html',
      nonce: 'surface-nonce',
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
});
