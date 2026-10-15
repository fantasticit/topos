/**
 * route 槽的一级入口放置（design §23.19 裁决 1）：目录解码只认闭集里的 `primary` 且带非负整数 order，
 * 侧栏按 order → 插件 id → surface id 排序。
 */
import { describe, expect, it } from 'vitest';

import { orderedNavSurfaces } from '@/app/bootstrap/use-plugin-nav.js';
import { activeCatalogSurfaces, pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';

function row(id: string, surfaces: readonly Record<string, unknown>[]) {
  return {
    id,
    version: '1.0.0',
    digest: `sha256:${id}`,
    source: 'bundled',
    state: 'active',
    capability: { title: id, description: id, icon: null },
    controls: [],
    surfaces: surfaces.map((one) => ({
      title: '页',
      icon: 'books',
      slot: 'route',
      layout: 'page',
      lifecycle: 'runtime',
      ...one,
    })),
  };
}

describe('一级入口放置', () => {
  it('闭集外的值、缺 order 或负 order 都当缺省（进插件扩展组）', () => {
    const surfaces = activeCatalogSurfaces(
      pluginCatalogRowsOf([
        row('@a/x', [
          { id: 'ok', navPlacement: 'primary', order: 5 },
          { id: 'top', navPlacement: 'top', order: 1 },
          { id: 'no-order', navPlacement: 'primary' },
          { id: 'negative', navPlacement: 'primary', order: -1 },
        ]),
      ]),
      'route',
    );

    expect(surfaces.map((one) => [one.id, one.navPlacement])).toEqual([
      ['ok', 'primary'],
      ['top', undefined],
      ['no-order', undefined],
      ['negative', undefined],
    ]);
  });

  it('一级入口按 order、再按插件 id、再按 surface id 排在扩展组之前', () => {
    const surfaces = activeCatalogSurfaces(
      pluginCatalogRowsOf([
        row('@z/late', [{ id: 'z-page', navPlacement: 'primary', order: 100 }]),
        row('@a/early', [
          { id: 'group-page' },
          { id: 'b-page', navPlacement: 'primary', order: 100 },
          { id: 'a-page', navPlacement: 'primary', order: 100 },
          { id: 'first', navPlacement: 'primary', order: 10 },
        ]),
      ]),
      'route',
    );

    expect(orderedNavSurfaces(surfaces).map((one) => one.id)).toEqual([
      'first',
      'a-page',
      'b-page',
      'z-page',
      'group-page',
    ]);
  });
});
