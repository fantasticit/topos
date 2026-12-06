/** 本插件在清单里声明的各块界面（`declares.surfaces[].id`）；入口与运行时共用这一份。 */
export const SURFACE_IDS = Object.freeze({
  /** 插件设置页：两款引擎的状态与授权（settings 槽，插件配置页）。 */
  settings: 'local-engines-settings',
  /** 选中本插件的引擎时，输入框底部的恢复行（composer-addon，bottom）。 */
  grantRow: 'grant-row',
  /** 选中本插件的引擎时，输入框工具条上的「附加目录」（composer-addon，action，E8）。 */
  extraDirs: 'extra-dirs',
});
