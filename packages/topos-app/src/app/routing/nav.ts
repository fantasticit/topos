/**
 * 一级导航，**顺序就是左侧从上到下的顺序**——侧边栏与命令面板都只读这一张表，
 * 没有第二处排序规则，也没有任何一处会在数据变动时把它重排。
 *
 * 「插件」紧跟「助理」：这两格回答的是同一个问题——助理此刻能做什么、还能再装上
 * 什么；而「我的文件」「专家与技能」是资料。把插件夹在资料后面，用户要装一样能力
 * 时得先跨过两格不相干的东西。
 */
export const PRIMARY_NAV = ['assistants', 'catalog', 'library', 'expert-skills'] as const;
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
  if (id === 'assistants') {
    return 'assistants';
  }
  if (id === 'catalog') {
    return 'connectors';
  }
  if (id === 'expert-skills') {
    return 'expert-skills';
  }
  return 'library';
}
