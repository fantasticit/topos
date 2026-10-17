import {
  COMMAND_REJECTION_CODES,
  type PluginCommandListing,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/plugin-command.js';
/**
 * 插件贡献的**斜杠命令**在界面这一侧的取数：`plugin.commands`。
 *
 * ## 为什么是拉取式
 *
 * 命令表会变：插件目录变更（`catalog` 信封）、能力启用或停用、切换工作区（工作区级
 * 保留名）之后，宿主给出的表都可能不同。所以这几处之后各紧跟一次重拉
 * （`use-catalog-invalidation.ts`、`host-actions.ts` 的 `toggleCapability`、
 * `host-commands.ts` 的 `loadWorkspaceScope`）。
 *
 * **不做成推送**：推送要为它开一路会话之外的广播，而这张表一天变不了两次；两条路
 * 并存时它们给出的表还可以不一致，而那种不一致没有任何一处会红。
 *
 * ## 读不到就是读不到
 *
 * 调用失败或应答不成形时**抛出**，不回空表：空表的意思是「全部生效」，拿它表示
 * 「不知道」会让插件页对用户说一句假话（design §23.6 S-PLUGIN-A2-05）。
 *
 * ## 撞名裁决不在这里
 *
 * 宿主那一层已经判过一次（内置命令、保留名、跨插件撞名），并且把每一条没生效的
 * 记录一起交了出来。界面这一侧只**再判一次扩展能力撞名**，而那一次在 `slash.ts` 的
 * `composeSlashCommands` 里（它吃的是当前工作区的活名单）。
 */
import type { HostBridge } from '../../../platform/host/host-bridge.js';
import type { SlashCommand, SlashCommandAction } from '../../../shared/lib/slash.js';

/** 命令表应答不成形。与调用失败同等对待：都是「这一次没有拿到有效结果」。 */
export class PluginCommandsUnreadable extends Error {
  constructor() {
    super('插件命令列表的应答格式无法识别。');
    this.name = 'PluginCommandsUnreadable';
  }
}

/** 拉一次命令表。**失败与应答不成形都抛出**（理由见文件头「读不到就是读不到」）。 */
export async function loadPluginCommands(bridge: HostBridge): Promise<PluginCommandListing> {
  const listing = pluginCommandListingOf(await bridge.call('plugin.commands'));
  if (listing === undefined) {
    throw new PluginCommandsUnreadable();
  }
  return listing;
}

/** 应答成形（两张表都是数组）才算一份有效结果；否则 `undefined`。 */
export function pluginCommandListingOf(value: unknown): PluginCommandListing | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const body = value as { commands?: unknown; rejected?: unknown };
  if (!Array.isArray(body.commands) || !Array.isArray(body.rejected)) {
    return undefined;
  }
  return {
    commands: body.commands.flatMap(commandOf),
    rejected: body.rejected.flatMap(rejectionOf),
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
 * 一条拒绝。**拒绝种类认不出的整条丢掉**——界面按种类组句，认不出种类就说不出
 * 发生了什么、该做什么；摆一行说不出下一步的话比不摆更糟。
 */
function rejectionOf(value: unknown): RejectedSlashCommand[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const one = value as Record<string, unknown>;
  const code = COMMAND_REJECTION_CODES.find((known) => known === one.code);
  if (code === undefined) {
    return [];
  }
  return [
    {
      pluginId: typeof one.pluginId === 'string' ? one.pluginId : '',
      name: typeof one.name === 'string' ? one.name : '',
      code,
      counterparts: (Array.isArray(one.counterparts) ? one.counterparts : []).filter(
        (id): id is string => typeof id === 'string' && id !== '',
      ),
    },
  ];
}
