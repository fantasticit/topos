import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginCatalogPane } from '@/app/composition/PluginCatalogPane.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

const PLUGIN: PluginCatalogRow = {
  id: 'fixture.known',
  version: '1.0.0',
  digest: 'fixture-digest',
  source: 'bundled',
  state: 'active',
  capability: { title: '夹具插件', description: '用于验证通用设置入口。', icon: null },
  controls: [],
  surfaces: [
    {
      pluginId: 'fixture.known',
      pluginState: 'active',
      id: 'fixture-settings',
      title: '夹具设置',
      icon: 'sliders',
      slot: 'settings',
      layout: 'panel',
      lifecycle: 'runtime',
    },
  ],
};

describe('目录驱动的插件设置入口', () => {
  it('已有旧能力卡的插件仍由 manifest surface 提供设置，不被静态去重吞掉', () => {
    const view = render(
      <PluginCatalogPane
        bridge={{ call: vi.fn(async () => ({})) }}
        catalog={[PLUGIN]}
        knownPackageNames={['fixture.known']}
      />,
    );

    expect(view.container.querySelector('[data-catalog-plugin="fixture.known"]')).not.toBeNull();
    expect(
      view.container.querySelector('[data-plugin-settings-open="fixture.known"]'),
    ).not.toBeNull();
  });
});
