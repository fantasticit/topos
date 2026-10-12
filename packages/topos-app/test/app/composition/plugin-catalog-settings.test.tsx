import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginCatalogPane } from '@/app/composition/PluginCatalogPane.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import {
  connectSurface,
  requestDismiss,
  restoreMessageChannel,
  useTestMessageChannel,
} from '@/../test/fixtures/surface-port';

afterEach(() => {
  cleanup();
  restoreMessageChannel();
});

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
  it('设置入口按列表与列表项暴露给辅助技术', () => {
    const view = render(
      <PluginCatalogPane catalog={[PLUGIN]} knownPackageNames={['fixture.known']} />,
    );

    expect(view.container.querySelector('[data-plugin-catalog-list]')?.getAttribute('role')).toBe(
      'list',
    );
    expect(
      view.container.querySelector('[data-catalog-plugin="fixture.known"]')?.getAttribute('role'),
    ).toBe('listitem');
  });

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

  it('焦点在设置界面里按 Esc（界面未认领）：设置弹窗收起，焦点回到「打开设置」', async () => {
    useTestMessageChannel();
    render(
      <PluginCatalogPane
        bridge={{
          previewOrigin: 'http://127.0.0.1:43110',
          call: vi.fn(async (method: string) =>
            method === 'plugin.surface.open'
              ? {
                  path: '/plugin-surface/opaque/dist/settings.html',
                  nonce: 'catalog-nonce',
                  sessionToken: 'catalog-session',
                  generation: 1,
                }
              : {},
          ),
        }}
        catalog={[PLUGIN]}
        knownPackageNames={['fixture.known']}
      />,
    );
    const opener = document.querySelector<HTMLElement>(
      '[data-plugin-settings-open="fixture.known"]',
    ) as HTMLElement;
    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole('dialog', { name: '夹具插件设置' })).not.toBeNull();
    const port = await connectSurface('fixture-settings', {
      nonce: 'catalog-nonce',
      generation: 1,
    });
    await requestDismiss(port, 'r1');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '夹具插件设置' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});
