export const PRIMARY_NAV = [
  'assistants',
  'workspaces',
  'library',
  'expert-skills',
  'catalog',
] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'assistants',
  'launchpad',
  'transcript',
  'workspaces',
  'library',
  'wiki',
  'expert-skills',
  'connectors',
  'workflows',
  /**
   * 「定时任务」：按时间自动发起的那些运行。
   *
   * **叫「定时任务」不叫「任务」**——工作栏 `launchpad` 已经是「新建任务」，两格并列时
   * 用户分不清该点哪个。它不进 `PRIMARY_NAV`：那张表是一级导航的闭集，侧栏那个去处
   * 单独一枚（见 `AppSidebar` 里那段注释）。
   */
  'automation',
] as const;
export type MainRoute = (typeof MAIN_ROUTES)[number];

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
  if (id === 'workspaces') {
    return 'workspaces';
  }
  if (id === 'catalog') {
    return 'connectors';
  }
  if (id === 'expert-skills') {
    return 'expert-skills';
  }
  return 'library';
}
