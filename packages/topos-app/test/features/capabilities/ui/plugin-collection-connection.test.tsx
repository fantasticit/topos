import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PLUGIN_CONNECTION_RPC_METHODS } from '@topos/plugin-contract';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import { PluginCollectionPage } from '@/features/capabilities/ui/PluginCollectionPage.js';

afterEach(cleanup);
const provider = {
  id: 'fixture-provider',
  version: '1',
  digest: 'p',
  source: 'bundled',
  state: 'active',
  capability: { title: '连接提供方', description: '连接测试' },
  connection: { kind: 'oauth' },
  dependencies: ['fixture-owner'],
};
const owner = {
  ...provider,
  id: 'fixture-owner',
  connection: undefined,
  dependencies: [],
  capability: { title: '连接管理', description: '管理测试' },
  surfaces: [
    {
      id: 'fixture-settings',
      title: '连接配置',
      icon: 'plug',
      slot: 'settings',
      layout: 'page',
      lifecycle: 'runtime',
    },
  ],
};
it.each(['unavailable', 'needs-config', 'connected'])(
  '集合卡片在 %s 状态直接进入设置的同一配置目标，标题仍进详情',
  async (state) => {
    const open = vi.fn();
    const rows = [provider, owner];
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.list') {
        return rows;
      }
      if (method === PLUGIN_CONNECTION_RPC_METHODS.status) {
        return { state };
      }
      if (method === 'plugin.details') {
        return {
          ...provider,
          title: provider.capability.title,
          description: provider.capability.description,
          dependencies: [{ id: owner.id, required: true }],
        };
      }
      return [];
    });
    const view = render(
      <PluginCollectionPage
        bridge={{ call }}
        catalog={pluginCatalogRowsOf(rows)}
        capabilities={[]}
        onConfigure={open}
        onSetEnabled={undefined}
        read={undefined}
        onRetryCommands={undefined}
        rejections={new Map()}
        orphans={[]}
      />,
    );
    await waitFor(() =>
      expect(call.mock.calls.some(([m]) => m === PLUGIN_CONNECTION_RPC_METHODS.status)).toBe(true),
    );
    const card = view.container.querySelector('[data-catalog-plugin="fixture-provider"]')!;
    const buttons = within(card as HTMLElement).getAllByRole('button');
    fireEvent.click(buttons[1]!);
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(owner.id);
    expect(call.mock.calls.some(([m]) => m === 'plugin.details')).toBe(false);
    fireEvent.click(buttons[0]!);
    const detail = await waitFor(() => {
      const node = view.container.querySelector('[data-plugin-detail="fixture-provider"]');
      expect(node).not.toBeNull();
      return node!;
    });
    const primary = detail.querySelector<HTMLButtonElement>('[data-connection-primary]')!;
    await waitFor(() => expect(primary.disabled).toBe(false));
    fireEvent.click(primary);
    expect(open).toHaveBeenNthCalledWith(2, owner.id);
    expect(
      call.mock.calls.some(
        ([m]) =>
          m === PLUGIN_CONNECTION_RPC_METHODS.connect ||
          m === PLUGIN_CONNECTION_RPC_METHODS.disconnect,
      ),
    ).toBe(false);
  },
);
