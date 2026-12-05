/**
 * 插件界面打开自己设置界面的句柄：声明了 `settingsPlacement: 'pane'` 的落到设置壳的那一格
 * （模型组的格以带返回的单页形态出现），其余仍进插件配置页。
 */
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useSurfaceNavigation } from '@/app/composition/use-surface-navigation.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import { pluginConfigEntries } from '@/features/capabilities/model/plugin-config.js';

function catalogWith(placement: Record<string, unknown>) {
  return pluginCatalogRowsOf([
    {
      id: '@fixture/source',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '来源', description: '提供模型来源' },
      surfaces: [
        {
          id: 'source-settings',
          title: '来源设置',
          icon: 'sliders',
          slot: 'settings',
          layout: 'page',
          lifecycle: 'runtime',
          ...placement,
        },
      ],
    },
  ]);
}

function openOwnSettings(placement: Record<string, unknown>) {
  const dispatch = vi.fn();
  const configEntries = pluginConfigEntries(catalogWith(placement), []);
  const { result } = renderHook(() =>
    useSurfaceNavigation({ routes: [], configEntries, dispatch }),
  );
  result.current.open(result.current.targets['source-settings']!);
  return dispatch;
}

it('模型组的设置格：打开设置壳那一格，不进插件配置页', () => {
  const dispatch = openOwnSettings({
    settingsPlacement: 'pane',
    settingsGroup: 'model',
    description: '说明',
  });

  expect(dispatch.mock.calls).toEqual([
    [{ type: 'open-settings', pane: 'plugin:@fixture/source:source-settings' }],
  ]);
});

it('没有声明设置格放置的：仍进插件配置页', () => {
  const dispatch = openOwnSettings({ settingsPlacement: 'plugin' });

  expect(dispatch.mock.calls).toEqual([
    [{ type: 'open-plugin-config', pluginId: '@fixture/source' }],
  ]);
});
