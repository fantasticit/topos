import { fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  pluginCatalogRowsOf,
  activeCatalogSurfaces,
  pluginSettingsPanesOf,
} from '@/features/capabilities/data/index.js';
import { declaresConnection } from '@/features/capabilities/model/index.js';
import { resourceCollectionModesOf } from '@/app/composition/resource-collection-navigation.js';
import { useSurfaceNavigation } from '@/app/composition/use-surface-navigation.js';
import {
  flatSettingsItems,
  settingsNavOf,
  settledSettingsPane,
} from '@/app/composition/settings-nav.js';

function catalogRowBase() {
  return {
    version: '1',
    digest: 'd',
    source: 'bundled',
    state: 'active',
    capability: { title: '示例贡献', description: '' },
    surfaces: [],
  };
}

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
    expect(dispatch).toHaveBeenCalledWith({ type: 'route', route: 'other-entry', root: true });
    await waitFor(() => expect(view.queryByRole('menu')).toBeNull());
  });

  it('宿主给无连接插件补的 kind:none 不算外部连接，页面仍进「更多」；声明了连接的才算扩展', () => {
    const [plain, linked] = pluginCatalogRowsOf(
      [
        { id: '@fixture/plain', connection: { kind: 'none' } },
        { id: '@fixture/linked', connection: { kind: 'endpoint' } },
      ].map((row) => ({ ...catalogRowBase(), ...row })),
    );
    expect(declaresConnection(plain)).toBe(false);
    expect(declaresConnection(linked)).toBe(true);
    expect(declaresConnection(undefined)).toBe(false);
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

  it('贡献按声明归组，平台项始终在同组插件项之前', () => {
    const panes = pluginSettingsPanesOf(catalog());
    expect(panes[0]?.surface.settingsOrder).toBe(20);
    const page = { description: '', group: 'preferences' as const, component: () => null };
    const nav = settingsNavOf(['user'], panes, [
      { ...page, id: 'last-options', title: '后置设置', order: 30 },
      { ...page, id: 'first-options', title: '前置设置', order: 10 },
    ]);
    expect(nav.map((group) => group.id)).toEqual(['preferences']);
    expect(nav[0]?.items.map((item) => item.key)).toEqual([
      'first-options',
      'user',
      'last-options',
      panes[0]!.key,
    ]);
    expect(flatSettingsItems(nav).map((item) => item.key)).toEqual([
      'first-options',
      'user',
      panes[0]!.key,
      'last-options',
    ]);
  });
});

it('各组贡献按声明顺序与稳定键排列，停用后优先回退原组平台项', () => {
  const entry = pluginSettingsPanesOf(catalog())[0]!;
  const plugins = [
    {
      ...entry,
      key: 'plugin:z' as typeof entry.key,
      surface: { ...entry.surface, settingsOrder: 30 },
    },
    { ...entry, key: 'plugin:b' as typeof entry.key, title: '甲' },
    { ...entry, key: 'plugin:a' as typeof entry.key, title: '乙' },
    {
      ...entry,
      key: 'plugin:unset' as typeof entry.key,
      surface: { ...entry.surface, settingsOrder: undefined },
    },
    {
      ...entry,
      key: 'plugin:late' as typeof entry.key,
      surface: { ...entry.surface, settingsOrder: 1001 },
    },
  ];
  const pages = [
    { id: 'about', title: '应用', description: '', group: 'about' as const, component: () => null },
  ];
  const before = settingsNavOf(['user'], plugins, pages);
  expect(before.map((group) => group.id)).toEqual(['preferences', 'about']);
  expect(before[0]?.items.map((item) => item.key)).toEqual([
    'user',
    'plugin:a',
    'plugin:b',
    'plugin:z',
    'plugin:late',
    'plugin:unset',
  ]);
  const after = settingsNavOf(['user'], plugins.slice(0, 2), pages);
  expect(settledSettingsPane('plugin:a', before, after).pane).toBe('user');
});

it('目录接收缺省分组，拒绝非法分组，并保留每个闭集声明', () => {
  const row = catalog()[0]!;
  const base = row.surfaces.find((surface) => surface.settingsPlacement === 'pane')!;
  const groups = ['preferences', 'model', 'data-security', 'work-mode', 'extensions'] as const;
  const surfaces = [
    ...groups.map((settingsGroup) => ({ ...base, id: settingsGroup, settingsGroup })),
    { ...base, id: 'default', settingsGroup: undefined },
    { ...base, id: 'invalid', settingsGroup: 'unknown' },
  ];
  const rows = pluginCatalogRowsOf([{ ...row, surfaces }]);
  const panes = pluginSettingsPanesOf(rows);
  expect(panes.map((entry) => entry.surface.id)).not.toContain('invalid');
  expect(panes.find((entry) => entry.surface.id === 'default')?.group).toBe('extensions');
  const nav = settingsNavOf([], panes);
  for (const group of groups) {
    expect(
      nav.find((section) => section.id === group)?.items.map((item) => item.surface?.id),
    ).toEqual(group === 'extensions' ? ['default', group] : [group]);
  }
  expect(pluginSettingsPanesOf([{ ...rows[0]!, state: 'disabled' }])).toEqual([]);
  const after = settingsNavOf(['model']);
  expect(settledSettingsPane(panes[0]!.key, nav, after).pane).toBe('model');
});

it('会话应用分组从公开目录保留，停用贡献不产生入口', () => {
  const rows = pluginCatalogRowsOf(
    ['active', 'disabled'].map((state, index) => ({
      id: `@fixture/menu-${index}`,
      version: '1',
      digest: 'd',
      source: 'bundled',
      state,
      capability: { title: '夹具', description: '贡献方提供的用途说明' },
      surfaces: ['related', 'other', 'more'].map((conversationMenu) => ({
        id: conversationMenu,
        title: '夹具',
        icon: 'grid',
        slot: 'conversation-overlay',
        layout: 'panel',
        lifecycle: 'runtime',
        conversationMenu,
      })),
    })),
  );
  const surfaces = activeCatalogSurfaces(rows, 'conversation-overlay');
  expect(surfaces.map((surface) => surface.conversationMenu)).toEqual(['related', 'other', 'more']);
  expect(new Set(surfaces.map((surface) => surface.pluginId))).toEqual(
    new Set(['@fixture/menu-0']),
  );
});

it('资源集合成员保持模块侧栏归属，不再出现在更多菜单', () => {
  const view = render(
    <AppSidebar
      state={{ ...initialState(), route: 'resource-fixture' }}
      dispatch={vi.fn()}
      workspaces={[]}
      additionalNav={[
        { id: 'resource-fixture', title: '资源目录', icon: null, collectionPlacement: 'resources' },
      ]}
    />,
  );
  expect(view.container.querySelector('[data-nav="catalog"]')?.getAttribute('data-active')).toBe(
    'true',
  );
  expect(view.container.querySelector('[data-nav-more]')).toBeNull();
  view.unmount();
});
