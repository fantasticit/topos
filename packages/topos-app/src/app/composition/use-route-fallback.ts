import { useEffect } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { MAIN_ROUTES } from '@/app/routing/nav.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

/**
 * 当前路由既不是平台路由、目录里也没有哪个插件声明过它（含停用的插件）——例如已迁走的旧页面——
 * 就回落到起始页，不渲染空白。**只在目录问完（`bootstrapped`）之后判**：之前目录是空的，
 * 把一个晚到的插件页误判成「已撤下」会把用户踢走。
 */
export function useRouteFallback(
  route: AppState['route'],
  catalog: readonly PluginCatalogRow[],
  bootstrapped: boolean,
  dispatch: (action: AppAction) => void,
): void {
  useEffect(() => {
    if (!bootstrapped || (MAIN_ROUTES as readonly string[]).includes(route)) {
      return;
    }
    const known = catalog.some((plugin) =>
      plugin.surfaces.some((surface) => surface.slot === 'route' && surface.id === route),
    );
    if (!known) {
      dispatch({ type: 'route', route: 'launchpad' });
    }
  }, [route, catalog, bootstrapped, dispatch]);
}
