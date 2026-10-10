/**
 * 「我的文件」route 槽界面的 id：与清单 `declares.surfaces` 那一行同一个值。
 *
 * 两处要它：iframe 入口按它握手，插件激活时按它注册 surface 贡献——缺了后一条，
 * 运行时把插件判为「声明未兑现」而降级（`surface:<id>` 进 missingDeclarations）。
 */
export const LIBRARY_SURFACE_ID = 'library';

/**
 * 「我的文件」订阅的资料库变更主题：与清单 `declares.topics` 同一个值。界面按它订阅，
 * 插件激活时按它注册主题贡献；清单没声明时 App 的主题桥直接拒绝（fail-closed）。
 */
export const LIBRARY_CHANGED_TOPIC = 'artifact.library.changed';
