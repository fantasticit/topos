import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PluginCatalogPane } from '@/app/composition/PluginCatalogPane.js';
import { configurableCatalogPlugins } from '@/app/composition/plugin-command-placement.js';
import type { PluginCatalogRow, PluginConfigEntry } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

function pluginOf(id: string): PluginCatalogRow {
  return {
    id,
    version: '1.0.0',
    digest: 'fixture-digest',
    source: 'bundled',
    state: 'active',
    capability: { title: `夹具 ${id}`, description: '用于验证通用配置入口。', icon: null },
    controls: [],
    surfaces: [],
  };
}

function entryOf(pluginId: string, extra: Partial<PluginConfigEntry> = {}): PluginConfigEntry {
  return {
    pluginId,
    title: pluginId,
    settings: null,
    models: [],
    capability: null,
    active: true,
    ...extra,
  };
}

describe('「可配置的插件」一组', () => {
  it('只收能力表不认识的插件：认识的在「内置插件」有卡，不在两组各出一张', () => {
    const catalog = [pluginOf('fixture.known'), pluginOf('fixture.unknown')];

    expect(configurableCatalogPlugins(catalog, ['fixture.known']).map((one) => one.id)).toEqual([
      'fixture.unknown',
    ]);
    const view = render(
      <PluginCatalogPane catalog={catalog} knownPackageNames={['fixture.known']} />,
    );
    expect(view.container.querySelector('[data-catalog-plugin="fixture.known"]')).toBeNull();
    expect(view.container.querySelector('[data-catalog-plugin="fixture.unknown"]')).not.toBeNull();
  });

  it('列表与列表项暴露给辅助技术', () => {
    const view = render(
      <PluginCatalogPane catalog={[pluginOf('fixture.unknown')]} knownPackageNames={[]} />,
    );

    expect(view.container.querySelector('[data-plugin-catalog-list]')?.getAttribute('role')).toBe(
      'list',
    );
    expect(
      view.container.querySelector('[data-catalog-plugin="fixture.unknown"]')?.getAttribute('role'),
    ).toBe('listitem');
  });

  it('有配置入口的卡摆唯一的「配置」，点击报出插件 id；没有入口的照常占一行、不摆按钮', () => {
    const onOpenConfig = vi.fn();
    const view = render(
      <PluginCatalogPane
        catalog={[pluginOf('fixture.with'), pluginOf('fixture.plain')]}
        knownPackageNames={[]}
        configEntries={new Map([['fixture.with', entryOf('fixture.with')]])}
        onOpenConfig={onOpenConfig}
      />,
    );

    expect(view.container.querySelectorAll('[data-plugin-config-open]')).toHaveLength(1);
    expect(view.container.querySelector('[data-catalog-plugin="fixture.plain"]')).not.toBeNull();
    expect(
      view.container.querySelector(
        '[data-catalog-plugin="fixture.plain"] [data-plugin-config-open]',
      ),
    ).toBeNull();
    fireEvent.click(
      view.container.querySelector('[data-plugin-config-open="fixture.with"]') as Element,
    );
    expect(onOpenConfig).toHaveBeenCalledTimes(1);
    expect(onOpenConfig).toHaveBeenCalledWith('fixture.with');
  });

  it('插件未启用：按钮禁用，原因对辅助技术可读，点击不进入', () => {
    const onOpenConfig = vi.fn();
    const view = render(
      <PluginCatalogPane
        catalog={[pluginOf('fixture.off')]}
        knownPackageNames={[]}
        configEntries={new Map([['fixture.off', entryOf('fixture.off', { active: false })]])}
        onOpenConfig={onOpenConfig}
      />,
    );
    const button = view.container.querySelector(
      '[data-plugin-config-open="fixture.off"]',
    ) as HTMLButtonElement;

    expect(button.disabled).toBe(true);
    const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect((reason?.textContent ?? '').length).toBeGreaterThan(0);
    fireEvent.click(button);
    expect(onOpenConfig).not.toHaveBeenCalled();
  });
});
