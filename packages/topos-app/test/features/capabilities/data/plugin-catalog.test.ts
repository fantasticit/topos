import { describe, expect, it } from 'vitest';

import {
  activeCatalogSurfaces,
  pluginCatalogRowsOf,
} from '@/features/capabilities/data/plugin-catalog.js';

describe('通用插件目录', () => {
  it('一个 App 从未见过的插件只靠目录声明就贡献 route 与 settings', () => {
    const rows = pluginCatalogRowsOf([
      {
        id: '@fixture/unseen-plugin',
        version: '1.0.0',
        digest: 'sha256:fixture',
        source: 'bundled',
        state: 'active',
        capability: {
          title: '未知夹具',
          description: '不修改 App 即可出现。',
          icon: null,
        },
        surfaces: [
          {
            id: 'fixture-route',
            title: '夹具页面',
            icon: 'puzzle',
            slot: 'route',
            layout: 'workspace',
            lifecycle: 'runtime',
          },
          {
            id: 'fixture-settings',
            title: '夹具设置',
            icon: 'settings',
            slot: 'settings',
            layout: 'panel',
            lifecycle: 'management',
            settingsPlacement: 'diagnostics',
          },
          {
            id: 'fixture-observer',
            title: '固定会话观察面',
            icon: 'sliders',
            slot: 'conversation-overlay',
            layout: 'panel',
            lifecycle: 'runtime',
            conversationVisibility: 'pinned',
          },
        ],
      },
    ]);

    expect(activeCatalogSurfaces(rows, 'route')).toEqual([
      expect.objectContaining({
        pluginId: '@fixture/unseen-plugin',
        id: 'fixture-route',
        title: '夹具页面',
      }),
    ]);
    expect(activeCatalogSurfaces(rows, 'settings')).toEqual([
      expect.objectContaining({
        id: 'fixture-settings',
        lifecycle: 'management',
        settingsPlacement: 'diagnostics',
      }),
    ]);
    expect(activeCatalogSurfaces(rows, 'conversation-overlay')).toEqual([
      expect.objectContaining({
        id: 'fixture-observer',
        conversationVisibility: 'pinned',
      }),
    ]);
  });

  it('runtime surface 只在 active/degraded 时出现，management settings 在 disabled 时仍可见', () => {
    const raw = {
      id: '@fixture/disabled-plugin',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state: 'disabled',
      capability: { title: '停用夹具', description: '用于状态验证。', icon: null },
      surfaces: [
        {
          id: 'runtime-route',
          title: '运行页面',
          icon: 'puzzle',
          slot: 'route',
          layout: 'page',
          lifecycle: 'runtime',
        },
        {
          id: 'management-settings',
          title: '修复设置',
          icon: 'settings',
          slot: 'settings',
          layout: 'panel',
          lifecycle: 'management',
        },
      ],
    };
    const rows = pluginCatalogRowsOf([raw]);

    expect(activeCatalogSurfaces(rows, 'route')).toEqual([]);
    expect(activeCatalogSurfaces(rows, 'settings').map((surface) => surface.id)).toEqual([
      'management-settings',
    ]);
  });

  it('逐行丢弃未知状态或残缺 surface，不让坏插件拖垮整张表', () => {
    const rows = pluginCatalogRowsOf([
      { id: '@fixture/broken', state: 'mystery' },
      {
        id: '@fixture/partial',
        version: '1.0.0',
        digest: 'sha256:partial',
        source: 'bundled',
        state: 'active',
        capability: { title: '局部夹具', description: '有一条坏声明。', icon: null },
        surfaces: [{ id: 'missing-fields' }],
      },
    ]);

    expect(rows).toEqual([expect.objectContaining({ id: '@fixture/partial', surfaces: [] })]);
  });

  it('接受本地和发行来源，忽略旧安装来源', () => {
    const row = {
      id: '@fixture/legacy-installed',
      version: '1.0.0',
      digest: 'sha256:fixture',
      state: 'active',
      capability: { title: '旧来源夹具', description: '不应出现。', icon: null },
      surfaces: [],
    };

    expect(pluginCatalogRowsOf([{ ...row, source: 'installed' }])).toEqual([]);
    expect(pluginCatalogRowsOf([{ ...row, source: 'local' }])).toEqual([
      expect.objectContaining({ id: row.id, source: 'local' }),
    ]);
    expect(pluginCatalogRowsOf([{ ...row, source: 'bundled' }]).map((one) => one.id)).toEqual([
      row.id,
    ]);
  });
  it('界面带上所属插件声明的依赖，供新建任务时裁决召唤提供方', () => {
    const row = {
      id: '@fixture/owner',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state: 'active',
      capability: { title: '依赖夹具', description: '带依赖。', icon: null },
      surfaces: [
        {
          id: 'fixture-route',
          title: '夹具页面',
          icon: 'puzzle',
          slot: 'route',
          layout: 'workspace',
          lifecycle: 'runtime',
        },
      ],
    };

    const [withDeps] = pluginCatalogRowsOf([{ ...row, dependencies: ['@fixture/roster'] }]);
    const [withoutDeps] = pluginCatalogRowsOf([row]);

    expect(withDeps?.surfaces[0]?.ownerDependencies).toEqual(['@fixture/roster']);
    expect(withoutDeps?.surfaces[0]?.ownerDependencies).toBeUndefined();
  });
});
