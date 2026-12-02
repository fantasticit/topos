import { useMemo } from 'react';

import { firstPaintSurfaces, useFirstPaintHint } from '@/app/bootstrap/first-paint.js';
import { activeCatalogSurfaces } from '@/features/capabilities/data/index.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import { PluginCatalogIcon } from '@/features/capabilities/index.js';
import { declaresConnection } from '@/features/capabilities/model/index.js';
import type { MainRoute } from '@/app/routing/nav.js';
import type { ColorScheme } from '@/shared/theme/theme.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { ReactNode } from 'react';

export interface PluginNavItem {
  readonly id: MainRoute;
  readonly title: string;
  readonly icon: ReactNode;
  readonly extension: boolean;
  /** manifest 给的语义图标名（命令面板「前往」那一行按同一张图标表画）。 */
  readonly iconName: string;
  /** 入口进侧栏一级（「新建任务」之后，与平台入口按 order 交错），否则进插件扩展组。 */
  readonly primary: boolean;
  readonly collectionPlacement?: 'resources' | undefined;
  /** 一级入口的排位（manifest `order`），与平台入口共用一根数轴。 */
  readonly order?: number | undefined;
}

/**
 * 一级入口的排序：manifest `order` 升序，同序按 (插件 id, surface id) 字典序——与目录先后无关，
 * 平台也不认识谁是哪一页（design §23.19 裁决 1）。扩展组维持目录原顺序。
 */
export function orderedNavSurfaces<
  T extends {
    readonly id: string;
    readonly navPlacement?: 'primary' | undefined;
    readonly order?: number | undefined;
    readonly pluginId?: string | undefined;
  },
>(surfaces: readonly T[]): readonly T[] {
  const primary = surfaces
    .filter((one) => one.navPlacement === 'primary')
    .sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        (a.pluginId ?? '').localeCompare(b.pluginId ?? '') ||
        a.id.localeCompare(b.id),
    );
  return [...primary, ...surfaces.filter((one) => one.navPlacement !== 'primary')];
}

interface PluginNavSource {
  readonly pluginCatalog: readonly PluginCatalogRow[];
  readonly bootstrapped: boolean;
}

interface FirstPaintVisualHint {
  readonly scheme: ColorScheme;
  readonly schemePreference?: 'light' | 'dark' | 'system' | undefined;
}

/**
 * **侧栏上那几个插件入口，以及"下一次开机第一帧画哪几个"。**
 *
 * 两件事合成一个 hook，因为它们是同一个事实的两端：**屏幕上此刻是哪几个，下一次就
 * 预涂哪几个**。分开写的话，调用点要自己把"现在的那份"再拼一遍喂给记录那一侧，
 * 而两份迟早会差一格——差的那一格在界面上的样子是"某个入口每次开机都闪一下"。
 *
 * ## 判据是 `bootstrapped`，不是"能力清单非空"
 *
 * 一台把这几块全关掉的机器，清单问完了就是空的。拿"非空"当判据，那台机器上的提示
 * 永远不会被清掉——上一次亮过的入口会一直预涂出来，点进去是一个不存在的页面。
 * `live-state.ts` 立 `bootstrapped` 正是为了分开"还没问过"与"问过了确实是空"。
 *
 * ## 提示只在首轮拉取之前说了算
 *
 * `bootstrapped` 一置上，这里立刻换成宿主那份，提示同时被改写成宿主说的那样。
 * 因此它不是第二个真相来源：它管的窗口以"真相到达"为终点。
 */
export function usePluginNav(
  source: PluginNavSource,
  visual: FirstPaintVisualHint,
  appearanceReady: boolean,
): readonly PluginNavItem[] {
  const hinted = useMemo(() => firstPaintSurfaces(), []);
  const surfaces = useMemo(
    () =>
      source.bootstrapped
        ? activeCatalogSurfaces(source.pluginCatalog, 'route').filter(
            (surface) => surface.sidebarSection === undefined,
          )
        : hinted,
    [source.bootstrapped, source.pluginCatalog, hinted],
  );
  useFirstPaintHint(
    visual.scheme,
    useMemo(
      () =>
        surfaces.map(({ id, title, icon, navPlacement, order, collectionPlacement }) => ({
          id,
          title,
          icon,
          collectionPlacement,
          ...(navPlacement === 'primary' && order !== undefined ? { navPlacement, order } : {}),
        })),
      [surfaces],
    ),
    source.bootstrapped && appearanceReady,
    visual.schemePreference,
  );
  return useMemo(
    () =>
      orderedNavSurfaces(surfaces).map(
        ({ id, title, icon, navPlacement, order, collectionPlacement }) => ({
          id,
          title,
          ...navigationDetails(source.pluginCatalog, id, icon),
          iconName: icon,
          collectionPlacement,
          primary: navPlacement === 'primary',
          ...(navPlacement === 'primary' && order !== undefined ? { order } : {}),
        }),
      ),
    [surfaces, source.pluginCatalog],
  );
}

function navigationDetails(catalog: readonly PluginCatalogRow[], id: string, icon: string) {
  const owner = catalog.find((row) => row.surfaces.some((surface) => surface.id === id));
  const branded = owner?.capability.icon?.kind === 'brand';
  return {
    // 只有真正声明了外部连接的才算「扩展」；把宿主补的 `kind: 'none'` 也算进去，
    // 所有插件页都会被当成扩展、从「更多」里剔掉。
    extension: branded || declaresConnection(owner),
    icon:
      branded && owner ? (
        <PluginCatalogIcon row={owner} size={16} />
      ) : (
        <PluginSurfaceIcon name={icon} />
      ),
  };
}
