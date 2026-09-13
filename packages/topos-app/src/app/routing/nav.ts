/**
 * 一级导航，**顺序就是左侧从上到下的顺序**——侧边栏与命令面板都只读这一张表，
 * 没有第二处排序规则，也没有任何一处会在数据变动时把它重排。
 *
 * 「助理」是长期配置，收入设置；主导航只留日常工作去处。「专家与技能」
 * 紧跟「插件」，让扩展能力与可调用的专家、技能在阅读顺序上连成一组。
 */
export const PRIMARY_NAV = ['catalog', 'expert-skills', 'library'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'assistants',
  'launchpad',
  'transcript',
  'library',
  'expert-skills',
  'connectors',
  'external-agents',
  'workflows',
] as const;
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
  if (id === 'catalog') {
    return 'connectors';
  }
  if (id === 'expert-skills') {
    return 'expert-skills';
  }
  return 'library';
}
