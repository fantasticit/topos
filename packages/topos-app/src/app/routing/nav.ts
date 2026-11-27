import { PLATFORM_CATALOG_NAV_ORDER } from '@topos/plugin-contract';

/**
 * 一级导航，**顺序就是左侧从上到下的顺序**——侧边栏与命令面板都只读这一张表，
 * 没有第二处排序规则，也没有任何一处会在数据变动时把它重排。
 *
 * 「助理」是长期配置，收入设置；主导航只留日常工作去处。
 *
 * 插件声明进一级的入口（`navPlacement: 'primary'`，design §23.19 裁决 1）排在「新建任务」
 * 之后；它们的 `order` 与这张表里平台入口的 `PRIMARY_NAV_ORDER` 处于同一根数轴，
 * 按数字交错排列（topos-plugin-config-subpage 裁决 8）——平台不认识任何插件，只比较数字。
 *
 * 已撤下的领域页不再作为兼容路由保留；插件页面只由动态目录与自身稳定路由进入。
 */
export const PRIMARY_NAV = ['catalog'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

/**
 * 平台自有一级入口在 order 数轴上的位置。插件声明的 `order` 不得与之相等
 * （清单解析期由 `@topos/plugin-contract` 拒收，数值同源）。「插件」夹在「文件页」(0) 与下一个一级入口 (100) 之间。
 */
export const PRIMARY_NAV_ORDER: Readonly<Record<PrimaryNavId, number>> = {
  catalog: PLATFORM_CATALOG_NAV_ORDER,
};

export const MAIN_ROUTES = ['launchpad', 'transcript', 'plugins', 'workspaces'] as const;
export type MainRoute = (typeof MAIN_ROUTES)[number] | (string & {});

export const FORBIDDEN_NAV = ['craft', 'plan', 'ask'] as const;

export const SESSION_LIST_LIMIT = 8;

export function isPrimaryNav(value: string): value is PrimaryNavId {
  return (PRIMARY_NAV as readonly string[]).includes(value);
}

export function isForbiddenNav(value: string): boolean {
  return (FORBIDDEN_NAV as readonly string[]).includes(value.toLowerCase());
}

export function routeForNav(id: PrimaryNavId): MainRoute {
  return id === 'catalog' ? 'plugins' : id;
}
