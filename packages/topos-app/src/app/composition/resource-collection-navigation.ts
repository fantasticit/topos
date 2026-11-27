import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

/** 资源集合成员与主导航独立；缺席、停用或未声明的界面不生成分段。 */
export function resourceCollectionModesOf(routes: readonly PluginCatalogSurface[]) {
  return routes
    .filter((surface) => surface.collectionPlacement === 'resources')
    .map((surface) => ({ id: surface.id, label: surface.title }));
}
