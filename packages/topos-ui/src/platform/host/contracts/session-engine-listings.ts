import type { ModelModality } from './model-listings.js';

/**
 * 模型菜单里一条插件贡献的引擎模型行（宿主 `session.engines.list` 的一行）。
 *
 * `owner` 由宿主按贡献方补上，插件不能自报；`engineTitle` 与 `brandIcon` 来自该插件清单里
 * 声明的整会话引擎；来源分组（`sourceId` / `sourceTitle` / `sourceKind`）只在引擎行之间归并，
 * 不与用户配置的模型连接合并。能力字段缺省即未知，筛选时不命中。
 */
export interface ComposerEngineModel {
  readonly owner: string;
  readonly engineId: string;
  readonly ref: string;
  readonly displayName: string;
  readonly engineTitle: string;
  readonly brandIcon?: string | undefined;
  readonly sourceId: string;
  readonly sourceTitle: string;
  /** 来源的供应商标种子（与模型连接的供应商标同一套），缺省即用首字。 */
  readonly sourceKind?: string | undefined;
  readonly contextWindow?: number | undefined;
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly thinking?: boolean | undefined;
  /** 引擎自报的思考档名（原样显示）；缺省即这一行不摆思考档位。 */
  readonly thinkingLevels?: readonly string[] | undefined;
  /** 此刻能否执行；不可执行的行仍列出，由贡献方给出恢复提示。 */
  readonly ready: boolean;
  readonly permissionLevels: readonly string[];
  /**
   * 贡献方为新任务给的默认档（用户在贡献方自己的设置里定的），只会是 `permissionLevels` 之一；
   * 缺省即没定，按平台缺省档走。
   */
  readonly defaultPermission?: string | undefined;
}
