/**
 * 插件贡献的**斜杠命令**在控制面上的那一条：`plugin.commands`。
 *
 * 链路的中间一段就是这里——发行 catalog 里已激活插件的 `app-action` 贡献命令、
 * core 裁决撞名（`resolvePluginCommands`）、界面吃最终那张表（`AppComposer` 的
 * `commands`）。来源只有目录这一处：旧 `toposKernel` 轨已删除（design §23.1）。
 *
 * ## 撞名裁决吃哪份名单（本层的三个决定）
 *
 * 1. **内置命令名单是空的**，因为桌面端一条内置斜杠命令都没有（`slash-picker.ts`
 *    的原话：「桌面端没有实现 CLI 那套 `/help` `/new`」）。照抄命令行那份名单会
 *    拒掉一批在这个宿主上谁也盖不住的命令，而拒绝理由说的是一个用户在屏幕上
 *    根本找不到的东西。
 *
 * 2. **保留名只从已激活插件的 `app-action` 贡献取得**。尚未选择工作区时只有进程级
 *    保留名；选择工作区后，同一次查询再合入工作区级保留名。Host 不读取任何插件目录，
 *    也不解释名称为什么被保留。
 *
 * 3. **界面只消费最终表，不再二次裁决**。否则 Host 与 App 对「当前工作区」的理解
 *    只要错开一拍，同一条命令就会在清单与提交路径上得到两个结论。
 *
 * ## 被拒的那些一定要吐出去
 *
 * 不吐的后果是：用户装了插件、命令没出现、**没有任何一处说得出为什么**。
 * `rejected` 每一条照旧带着 core 写的 `reason`（命令行这类没有页面的宿主读它），
 * 并由本层补上 `counterparts`：撞名时是同名命令的其它提供方，撞保留名时是保留该
 * 名称的插件。core 的那句话里写的是包级标识，界面不得原样展示（design §23.6
 * 已裁定 1）——App 拿 `code` + `counterparts` 按 catalog 解析出显示名称后自己组句，
 * 才写得出「与「〈对方〉」冲突」并指向页面上真实存在的那个「停用」。
 */
/*
 * **走窄入口 `@topos/core/plugin-commands`**，不是根入口：那一批刻意不从
 * `plugin/index.ts` 转出（它一路带出读盘路径，而桌面端的 webview 引不动），
 * 全文在 core 那个桶文件上。
 */
import {
  resolvePluginCommands,
  type PluginCommandResolution,
  type PluginCommandSource,
  type RejectedPluginCommand,
} from '@topos/core/plugin-commands';
import {
  materializePluginCommandReservations,
  materializePluginProcessCommandReservations,
} from '@topos/plugin-runtime';

import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import type { ToposHost } from './host.js';
import { resolveEnabledPlugins } from './enabled-plugin-set.js';

/**
 * 这个宿主的内置斜杠命令名单。**空表是事实，不是待办**（理由见文件头第 1 条）。
 *
 * 留成一个具名常量而不是就地写 `[]`：桌面端哪天真加了一条内置命令，改的是这里，
 * 而"内置命令不可被覆盖"那条裁决自动跟着生效。
 */
export const DESKTOP_BUILTIN_COMMANDS: readonly string[] = Object.freeze([]);

/** 标准目录里的 app-action 只按运行时归属投影；宿主不认识任何动作或插件标识。 */
function catalogSourcesOf(
  host: ToposHost,
  enabledOwners: ReadonlySet<string>,
): readonly PluginCommandSource[] {
  const byPlugin = new Map<string, unknown[]>();
  for (const record of host.pluginContributions?.list('app-action') ?? []) {
    if (!enabledOwners.has(record.plugin.id)) {
      continue;
    }
    const value = record.value as { readonly commands?: unknown };
    if (!Array.isArray(value.commands)) {
      continue;
    }
    byPlugin.set(record.plugin.id, [...(byPlugin.get(record.plugin.id) ?? []), ...value.commands]);
  }
  return [...byPlugin].map(([pluginId, commands]) => ({ pluginId, commands }));
}

/** 被拒的一条，外加冲突对方的插件 id（理由见文件头「被拒的那些一定要吐出去」）。 */
export interface RejectedPluginCommandWithCounterparts extends RejectedPluginCommand {
  readonly counterparts: readonly string[];
}

export interface PluginCommandListing extends Omit<PluginCommandResolution, 'rejected'> {
  readonly rejected: readonly RejectedPluginCommandWithCounterparts[];
}

type ReservationOwners = ReadonlyMap<string, readonly string[]>;

/**
 * 每个保留名由哪几个插件保留。
 *
 * plugin-runtime 的保留名查询只回名字（命令行只需要名字）。这里**逐个插件各问一次**，
 * 用的是同一条按启用集过滤的入口：每个插件的保留函数仍只被调用一次，宿主也不必
 * 绕过 runtime 的世代守卫去直接调插件代码。
 */
async function reservationOwnersOf(
  host: ToposHost,
  enabledPluginIds: ReadonlySet<string>,
): Promise<ReservationOwners> {
  const owners = new Map<string, string[]>();
  const candidates = new Set(
    (host.pluginContributions?.list('app-action') ?? [])
      .map((record) => record.plugin.id)
      .filter((id) => enabledPluginIds.has(id)),
  );
  for (const pluginId of candidates) {
    const only = new Set([pluginId]);
    const names = [
      ...(await materializePluginProcessCommandReservations(
        host.pluginContributions,
        { home: host.process.home },
        only,
      )),
      ...(host.selectedWorkspaceId === null || host.selectedWorkspaceId === undefined
        ? []
        : await materializePluginCommandReservations(
            host.pluginContributions,
            await host.workspaceOf(host.selectedWorkspaceId),
            only,
          )),
    ];
    for (const name of new Set(names)) {
      owners.set(name, [...(owners.get(name) ?? []), pluginId]);
    }
  }
  return owners;
}

function counterpartsOf(
  one: RejectedPluginCommand,
  all: readonly RejectedPluginCommand[],
  reservedBy: ReservationOwners,
): readonly string[] {
  if (one.code === 'reserved-conflict') {
    return (reservedBy.get(one.name) ?? []).filter((id) => id !== one.pluginId);
  }
  if (one.code === 'plugin-conflict') {
    const others = all
      .filter((other) => other.code === 'plugin-conflict' && other.name === one.name)
      .map((other) => other.pluginId)
      .filter((id) => id !== one.pluginId);
    return [...new Set(others)];
  }
  return [];
}

/**
 * 这台机器上**此刻生效的**插件命令表，以及每一条没生效的理由。
 *
 * 拉取式：能力开关与工作区切换都会改变这张表，客户端在那之后重问一次。
 */
export async function listPluginCommands(host: ToposHost): Promise<PluginCommandListing> {
  const disabled = await readDisabledCapabilities(host.process.docs);
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled,
  });
  const enabledPluginIds = resolveEnabledPlugins(host, enabled).runnable;
  const reservedBy = await reservationOwnersOf(host, enabledPluginIds);
  const resolution = resolvePluginCommands({
    builtins: DESKTOP_BUILTIN_COMMANDS,
    reservedNames: [...reservedBy.keys()],
    sources: catalogSourcesOf(host, enabledPluginIds),
  });
  return Object.freeze({
    commands: resolution.commands,
    rejected: Object.freeze(
      resolution.rejected.map((one) =>
        Object.freeze({
          ...one,
          counterparts: Object.freeze(counterpartsOf(one, resolution.rejected, reservedBy)),
        }),
      ),
    ),
  });
}
