import type { SlashCommand } from '@/shared/lib/slash.js';

/** 与 core 的 `COMMAND_REJECTION_CODES` 同一套字面量。 */
export const COMMAND_REJECTION_CODES = [
  'invalid',
  'builtin-conflict',
  'reserved-conflict',
  'plugin-conflict',
] as const;
export type CommandRejectionCode = (typeof COMMAND_REJECTION_CODES)[number];

/**
 * 一条**没生效**的命令。
 *
 * **不收宿主那句 `reason`**：那句话由 core 写成，里面是包级标识（design §23.6 已裁定 1），
 * 而且它的「下一步」不知道自己被画在哪一组里。界面按 `code` + `counterparts` 自己组句
 * （`command-rejection.ts`），显示名称按当前 catalog 解析。
 */
export interface RejectedSlashCommand {
  /** 哪个插件带来的。界面只拿它去 catalog 里找显示名称与归属卡片，不直接展示。 */
  readonly pluginId: string;
  /** 被拒的那条命令的名字；宿主也读不出名字时是空串。 */
  readonly name: string;
  readonly code: CommandRejectionCode;
  /** 冲突的另一方：同名命令的其它提供方，或保留该名称的插件。没有对方时是空表。 */
  readonly counterparts: readonly string[];
}

export interface PluginCommandListing {
  readonly commands: readonly SlashCommand[];
  readonly rejected: readonly RejectedSlashCommand[];
}

/** 一个插件都没有时的那一份。**不用来表示读取失败**——那是 `PluginCommandsRead` 的事。 */
export const NO_PLUGIN_COMMANDS: PluginCommandListing = Object.freeze({
  commands: Object.freeze([]),
  rejected: Object.freeze([]),
});

/**
 * 命令表这一次读得怎么样。
 *
 * 「读取失败」与「全部生效」必须是两个不同的值（design §23.6 S-PLUGIN-A2-05）：
 *
 * - `pending`：还没读过；
 * - `ok`：最近一次读到了有效结果；
 * - `failed`：从没读成功过，手上没有任何一份结果；
 * - `stale`：最近一次失败了，但手上还留着上一次成功的那份（不以空表覆盖它）。
 */
export type PluginCommandsRead = 'pending' | 'ok' | 'failed' | 'stale';

/** 又失败了一次之后的读取状态：此前成功过就保留那一份并标为过期。 */
export function failedReadAfter(previous: PluginCommandsRead): PluginCommandsRead {
  return previous === 'ok' || previous === 'stale' ? 'stale' : 'failed';
}
