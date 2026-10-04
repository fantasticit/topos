/**
 * 一级导航，**顺序就是左侧从上到下的顺序**——侧边栏与命令面板都只读这一张表，
 * 没有第二处排序规则，也没有任何一处会在数据变动时把它重排。
 *
 * 「助理」是长期配置，收入设置；主导航只留日常工作去处。
 *
 * **「我的文件」紧跟「新建任务」**：那两格是同一件事的两头——开一件新的，和回去找
 * 已经有的。「插件」是配置，天然排在日常工作去处之后。
 *
 * 已撤下的领域页不再作为兼容路由保留；插件页面只由动态目录与自身稳定路由进入。
 */
export const PRIMARY_NAV = ['library', 'catalog'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = ['launchpad', 'transcript', 'library', 'plugins', 'workflows'] as const;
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
  return id === 'catalog' ? 'plugins' : 'library';
}
