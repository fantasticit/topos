import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useContext } from 'react';

import { PluginInputRequestSurfaces } from '@/app/composition/PluginInputRequestSurfaces.js';
import { RequestConfigurationContext } from '@/features/conversation/ui/requests/RequestConfigurationProvider.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

const catalog: readonly PluginCatalogRow[] = [
  {
    id: '@fixture/configurator',
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state: 'active',
    capability: { title: '配置器', description: '夹具', icon: null },
    surfaces: [
      {
        pluginId: '@fixture/configurator',
        pluginState: 'active',
        id: 'request-editor',
        title: '请求配置器',
        icon: 'question',
        slot: 'input-request',
        layout: 'inline',
        lifecycle: 'runtime',
      },
    ],
  },
];

function RequestFixture() {
  const renderConfiguration = useContext(RequestConfigurationContext);
  return renderConfiguration({
    pendingId: 'pending-one',
    request: {
      type: 'input',
      prompt: '请补齐配置。',
      configuration: {
        pluginId: '@fixture/configurator',
        surfaceId: 'request-editor',
        payload: { target: 'one' },
      },
    },
    onAction: vi.fn(),
  });
}

describe('通用插件输入请求表面', () => {
  it('只按配置信封与插件目录定位表面，不解释插件载荷', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/fixture/request.html',
      nonce: 'nonce-one',
      sessionToken: 'session-one',
      generation: 1,
    }));
    render(
      <PluginInputRequestSurfaces
        bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
        catalog={catalog}
      >
        <RequestFixture />
      </PluginInputRequestSurfaces>,
    );

    expect(await screen.findByTitle('请求配置器')).not.toBeNull();
    expect(call).toHaveBeenCalledWith('plugin.surface.open', {
      pluginId: '@fixture/configurator',
      surfaceId: 'request-editor',
    });
  });
});
