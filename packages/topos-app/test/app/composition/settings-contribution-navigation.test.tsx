import { fireEvent, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';

it('设置入口从活动贡献取得目标，缺席的声明不会生成导航', async () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: '@fixture/options',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '规则', description: '提供规则管理' },
      surfaces: [
        {
          id: 'rules',
          title: '规则管理',
          icon: 'calendar',
          slot: 'route',
          layout: 'page',
          lifecycle: 'runtime',
          settingsEntry: 'auto-actions',
        },
      ],
    },
  ]);
  expect(catalog).toHaveLength(1);
  expect(catalog[0]?.surfaces[0]?.settingsEntry).toBe('auto-actions');
  const dispatch = vi.fn();
  const view = render(
    <AppSettings initialPane="auto-actions" dispatch={dispatch} pluginCatalog={catalog} />,
  );
  await waitFor(() => expect(view.getByRole('button', { name: /^管\s*理$/ })).toBeDefined());
  fireEvent.click(view.getByRole('button', { name: /^管\s*理$/ }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'close-settings' });
  expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'rules' });
  view.rerender(<AppSettings initialPane="auto-actions" dispatch={dispatch} pluginCatalog={[]} />);
  expect(view.queryByRole('button', { name: /^管\s*理$/ })).toBeNull();
});
