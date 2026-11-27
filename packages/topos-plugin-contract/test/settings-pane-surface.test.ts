/**
 * 设置弹窗一格放置（U16，design §23.13 方案 A）：`settingsPlacement: 'pane'` 把插件的设置界面放进设置弹窗
 * 左栏的一个平台分组。分组是平台闭集、不含任何能力名；说明一行由 surface 自带。
 */
import { describe, expect, it } from 'vitest';

import { PLUGIN_SETTINGS_GROUPS, parseToposPluginManifest } from '@/index.js';

function manifestWith(surface: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    name: '@fixture/settings-pane-owner',
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'settings-pane-owner',
        title: '夹具',
        description: '设置一格夹具。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [surface],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  });
}

const PANE = {
  id: 'fixture-settings',
  title: '夹具设置',
  icon: 'gear',
  slot: 'settings',
  layout: 'panel',
  entry: 'dist/surface/index.html',
  lifecycle: 'runtime',
  settingsPlacement: 'pane',
  settingsGroup: 'model',
  description: '夹具的一行说明',
} as const;

function without(key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...PANE };
  delete copy[key];
  return copy;
}

const parse = (surface: Readonly<Record<string, unknown>>) =>
  parseToposPluginManifest(manifestWith(surface)).declares.surfaces[0];

describe('设置弹窗一格放置', () => {
  it('解析分组与说明，并原样冻结', () => {
    expect(parse(PANE)).toEqual(PANE);
    expect(Object.isFrozen(parse(PANE))).toBe(true);
  });

  it('分组是平台闭集，且不含任何能力名', () => {
    expect([...PLUGIN_SETTINGS_GROUPS]).toEqual([
      'work-mode',
      'preferences',
      'model',
      'data-security',
      'extensions',
    ]);
    for (const group of PLUGIN_SETTINGS_GROUPS) {
      expect(parse({ ...PANE, settingsGroup: group })).toMatchObject({ settingsGroup: group });
    }
    for (const bad of ['archived', 'model-memory', '', 'Model', 1]) {
      expect(() => parse({ ...PANE, settingsGroup: bad })).toThrow(/settingsGroup/);
    }
  });

  it('pane 缺省分组进入扩展，仍须提供非空说明', () => {
    expect(parse(without('settingsGroup'))?.settingsGroup).toBe('extensions');
    expect(() => parse(without('description'))).toThrow(/description/);
    expect(() => parse({ ...PANE, description: '' })).toThrow(/description/);
  });

  it('分组与说明只属于 pane 放置；其它放置与其它槽一律拒绝', () => {
    expect(() => parse({ ...PANE, settingsPlacement: 'plugin' })).toThrow(/settingsGroup/);
    expect(() => parse({ ...without('settingsGroup'), settingsPlacement: 'plugin' })).toThrow(
      /description/,
    );
    expect(() =>
      parse({ ...PANE, slot: 'route', layout: 'page', settingsPlacement: undefined }),
    ).toThrow(/settingsGroup/);
  });

  it('pane 放置只允许 runtime 生命周期：停用后整格撤下，不留管理态入口', () => {
    expect(() => parse({ ...PANE, lifecycle: 'management' })).toThrow(/pane/);
  });
});

describe('设置贡献排序', () => {
  it('声明顺序随设置面原样保留', () => {
    expect(parse({ ...PANE, settingsOrder: 20 })).toMatchObject({ settingsOrder: 20 });
  });
  it.each([-1, 0.5, '20'])('拒绝无效排序 %j', (settingsOrder) => {
    expect(() => parse({ ...PANE, settingsOrder })).toThrow(/settingsOrder/);
  });
  it('非 pane 设置不允许排序', () => {
    expect(() =>
      parse({
        ...without('settingsGroup'),
        description: undefined,
        settingsPlacement: 'plugin',
        settingsOrder: 20,
      }),
    ).toThrow(/settingsOrder/);
  });
});
