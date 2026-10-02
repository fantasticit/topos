import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginDiagnosticsSurfaces } from '@/app/composition/PluginDiagnosticsSurfaces.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

const PLUGIN: PluginCatalogRow = {
  id: '@fixture/diagnostics',
  version: '1.0.0',
  digest: 'fixture',
  source: 'installed',
  state: 'active',
  capability: { title: '诊断夹具', description: '验证清单放置。', icon: null },
  surfaces: [
    {
      pluginId: '@fixture/diagnostics',
      pluginState: 'active',
      id: 'plugin-settings',
      title: '插件设置',
      icon: 'sliders',
      slot: 'settings',
      layout: 'panel',
      lifecycle: 'runtime',
    },
    {
      pluginId: '@fixture/diagnostics',
      pluginState: 'active',
      id: 'diagnostics-settings',
      title: '诊断工具',
      icon: 'first-aid-kit',
      slot: 'settings',
      layout: 'panel',
      lifecycle: 'runtime',
      settingsPlacement: 'diagnostics',
    },
  ],
};

describe('目录驱动的诊断区插件界面', () => {
  it('只为 diagnostics 放置的 settings surface 签发会话', async () => {
    const call = vi.fn(async () => ({
      path: '/plugin-surface/fixture/diagnostics.html',
      nonce: 'nonce',
      sessionToken: 'session',
      generation: 1,
    }));
    render(
      <PluginDiagnosticsSurfaces
        bridge={{ previewOrigin: 'http://127.0.0.1:43110', call }}
        catalog={[PLUGIN]}
      />,
    );

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('plugin.surface.open', {
        pluginId: '@fixture/diagnostics',
        surfaceId: 'diagnostics-settings',
      }),
    );
    expect(call).toHaveBeenCalledTimes(1);
  });
});
