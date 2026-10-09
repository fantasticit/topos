/**
 * 「我的文件」route 槽界面的 id：与清单 `declares.surfaces` 那一行同一个值。
 *
 * 两处要它：iframe 入口按它握手，插件激活时按它注册 surface 贡献——缺了后一条，
 * 运行时把插件判为「声明未兑现」而降级（`surface:<id>` 进 missingDeclarations）。
 */
export const LIBRARY_SURFACE_ID = 'library';
