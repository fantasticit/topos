/**
 * 同一插件至多一个「从插件页进入」的 settings 界面（topos-plugin-config-subpage 裁决 1）：
 * 平台把它投影成卡片上唯一的「配置」入口，第二个会被静默忽略，所以在契约层整份拒收。
 */
import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@/index.js';

function surface(id: string, extra: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id,
    title: id,
    icon: 'gear',
    slot: 'settings',
    layout: 'page',
    entry: 'dist/surface/index.html',
    lifecycle: 'runtime',
    ...extra,
  };
}

function parse(surfaces: readonly Record<string, unknown>[]) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: '@fixture/config-owner',
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'config-owner',
          title: '夹具',
          description: '配置页夹具。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces,
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

const PANE = { settingsPlacement: 'pane', settingsGroup: 'model', description: '一行说明' };

describe('同一插件的插件页配置界面至多一个', () => {
  it('两个显式 plugin 放置整份拒收', () => {
    expect(() =>
      parse([
        surface('a', { settingsPlacement: 'plugin' }),
        surface('b', { settingsPlacement: 'plugin' }),
      ]),
    ).toThrow(/settingsPlacement/);
  });

  it('缺省放置等同 plugin：缺省与显式 plugin 并存同样拒收', () => {
    expect(() => parse([surface('a', {}), surface('b', { settingsPlacement: 'plugin' })])).toThrow(
      /settingsPlacement/,
    );
    expect(() => parse([surface('a', {}), surface('b', {})])).toThrow(/settingsPlacement/);
  });

  it('一个 plugin 放置可与 pane、diagnostics 放置共存', () => {
    const parsed = parse([
      surface('a', { settingsPlacement: 'plugin' }),
      surface('b', { ...PANE, layout: 'panel' }),
      surface('c', { settingsPlacement: 'diagnostics' }),
    ]);
    expect(parsed.declares.surfaces).toHaveLength(3);
  });

  it('两个不同插件各有一个互不影响；route 槽不计入', () => {
    expect(() =>
      parse([
        surface('a', { settingsPlacement: 'plugin' }),
        surface('r', { slot: 'route', layout: 'page' }),
        surface('r2', { slot: 'route', layout: 'page' }),
      ]),
    ).not.toThrow();
  });
});
