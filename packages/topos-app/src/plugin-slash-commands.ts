/**
 * 插件贡献的**斜杠命令**在界面这一侧的取数：`plugin.kernel.commands`。
 *
 * ## 它与 `kernel-plugin-commands.ts` 是两件事
 *
 * 那一份问的是「盘上有哪些包、哪些我批过」——**一行插件代码都不执行**，它是点头
 * 之前的那一屏。这一份问的是「批过的那些给我带来了哪几条命令」，宿主那边为了答它
 * 必须真的把包装起来。两条方法的副作用差着量级，因此界面这一侧也分成两个模块。
 *
 * ## 为什么是拉取式
 *
 * 命令表会变：用户可以在插件页上**第二轮**批准一个插件，那一轮装上的包带来的命令
 * 要当场可用。所以批准成功之后紧跟一次重拉（`host-actions.ts` 的 `trustKernelPlugin`，
 * 与它旁边那次 `plugin.kernel.list` 走同一条路）。
 *
 * **不做成推送**：推送要为它开一路会话之外的广播，而这张表一天变不了两次；两条路
 * 并存时它们给出的表还可以不一致，而那种不一致没有任何一处会红。**代价说清楚**：
 * 客户端不重问就看不到新命令——那正是"批准之后紧跟一次重拉"要买的东西。
 *
 * ## 撞名裁决不在这里
 *
 * 宿主那一层已经判过一次（内置命令、进程级技能名单、跨插件撞名），并且把每一条
 * 没生效的理由一起交了出来。界面这一侧只**再判一次技能撞名**，而那一次在
 * `slash.ts` 的 `composeSlashCommands` 里（它吃的是当前工作区的活名单）。
 * 两次同一条裁决、两个时刻，且宿主那份名单是界面那份的子集——因此它们不可能互相
 * 矛盾，只可能后一次更严。
 */
import type { HostBridge } from './host-bridge.js';
import type { SlashCommand, SlashCommandAction } from './slash.js';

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
  readonly reservedNames?: readonly string[];
  readonly rejected: readonly RejectedSlashCommand[];
}

/** 一个插件都没有、或者宿主不认这条方法时的那一份。 */
export const NO_PLUGIN_COMMANDS: PluginCommandListing = Object.freeze({
  commands: Object.freeze([]),
  rejected: Object.freeze([]),
});

/**
 * 拉一次命令表。
 *
 * **老宿主不认这条方法时给两张空表**：多问一句不该让首轮拉取整个失败——那会让
 * 一台正常的机器弹出"建一个工作区"的引导（`loadKernelPlugins` 一字不差的待遇）。
 * 代价是那台宿主上一条插件命令都没有，而它本来也没有这条路。
 */
export async function loadPluginCommands(bridge: HostBridge): Promise<PluginCommandListing> {
  return pluginCommandListingOf(await bridge.call('plugin.kernel.commands').catch(() => undefined));
}

export function pluginCommandListingOf(value: unknown): PluginCommandListing {
  if (typeof value !== 'object' || value === null) {
    return NO_PLUGIN_COMMANDS;
  }
  const body = value as { commands?: unknown; rejected?: unknown; reservedNames?: unknown };
  return {
    ...(Array.isArray(body.reservedNames)
      ? {
          reservedNames: body.reservedNames.filter(
            (item): item is string => typeof item === 'string',
          ),
        }
      : {}),
    commands: (Array.isArray(body.commands) ? body.commands : []).flatMap(commandOf),
    rejected: (Array.isArray(body.rejected) ? body.rejected : []).flatMap(rejectionOf),
  };
}

/** 界面认得的两种动作。**与 core 的 `COMMAND_ACTION_KINDS` 同一套字面量。** */
const ACTION_KINDS = ['send', 'insert'] as const;

/**
 * 一条命令。**读不出名字、说明或动作的整条丢掉，不补缺省。**
 *
 * 不是洁癖：一条半份的声明拦不住任何东西（`resolveSlash` 逐字比名字），却会在
 * `/` 清单里占一行——用户看得见它、选得中它，敲下去却什么都不发生。
 * 动作不在闭集里同理：认不出的动作没有任何一支能处置它。
 */
function commandOf(value: unknown): SlashCommand[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const one = value as Record<string, unknown>;
  const action = actionOf(one.action);
  if (typeof one.name !== 'string' || one.name === '' || action === undefined) {
    return [];
  }
  return [
    {
      name: one.name,
      summary: typeof one.summary === 'string' ? one.summary : '',
      ...(typeof one.argHint === 'string' ? { argHint: one.argHint } : {}),
      action,
    },
  ];
}

function actionOf(value: unknown): SlashCommandAction | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const one = value as Record<string, unknown>;
  const kind = ACTION_KINDS.find((known) => known === one.kind);
  if (kind === undefined || typeof one.template !== 'string' || one.template === '') {
    return undefined;
  }
  return kind === 'send'
    ? { kind: 'send', template: one.template }
    : { kind: 'insert', template: one.template };
}

/**
 * 一条拒绝。**没有理由的整条丢掉**——一行"某条命令没启用"而说不出为什么，
 * 比不摆这一行更糟：用户看得见有事发生，却拿不到任何可做的下一步。
 */
function rejectionOf(value: unknown): RejectedSlashCommand[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const one = value as Record<string, unknown>;
  if (typeof one.reason !== 'string' || one.reason === '') {
    return [];
  }
  return [
    {
      pluginId: typeof one.pluginId === 'string' ? one.pluginId : '',
      name: typeof one.name === 'string' ? one.name : '',
      reason: one.reason,
    },
  ];
}
