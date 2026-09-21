/**
 * 一级导航，**顺序就是左侧从上到下的顺序**——侧边栏与命令面板都只读这一张表，
 * 没有第二处排序规则，也没有任何一处会在数据变动时把它重排。
 *
 * 「助理」是长期配置，收入设置；主导航只留日常工作去处。
 *
 * **「我的文件」紧跟「新建任务」**：那两格是同一件事的两头——开一件新的，和回去找
 * 已经有的。「插件」是配置，天然排在日常工作去处之后。
 *
 * **「Agent 与技能」这一格撤了**（`topos-agent-ia` 第 4 步）：它下面三块内容各自
 * 有了更该去的地方——技能进「插件」页，Agent 与 Agent 小队进「智能体」页。一个
 * 入口下面的三样东西分别属于另外两个入口时，它自己就不该继续存在。
 */
export const PRIMARY_NAV = ['library', 'catalog'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'assistants',
  'launchpad',
  'transcript',
  'library',
  'connectors',
  /* 「插件」页，但停在技能那一档（输入框里那条「管理技能」走它）。 */
  'skills',
  /*
   * **旧路由，留着只为不出死链。** 它们从前各指一页：`expert-skills` 指「专家与技能」、
   * `workflows` 指同一页的流程档。两页都没了，现在都落「插件」页
   * （`WorkspaceRoutes.tsx` 那一行）。
   */
  'expert-skills',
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
  return id === 'catalog' ? 'connectors' : 'library';
}
