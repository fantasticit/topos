import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { PluginConfigPage } from '@/app/composition/PluginConfigPage.js';
import { pluginSettingsPanesOf } from '@/features/capabilities/data/index.js';
import { settingsNavOf } from '@/app/composition/settings-nav.js';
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
  const indexed = settingsNavOf([], pluginSettingsPanesOf(catalog)).flatMap((group) => group.items);
  expect(indexed.map((item) => [item.surface?.id, item.parent])).toEqual([['options', 'plugins']]);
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

it('普通贡献的全部设置从同一插件配置入口到达，不丢弃第二个设置界面', async () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: '@fixture/multi-options',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '配置能力', description: '提供配置' },
      surfaces: ['primary', 'secondary'].map((id) => ({
        id,
        title: id,
        description: '配置选项',
        icon: 'sliders',
        slot: 'settings',
        layout: 'page',
        lifecycle: 'runtime',
        settingsPlacement: 'pane',
        settingsGroup: 'extensions',
      })),
    },
  ]);
  const entry = pluginConfigEntries(catalog, [])[0]!;
  expect(entry).toBeDefined();
  const view = render(<PluginConfigPage entry={entry} models={[]} host={{}} />);
  await waitFor(() =>
    expect(mount.mock.calls.map(([props]) => props.surface.id)).toEqual(
      expect.arrayContaining(['primary', 'secondary']),
    ),
  );
  expect(pluginConfigIdOf(pluginConfigTargets([entry]).secondary!)).toBe(entry.pluginId);
  view.unmount();
  mount.mockClear();
  const settings = render(<AppSettings dispatch={vi.fn()} pluginCatalog={catalog} />);
  const nav = settings.getByRole('navigation');
  expect(nav.querySelector('[data-settings-pane^="plugin:"]')).toBeNull();
  fireEvent.change(settings.getByRole('searchbox'), { target: { value: 'secondary' } });
  const result = nav.querySelector('[data-settings-pane^="plugin:"]');
  expect(result).not.toBeNull();
  fireEvent.click(result!);
  await waitFor(() =>
    expect(mount).toHaveBeenCalledWith(
      expect.objectContaining({ surface: expect.objectContaining({ id: 'secondary' }) }),
    ),
  );
  settings.unmount();
});
