/** 活动面板与插件转录卡共用的导航锚点：平台按 (owner, key) 生成，插件不写 DOM 锚点。 */
export function activityAnchorOf(owner: string, key: string): string {
  return `plugin-activity::${owner}::${key}`;
}
