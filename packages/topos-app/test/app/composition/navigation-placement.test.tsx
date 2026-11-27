import { fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  pluginCatalogRowsOf,
  activeCatalogSurfaces,
  pluginSettingsPanesOf,
} from '@/features/capabilities/data/index.js';
import { resourceCollectionModesOf } from '@/app/composition/resource-collection-navigation.js';
import { useSurfaceNavigation } from '@/app/composition/use-surface-navigation.js';
import { settingsNavOf, settledSettingsPane } from '@/app/composition/settings-nav.js';

function catalog() {
  const surface = { slot: 'route', layout: 'page', lifecycle: 'runtime', icon: 'folder' };
  return pluginCatalogRowsOf([
    {
      id: '@fixture/navigation',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '示例贡献', description: '' },
      surfaces: [
        { ...surface, id: 'primary-entry', title: '一级入口', navPlacement: 'primary', order: 10 },
        { ...surface, id: 'resource-entry', title: '资源入口', collectionPlacement: 'resources' },
        { ...surface, id: 'other-entry', title: '普通入口' },
        {
          ...surface,
          id: 'options',
          title: '贡献设置',
          slot: 'settings',
          settingsPlacement: 'pane',
          settingsGroup: 'preferences',
          settingsOrder: 20,
          description: '配置',
        },
      ],
    },
  ]);
}

describe('导航声明从目录贯穿到真实入口', () => {
  it('主导航只显示一级贡献，更多菜单选择后触发真实路由', async () => {
    const dispatch = vi.fn();
    const view = render(
      <AppSidebar
        state={initialState()}
        dispatch={dispatch}
        workspaces={[]}
        additionalNav={[
          { id: 'primary-entry', title: '一级入口', icon: null, primary: true, order: 10 },
          { id: 'other-entry', title: '普通入口', icon: null },
        ]}
      />,
    );
    expect(view.container.querySelectorAll('[data-nav-route]')).toHaveLength(1);
    expect(view.container.querySelector('[data-nav-route]')?.getAttribute('data-nav-route')).toBe(
      'primary-entry',
    );
    fireEvent.click(view.container.querySelector('[data-nav-more]')!);
    const item = await view.findByRole('menuitem');
    fireEvent.click(item);
    expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'other-entry' });
    await waitFor(() => expect(view.queryByRole('menu')).toBeNull());
  });

  it('资源分段独立筛选，停用贡献撤下；返回集合使用公开句柄', () => {
    const rows = catalog();
    const routes = activeCatalogSurfaces(rows, 'route');
    expect(resourceCollectionModesOf(routes).map((one) => one.id)).toEqual(['resource-entry']);
    expect(
      resourceCollectionModesOf(
        activeCatalogSurfaces([{ ...rows[0]!, state: 'disabled' }], 'route'),
      ),
    ).toEqual([]);
    const dispatch = vi.fn();
    const { result } = renderHook(() =>
      useSurfaceNavigation({ routes, configEntries: [], dispatch }),
    );
    result.current.open(result.current.targets.resources!);
    expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'plugins' });
    result.current.open(result.current.targets['resource-entry']!);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'route', route: 'resource-entry' });
  });

  it('贡献进入独立组，平台顺序与声明位置保持有效', () => {
    const panes = pluginSettingsPanesOf(catalog());
    expect(panes[0]?.surface.settingsOrder).toBe(20);
    const page = { description: '', group: 'preferences' as const, component: () => null };
    const nav = settingsNavOf([], panes, [
      { ...page, id: 'last-options', title: '后置设置', order: 30 },
      { ...page, id: 'first-options', title: '前置设置', order: 10 },
    ]);
    expect(nav[0]?.items.map((item) => item.key)).toEqual(['first-options', 'last-options']);
    expect(nav[1]?.id).toBe('extensions');
    expect(nav[1]?.items.map((item) => item.key)).toEqual([panes[0]!.key]);
  });
});

it('扩展按声明顺序与名称排序，并在应用信息之前；停用后同组回退', () => {
  const entry = pluginSettingsPanesOf(catalog())[0]!;
  const plugins = [
    {
      ...entry,
      key: 'plugin:z' as typeof entry.key,
      title: '乙',
      surface: { ...entry.surface, settingsOrder: 30 },
    },
    { ...entry, key: 'plugin:b' as typeof entry.key, title: '乙' },
    { ...entry, key: 'plugin:a' as typeof entry.key, title: '甲' },
  ];
  const pages = [
    { id: 'about', title: '应用', description: '', group: 'about' as const, component: () => null },
  ];
  const before = settingsNavOf(['user'], plugins, pages);
  expect(before.map((group) => group.id)).toEqual(['preferences', 'extensions', 'about']);
  expect(before[1]?.items.map((item) => item.key)).toEqual(['plugin:a', 'plugin:b', 'plugin:z']);
  const after = settingsNavOf(['user'], plugins.slice(0, 2), pages);
  expect(settledSettingsPane('plugin:a', before, after).pane).toBe('plugin:b');
});
