/**
 * 输入框扩展的位置与出现时机、会话观察面的打开方式（design §23.15 v2 修订·偏差 2 / 裁决 ⑦）。
 */
import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@/index.js';

function manifestWith(surface: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    name: '@fixture/addon-owner',
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'addon-owner',
        title: '夹具',
        description: '输入框扩展夹具。',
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

const ADDON = {
  id: 'band',
  title: '一行',
  icon: 'folder',
  slot: 'composer-addon',
  layout: 'inline',
  lifecycle: 'runtime',
  entry: 'dist/band.html',
};

describe('输入框扩展的位置与出现时机', () => {
  it('inline 认三处位置，两种出现时机；缺省不写键', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({ ...ADDON, composerPlacement: 'bottom', composerVisibility: 'addressed' }),
    );
    expect(parsed.declares.surfaces[0]).toMatchObject({
      composerPlacement: 'bottom',
      composerVisibility: 'addressed',
    });
    const plain = parseToposPluginManifest(manifestWith(ADDON)).declares.surfaces[0]!;
    expect(Object.hasOwn(plain, 'composerPlacement')).toBe(false);
    expect(Object.hasOwn(plain, 'composerVisibility')).toBe(false);
  });

  it('popover 只认出现时机不认位置；别的槽两格都不认；闭集外的值不认', () => {
    expect(() =>
      parseToposPluginManifest(
        manifestWith({ ...ADDON, layout: 'popover', composerPlacement: 'top' }),
      ),
    ).toThrow(/composerPlacement/u);
    expect(
      parseToposPluginManifest(
        manifestWith({ ...ADDON, layout: 'popover', composerVisibility: 'addressed' }),
      ).declares.surfaces[0]?.composerVisibility,
    ).toBe('addressed');
    expect(
      parseToposPluginManifest(
        manifestWith({ ...ADDON, layout: 'popover', composerVisibility: 'held' }),
      ).declares.surfaces[0]?.composerVisibility,
    ).toBe('held');
    expect(() =>
      parseToposPluginManifest(
        manifestWith({ ...ADDON, slot: 'transcript-card', composerVisibility: 'always' }),
      ),
    ).toThrow(/composerVisibility/u);
    expect(() =>
      parseToposPluginManifest(manifestWith({ ...ADDON, composerPlacement: 'middle' })),
    ).toThrow(/composerPlacement/u);
  });
});

describe('会话观察面的打开方式', () => {
  const PANEL = { ...ADDON, slot: 'conversation-overlay', layout: 'panel' };

  it('只有 conversation-overlay 认 launch: surface', () => {
    expect(
      parseToposPluginManifest(manifestWith({ ...PANEL, launch: 'surface' })).declares.surfaces[0]
        ?.launch,
    ).toBe('surface');
    expect(() => parseToposPluginManifest(manifestWith({ ...ADDON, launch: 'surface' }))).toThrow(
      /launch/u,
    );
    expect(() => parseToposPluginManifest(manifestWith({ ...PANEL, launch: 'toolbar' }))).toThrow(
      /launch/u,
    );
  });
});

it('路由可贡献设置页入口，拒绝其他槽及不安全的目标标识', () => {
  const route = { ...ADDON, slot: 'route', layout: 'page', settingsEntry: 'options' };
  expect(parseToposPluginManifest(manifestWith(route)).declares.surfaces[0]?.settingsEntry).toBe(
    'options',
  );
  expect(() =>
    parseToposPluginManifest(manifestWith({ ...ADDON, settingsEntry: 'options' })),
  ).toThrow();
  expect(() =>
    parseToposPluginManifest(manifestWith({ ...route, settingsEntry: '../options' })),
  ).toThrow();
});

it('会话顶部扩展与独立工具顺序从清单贯穿解析', () => {
  const banner = parseToposPluginManifest(manifestWith({ ...ADDON, composerPlacement: 'header' }));
  expect(banner.declares.surfaces[0]?.composerPlacement).toBe('header');
  const tool = parseToposPluginManifest(
    manifestWith({ ...ADDON, slot: 'conversation-tab', layout: 'page', order: 40 }),
  );
  expect(tool.declares.surfaces[0]?.order).toBe(40);
  expect(
    parseToposPluginManifest(
      manifestWith({
        ...ADDON,
        slot: 'conversation-tab',
        layout: 'page',
        visibleWhen: 'when-active',
      }),
    ).declares.surfaces[0]?.visibleWhen,
  ).toBe('when-active');
  expect(() =>
    parseToposPluginManifest(
      manifestWith({ ...ADDON, slot: 'conversation-tab', layout: 'page', order: -1 }),
    ),
  ).toThrow();
});
