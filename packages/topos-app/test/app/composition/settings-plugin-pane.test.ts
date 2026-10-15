/**
 * 插件进设置弹窗一格（U16，design §23.13 方案 A）的平台规则：哪些界面进来、进哪一组、
 * 那一格消失时落到哪儿。全部用合成插件，平台一个能力名都不认。
 */
import { describe, expect, it } from 'vitest';

import { PLUGIN_SETTINGS_GROUPS } from '@topos/plugin-contract';

import { settingsSurfaceOf } from '@/app/composition/plugin-command-placement.js';
import {
  SETTINGS_NAV,
  pluginSettingsPanesOf,
  settingsNavOf,
  settledSettingsPane,
} from '@/app/composition/settings-nav.js';
import {
  PLUGIN_CATALOG_SETTINGS_GROUPS,
  pluginCatalogRowsOf,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

function rowOf(
  id: string,
  state: string,
  surface: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    id,
    version: '0.0.1',
    digest: `fixture:${id}`,
    source: 'bundled',
    state,
    capability: { title: id, description: '夹具', icon: null },
    surfaces: [
      {
        id: `${id}-settings`,
        title: `${id} 设置`,
        icon: 'gear',
        slot: 'settings',
        layout: 'panel',
        lifecycle: 'runtime',
        ...surface,
      },
    ],
  };
}

const PANE = { settingsPlacement: 'pane', settingsGroup: 'model', description: '夹具说明' };

function catalogOf(...rows: Record<string, unknown>[]): readonly PluginCatalogRow[] {
  return pluginCatalogRowsOf(rows);
}

describe('平台分组闭集', () => {
  it('App 的闭集与契约逐项一致，且每一组都是导航里真实存在的组；「已归档」不对插件开放', () => {
    expect([...PLUGIN_CATALOG_SETTINGS_GROUPS]).toEqual([...PLUGIN_SETTINGS_GROUPS]);
    const navGroups = SETTINGS_NAV.map((group) => group.id);
    for (const group of PLUGIN_CATALOG_SETTINGS_GROUPS) {
      expect(navGroups).toContain(group);
    }
    expect(PLUGIN_CATALOG_SETTINGS_GROUPS).not.toContain('archived');
  });
});

describe('哪些插件界面进设置弹窗', () => {
  it('只收活动插件的 pane 放置；缺分组或说明的整条不认，不降成插件页的卡', () => {
    const catalog = catalogOf(
      rowOf('fixture.alpha', 'active', PANE),
      rowOf('fixture.stopped', 'disabled', PANE),
      rowOf('fixture.card', 'active', {}),
      rowOf('fixture.bad', 'active', {
        settingsPlacement: 'pane',
        settingsGroup: 'archived',
        description: 'x',
      }),
      rowOf('fixture.mute', 'active', { settingsPlacement: 'pane', settingsGroup: 'model' }),
    );

    expect(pluginSettingsPanesOf(catalog).map((entry) => [entry.key, entry.group])).toEqual([
      ['plugin:fixture.alpha:fixture.alpha-settings', 'model'],
    ]);
    expect(catalog.map((row) => [row.id, row.surfaces.length])).toEqual([
      ['fixture.alpha', 1],
      ['fixture.stopped', 1],
      ['fixture.card', 1],
      ['fixture.bad', 0],
      ['fixture.mute', 0],
    ]);
  });

  it('进了设置弹窗的界面不在插件页再出一张「打开设置」', () => {
    const [pane, card] = catalogOf(
      rowOf('fixture.alpha', 'active', PANE),
      rowOf('fixture.card', 'active', {}),
    );

    expect(pane === undefined ? 'missing' : settingsSurfaceOf(pane)).toBeNull();
    expect(card === undefined ? null : settingsSurfaceOf(card)?.id).toBe('fixture.card-settings');
  });
});

describe('插件那一格在导航里的位置', () => {
  it('排在本组平台格之后；本组没有平台格时组标题照样出来', () => {
    const plugins = pluginSettingsPanesOf(
      catalogOf(
        rowOf('fixture.alpha', 'active', PANE),
        rowOf('fixture.beta', 'active', { ...PANE, settingsGroup: 'work-mode' }),
      ),
    );
    const nav = settingsNavOf(['model', 'user'], plugins);

    expect(nav.map((group) => [group.id, group.items.map((item) => item.key)])).toEqual([
      ['work-mode', ['plugin:fixture.beta:fixture.beta-settings']],
      ['preferences', ['user']],
      ['model', ['model', 'plugin:fixture.alpha:fixture.alpha-settings']],
    ]);
  });
});

describe('那一格消失时落到哪儿', () => {
  const alpha = pluginSettingsPanesOf(catalogOf(rowOf('fixture.alpha', 'active', PANE)));
  const key = 'plugin:fixture.alpha:fixture.alpha-settings' as const;
  const before = settingsNavOf(['model', 'user', 'security'], alpha);

  it('仍在就原地不动，不给提示', () => {
    expect(settledSettingsPane(key, before, before)).toEqual({ pane: key });
  });

  it('插件格撤下：落到它原来那一组此刻的第一格，并交出被撤的那一格供提示', () => {
    const after = settingsNavOf(['model', 'user', 'security']);
    const settled = settledSettingsPane(key, before, after);

    expect(settled.pane).toBe('model');
    expect(settled.removed?.key).toBe(key);
  });

  it('原来那一组整组没了：落到整张导航的第一格', () => {
    const after = settingsNavOf(['user', 'security']);

    expect(settledSettingsPane(key, before, after).pane).toBe('user');
  });

  it('平台格消失（端口断开）不是插件停用：照样回落，但不给停用提示', () => {
    const settled = settledSettingsPane(
      'security',
      before,
      settingsNavOf(['model', 'user'], alpha),
    );

    expect(settled.pane).toBe('user');
    expect(settled.removed).toBeUndefined();
  });
});
