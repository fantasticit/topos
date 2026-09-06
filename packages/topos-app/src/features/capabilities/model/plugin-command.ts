import type { SlashCommand } from '@/shared/lib/slash.js';

/**
 * 一条**没生效**的命令，以及说给用户听的那一句。
 *
 * **理由是宿主原样交过来的**（core 写的三段式：发生了什么、为什么、下一步），
 * 界面一个字都不改写——再包一层通用文案等于把它唯一有用的部分丢掉。
 *
 * 刻意**不带 `code`**：这一屏对四种拒绝原因的处置完全相同（摆出来给用户看），
 * 收一个没人分流的判别字段就是一格迟早对不上的死状态。
 */
export interface RejectedSlashCommand {
  /** 哪个包带来的。用户要做的动作是停用某个包，那句话得指得出名字。 */
  readonly pluginId: string;
  /** 被拒的那条命令的名字；宿主也读不出名字时是空串。 */
  readonly name: string;
  readonly reason: string;
}

export interface PluginCommandListing {
  readonly commands: readonly SlashCommand[];
  readonly rejected: readonly RejectedSlashCommand[];
}

/** 一个插件都没有、或者宿主不认这条方法时的那一份。 */
export const NO_PLUGIN_COMMANDS: PluginCommandListing = Object.freeze({
  commands: Object.freeze([]),
  rejected: Object.freeze([]),
});
