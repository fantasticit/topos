import type { PluginIdentity } from '@topos/plugin-node-api';

/**
 * 插件投影被守卫丢弃时报出的那份材料（A1 遗留口子，D1 补）。
 *
 * **只有插件身份与事件类型**：被丢弃的事件载荷、投影里拼接出的字符串都不在里面——
 * 前者可能是用户正文，后者正是不该进任何地方的那段文本；排障只需要知道是谁、哪种事件。
 */
export interface PluginProjectionDroppedNotice {
  readonly pluginId: PluginIdentity['id'];
  readonly version: PluginIdentity['version'];
  readonly generation: PluginIdentity['generation'];
  readonly eventType: string;
}

export type PluginProjectionDroppedListener = (notice: PluginProjectionDroppedNotice) => void;

/** 两个组合根写进诊断日志（宿主 sidecar 日志 / 命令行 stderr）的同一行。 */
export function projectionDroppedLogLine(notice: PluginProjectionDroppedNotice): string {
  return `[topos-plugin] 插件 ${notice.pluginId}@${notice.version}（第 ${String(notice.generation)} 代）的事件 ${notice.eventType} 投影含事件中不存在的文本，已按未登记投影处理并丢弃。\n`;
}
