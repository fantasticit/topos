import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginConfigPage } from '@/app/composition/PluginConfigPage.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import {
  pluginConfigEntries,
  pluginConfigTargets,
  pluginConfigIdOf,
} from '@/features/capabilities/model/plugin-config.js';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@/app/routing/PluginSurfaceHost.js', () => ({
  PluginSurfaceHost: (props: unknown) => {
    mount(props);
    return null;
  },
}));
afterEach(() => {
  cleanup();
  mount.mockClear();
});

it('插件设置贡献生成配置目标，在设置导航中可选择并保留返回路径', async () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: '@fixture/options',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '配置能力', description: '提供独立配置' },
      surfaces: [
        {
          id: 'options',
          title: '选项管理',
          icon: 'sliders',
          slot: 'settings',
          settingsPlacement: 'plugin',
          layout: 'page',
          lifecycle: 'runtime',
        },
      ],
    },
  ]);
  const entry = pluginConfigEntries(catalog, [])[0]!;
  const target = pluginConfigTargets([entry])[entry.settings!.id]!;
  expect(pluginConfigIdOf(target)).toBe(entry.pluginId);
  const back = vi.fn();
  const view = render(<PluginConfigPage entry={entry} models={[]} host={{}} onBack={back} />);
  const navigation = view.getByRole('navigation');
  const choice = within(navigation).getByRole('button', { name: entry.settings!.title });
  fireEvent.click(choice);
  expect(choice.getAttribute('aria-current')).toBe('page');
  await waitFor(() =>
    expect(mount).toHaveBeenCalledWith(
      expect.objectContaining({ surface: entry.settings, active: true, visible: true }),
    ),
  );
  const shell = navigation.closest('[data-settings-shell]')!;
  const backButton = shell.querySelector('header button')!;
  fireEvent.click(backButton);
  expect(back).toHaveBeenCalledOnce();
  view.rerender(
    <PluginConfigPage entry={entry} models={[]} host={{}} visible={false} onBack={back} />,
  );
  expect(shell.hasAttribute('hidden')).toBe(true);
});
