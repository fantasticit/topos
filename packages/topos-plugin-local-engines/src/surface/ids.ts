/** 本插件在清单里声明的各块界面（`declares.surfaces[].id`）；入口与运行时共用这一份。 */
export const SURFACE_IDS = Object.freeze({
  /** 插件设置页：两款引擎的状态与授权（settings 槽，插件配置页）。 */
  settings: 'local-engines-settings',
  /** 一项引擎任务的详情面板（conversation-overlay，只由本插件界面打开）。 */
  taskDetails: 'task-details',
  /** 引擎轮次的脚注卡（transcript-card，实时卡实例）。 */
  turnFooter: 'turn-footer',
  /** 选中本插件的引擎时，输入框底部的恢复行（composer-addon，bottom）。 */
  grantRow: 'grant-row',
});
