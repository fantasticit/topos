import { expect, it, vi } from 'vitest';
import { ownRoutesOf } from '@/app/composition/PluginPanelLayer.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';

it('会话导航打开自己声明的设置，拒绝其他 owner 的句柄', () => {
  const catalog = pluginCatalogRowsOf(
    ['@fixture/one', '@fixture/two'].map((id) => ({
      id,
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '测试能力', description: '测试配置' },
      surfaces: [
        {
          id: `${id}-options`,
          title: '测试配置',
          icon: 'sliders',
          slot: 'settings',
          settingsPlacement: 'plugin',
          layout: 'page',
          lifecycle: 'runtime',
        },
      ],
    })),
  );
  const route = vi.fn();
  const config = vi.fn();
  const own = ownRoutesOf(catalog, '@fixture/one', route, config);
  expect(own.targets['@fixture/one-options']).toBeTypeOf('string');
  own.open(own.targets['@fixture/one-options']!);
  expect(config).toHaveBeenCalledWith('@fixture/one');
  own.open('platform-route:plugin-config:@fixture/two');
  expect(config).toHaveBeenCalledTimes(1);
  expect(route).not.toHaveBeenCalled();
  expect(own.targets.configureModel).toBeUndefined();
});

it('会话页插件界面拿得到「设置 → 模型」句柄，打开即交给组合根', () => {
  const models = vi.fn();
  const own = ownRoutesOf([], '@fixture/one', vi.fn(), vi.fn(), models);
  expect(own.targets.configureModel).toBeTypeOf('string');
  own.open(own.targets.configureModel!);
  expect(models).toHaveBeenCalledTimes(1);
});
