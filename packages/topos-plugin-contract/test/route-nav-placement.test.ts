/**
 * route 槽的侧栏一级入口放置（design §23.19 裁决 1）：闭集、只许 route 槽、声明时 order 必填。
 */
import { describe, expect, it } from 'vitest';

import {
  PluginManifestError,
  RESERVED_PRIMARY_NAV_ORDERS,
  parseToposPluginManifest,
} from '@/index.js';

function manifestWith(surface: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    name: '@fixture/inspector-owner',
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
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

const ROUTE = {
  id: 'files',
  title: '夹具页',
  icon: 'folder',
  slot: 'route',
  layout: 'page',
  entry: 'dist/surface/index.html',
  lifecycle: 'runtime',
};

describe('route 槽 navPlacement', () => {
  it('缺省不放一级；primary + order 原样解析', () => {
    expect(
      parseToposPluginManifest(manifestWith(ROUTE)).declares.surfaces[0]?.navPlacement,
    ).toBeUndefined();
    expect(
      parseToposPluginManifest(manifestWith({ ...ROUTE, navPlacement: 'primary', order: 100 }))
        .declares.surfaces[0],
    ).toMatchObject({ navPlacement: 'primary', order: 100 });
  });

  it.each([
    ['闭集外的值', { ...ROUTE, navPlacement: 'top', order: 1 }],
    ['缺 order', { ...ROUTE, navPlacement: 'primary' }],
    ['负 order', { ...ROUTE, navPlacement: 'primary', order: -1 }],
    ['route 槽只写 order', { ...ROUTE, order: 1 }],
    [
      'route 槽带 visibleWhen',
      { ...ROUTE, navPlacement: 'primary', order: 1, visibleWhen: 'always' },
    ],
    [
      '非 route 槽',
      {
        ...ROUTE,
        slot: 'settings',
        settingsPlacement: 'plugin',
        navPlacement: 'primary',
        order: 1,
      },
    ],
  ])('%s整份拒收', (_label, surface) => {
    expect(() => parseToposPluginManifest(manifestWith(surface))).toThrow(PluginManifestError);
  });

  it.each(RESERVED_PRIMARY_NAV_ORDERS)('order=%s 是平台保留位置，拒收并带原因码', (order) => {
    const parse = (): unknown =>
      parseToposPluginManifest(manifestWith({ ...ROUTE, navPlacement: 'primary', order }));
    expect(parse).toThrow(PluginManifestError);
    try {
      parse();
    } catch (error) {
      expect((error as PluginManifestError).reason).toBe('PRIMARY_NAV_ORDER_RESERVED');
    }
  });

  it('保留值相邻的 order 照常通过', () => {
    for (const order of RESERVED_PRIMARY_NAV_ORDERS.flatMap((one) => [one - 1, one + 1])) {
      expect(() =>
        parseToposPluginManifest(manifestWith({ ...ROUTE, navPlacement: 'primary', order })),
      ).not.toThrow();
    }
  });
});

describe('资源集合成员独立于主导航', () => {
  it('普通 route 可声明资源集合成员，无需 primary 或 order', () => {
    const parsed = parseToposPluginManifest(
      manifestWith({ ...ROUTE, collectionPlacement: 'resources' }),
    );
    expect(parsed.declares.surfaces[0]).toMatchObject({ collectionPlacement: 'resources' });
    expect(parsed.declares.surfaces[0]?.navPlacement).toBeUndefined();
  });
  it.each([
    { ...ROUTE, collectionPlacement: 'unknown' },
    { ...ROUTE, slot: 'settings', collectionPlacement: 'resources' },
  ])('拒绝非法集合声明 %j', (surface) => {
    expect(() => parseToposPluginManifest(manifestWith(surface))).toThrow(PluginManifestError);
  });
});

it('整页路由显式声明页头归属，旧路由缺省仍由宿主提供', () => {
  expect(
    parseToposPluginManifest(manifestWith(ROUTE)).declares.surfaces[0]?.headingOwner,
  ).toBeUndefined();
  expect(
    parseToposPluginManifest(manifestWith({ ...ROUTE, headingOwner: 'surface' })).declares
      .surfaces[0]?.headingOwner,
  ).toBe('surface');
});
it.each([
  { ...ROUTE, headingOwner: 'other' },
  { ...ROUTE, slot: 'settings', headingOwner: 'surface' },
  { ...ROUTE, layout: 'panel', headingOwner: 'surface' },
])('无效页头归属不能越过清单检查 %#', (surface) => {
  expect(() => parseToposPluginManifest(manifestWith(surface))).toThrow(PluginManifestError);
});
