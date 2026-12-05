/**
 * 引导「配置模型」一步的中性提及：只有已启用插件在「模型」组提供设置格时出现；点它退出引导，
 * 打开「模型供应商」并定位到第一个这样的插件格。平台不认识任何插件。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import { createFakeHost } from '@/../test/fake-host.js';

afterEach(cleanup);

function pluginWith(group: string) {
  return {
    id: `@fixture/${group}-source`,
    version: '1',
    digest: 'd',
    source: 'bundled',
    state: 'active',
    capability: { title: '来源', description: '说明' },
    surfaces: [
      {
        id: 'settings',
        title: '来源设置',
        icon: 'sliders',
        slot: 'settings',
        layout: 'page',
        lifecycle: 'runtime',
        settingsPlacement: 'pane',
        settingsGroup: group,
        description: '说明',
      },
    ],
  };
}

function renderModelStep(groups: readonly string[], onOpenModelSettings = vi.fn()) {
  const view = render(
    <AppOnboarding
      bridge={createFakeHost()}
      connected
      bootstrapped
      userName="核对用户"
      nameSkipped={false}
      workspaces={[{ id: 'main', name: '工作区' }]}
      models={[]}
      currentModelId={null}
      modelChannels={[]}
      modelPurposeOptions={[]}
      lastError=""
      dispatchLive={vi.fn()}
      pluginCatalog={pluginCatalogRowsOf(groups.map(pluginWith))}
      onOpenModelSettings={onOpenModelSettings}
    />,
  );
  return { view, onOpenModelSettings };
}

it('有模型组插件格：出现提及；点出口即退出引导并定位到那一格', () => {
  const { view, onOpenModelSettings } = renderModelStep(['data-security', 'model']);
  expect(view.container.querySelector('[data-onboarding="model"]')).not.toBeNull();

  fireEvent.click(view.container.querySelector('[data-onboarding-plugin-sources-open]')!);

  expect(onOpenModelSettings).toHaveBeenCalledWith('plugin:@fixture/model-source:settings');
  expect(view.container.querySelector('[data-onboarding]')).toBeNull();
});

it('没有模型组插件格：不提及', () => {
  const { view } = renderModelStep(['data-security']);

  expect(view.container.querySelector('[data-onboarding="model"]')).not.toBeNull();
  expect(view.container.querySelector('[data-onboarding-plugin-sources]')).toBeNull();
});
