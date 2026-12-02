import { describe, expect, it } from 'vitest';

import {
  parseSurfacePlatformRequest,
  parseToposPluginManifest,
  SURFACE_PLATFORM_CAPABILITIES,
} from '@/index.js';

function manifestWith(surface: Readonly<Record<string, unknown>>, protocol = '1.0'): string {
  return JSON.stringify({
    name: '@fixture/inspector-owner',
    version: '0.0.1',
    toposPlugin: {
      protocol,
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'inspector-owner',
        title: '夹具',
        description: '会话检视分区槽夹具。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        topics: ['fixture.updates'],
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

const SECTION = {
  id: 'fixture-section',
  title: '夹具分区',
  icon: 'list',
  slot: 'conversation-inspector',
  layout: 'inline',
  entry: 'dist/surfaces/section.html',
  lifecycle: 'runtime',
  order: 150,
  visibleWhen: 'when-active',
} as const;

describe('会话检视分区槽声明', () => {
  it('解析排序键与占位判据，并原样冻结', () => {
    const parsed = parseToposPluginManifest(manifestWith(SECTION));
    expect(parsed.declares.surfaces).toEqual([SECTION]);
    expect(Object.isFrozen(parsed.declares.surfaces[0])).toBe(true);
    expect(
      parseToposPluginManifest(manifestWith({ ...SECTION, visibleWhen: 'always', order: 0 }))
        .declares.surfaces[0],
    ).toMatchObject({ order: 0, visibleWhen: 'always' });
  });

  it('分区必须声明非负整数排序键与闭合的占位判据', () => {
    const withoutOrder: Record<string, unknown> = { ...SECTION };
    delete withoutOrder.order;
    const withoutVisibility: Record<string, unknown> = { ...SECTION };
    delete withoutVisibility.visibleWhen;
    expect(() => parseToposPluginManifest(manifestWith(withoutOrder))).toThrow(/order/);
    expect(() => parseToposPluginManifest(manifestWith(withoutVisibility))).toThrow(/visibleWhen/);
    for (const order of [-1, 1.5, '100', Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseToposPluginManifest(manifestWith({ ...SECTION, order }))).toThrow(/order/);
    }
    expect(() =>
      parseToposPluginManifest(manifestWith({ ...SECTION, visibleWhen: 'sometimes' })),
    ).toThrow(/visibleWhen/);
  });

  it('分区只允许 runtime 生命周期与 inline 布局', () => {
    expect(() =>
      parseToposPluginManifest(manifestWith({ ...SECTION, lifecycle: 'management' })),
    ).toThrow(/management/);
    expect(() => parseToposPluginManifest(manifestWith({ ...SECTION, layout: 'panel' }))).toThrow(
      /inline/,
    );
  });

  it('排序键与占位判据不得出现在其它槽上', () => {
    const route = {
      id: 'fixture-route',
      title: '夹具页面',
      icon: 'puzzle',
      slot: 'route',
      layout: 'page',
      entry: 'dist/surfaces/route.html',
      lifecycle: 'runtime',
    };
    expect(() => parseToposPluginManifest(manifestWith({ ...route, order: 1 }))).toThrow(
      /order.*conversation-inspector/,
    );
    expect(() =>
      parseToposPluginManifest(manifestWith({ ...route, visibleWhen: 'always' })),
    ).toThrow(/visibleWhen.*conversation-inspector/);
  });
});

describe('分区桥：主题订阅与摘要上报的请求契约', () => {
  it('能力词表含主题订阅、退订与摘要上报', () => {
    expect(SURFACE_PLATFORM_CAPABILITIES).toEqual(
      expect.arrayContaining(['topic.subscribe', 'topic.unsubscribe', 'surface.report']),
    );
  });

  it('订阅由界面自带订阅标识并只指名一个主题', () => {
    expect(
      parseSurfacePlatformRequest('topic.subscribe', {
        subscriptionId: 'sub-1',
        topic: 'fixture.updates',
      }),
    ).toEqual({
      capability: 'topic.subscribe',
      input: { subscriptionId: 'sub-1', topic: 'fixture.updates' },
    });
    expect(parseSurfacePlatformRequest('topic.unsubscribe', { subscriptionId: 'sub-1' })).toEqual({
      capability: 'topic.unsubscribe',
      input: { subscriptionId: 'sub-1' },
    });
    expect(parseSurfacePlatformRequest('topic.subscribe', { topic: 'fixture.updates' })).toBeNull();
    expect(
      parseSurfacePlatformRequest('topic.subscribe', {
        subscriptionId: 'sub-1',
        topic: 'fixture.updates',
        pluginId: '@fixture/other',
      }),
    ).toBeNull();
    expect(
      parseSurfacePlatformRequest('topic.subscribe', {
        subscriptionId: 'x'.repeat(129),
        topic: 'fixture.updates',
      }),
    ).toBeNull();
    expect(parseSurfacePlatformRequest('topic.unsubscribe', { subscriptionId: '' })).toBeNull();
  });

  it('摘要上报只接受高度、计数与有无内容三格中的至少一格', () => {
    expect(
      parseSurfacePlatformRequest('surface.report', { height: 120.5, count: 3, active: true }),
    ).toEqual({ capability: 'surface.report', input: { height: 120.5, count: 3, active: true } });
    expect(parseSurfacePlatformRequest('surface.report', { active: false })).toEqual({
      capability: 'surface.report',
      input: { active: false },
    });
    expect(parseSurfacePlatformRequest('surface.report', {})).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { height: -1 })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { height: Infinity })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { height: 200_001 })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { height: 50_000 })).not.toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { count: 1.5 })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { count: -1 })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { active: 'yes' })).toBeNull();
    expect(parseSurfacePlatformRequest('surface.report', { title: '伪造标题' })).toBeNull();
  });
});

describe('会话应用菜单声明', () => {
  it.each(['related', 'other', 'more'])('保留公开分组 %s', (conversationMenu) => {
    const surface = {
      id: 'fixture-app',
      title: '夹具',
      icon: 'grid',
      slot: 'conversation-overlay',
      layout: 'panel',
      lifecycle: 'runtime',
      entry: 'dist/panel.html',
      conversationMenu,
    };
    expect(
      parseToposPluginManifest(manifestWith(surface, '1.12')).declares.surfaces[0],
    ).toMatchObject({
      conversationMenu,
    });
  });
  it('拒绝跨槽与未知分组', () => {
    expect(() =>
      parseToposPluginManifest(manifestWith({ ...SECTION, conversationMenu: 'related' })),
    ).toThrow();
    expect(() =>
      parseToposPluginManifest(
        manifestWith({
          id: 'fixture-app',
          title: '夹具',
          icon: 'grid',
          slot: 'conversation-overlay',
          layout: 'panel',
          lifecycle: 'runtime',
          entry: 'dist/panel.html',
          conversationMenu: 'unknown',
        }),
      ),
    ).toThrow();
  });
});

it('旧协议不能声明新的会话菜单分组', () => {
  expect(() =>
    parseToposPluginManifest(
      manifestWith(
        {
          id: 'fixture-app',
          title: '夹具',
          icon: 'grid',
          slot: 'conversation-overlay',
          layout: 'panel',
          lifecycle: 'runtime',
          entry: 'dist/panel.html',
          conversationMenu: 'related',
        },
        '1.11',
      ),
    ),
  ).toThrow(/conversationMenu/);
});
