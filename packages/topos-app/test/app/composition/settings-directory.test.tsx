import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PluginSettingsDirectory } from '@/app/composition/SettingsDirectory.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';

it('插件停用后撤掉设置操作，重新启用后操作指向同一公开贡献', () => {
  const configure = vi.fn();
  const catalog = pluginCatalogRowsOf([
    {
      id: '@fixture/options',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '配置', description: '管理配置' },
      surfaces: [
        {
          id: 'options',
          title: '配置',
          icon: 'settings',
          slot: 'settings',
          layout: 'page',
          lifecycle: 'runtime',
        },
      ],
    },
  ]);
  const view = render(<PluginSettingsDirectory catalog={catalog} configure={configure} />);
  fireEvent.click(view.getByRole('button'));
  expect(configure).toHaveBeenCalledWith('@fixture/options');
  view.rerender(
    <PluginSettingsDirectory
      catalog={catalog.map((row) => ({ ...row, state: 'disabled' }))}
      configure={configure}
    />,
  );
  expect(view.queryAllByRole('button')).toHaveLength(0);
  view.rerender(<PluginSettingsDirectory catalog={catalog} configure={configure} />);
  fireEvent.click(view.getByRole('button'));
  expect(configure).toHaveBeenCalledTimes(2);
});
