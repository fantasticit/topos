/**
 * 插件贡献的**斜杠命令**在控制面上的那一条：`plugin.kernel.commands`。
 *
 * 链路的中间一段就是这里——core 收下声明（`KernelPluginRegistrar.commands`）、
 * core 裁决撞名（`resolvePluginCommands`）、界面吃最终那张表（`AppComposer` 的
 * `commands`），而**此前没有任何一条 RPC 把中间接起来**：插件页上那个包好好的，
 * 用户敲 `/deploy` 什么都不会发生，且没有任何一处报错。
 *
 * ## 为什么与 `plugin.kernel.list` 分成两条方法
 *
 * 那一条**一行插件代码都不执行**（读目录、算摘要、查账本），这一条**要装**——
 * 命令是插件在 `activate` 里注册的，不 `import` 就没有这张表。副作用差着量级的
 * 两件事不该藏在同一条方法的两个字段里。它与其它插件状态查询同一形态：
 * 都经 `state.full` 那一轮，因此不多起一遍 `import()`、也不多问一次授信。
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
 * `rejected` 每一条都带一句 core 写好的、三段式的话，本层**一个字都不改写**——
 * 再包一层通用文案等于把它唯一有用的部分丢掉（与 `plugin.kernel.approve` 那条
 * 同一条规矩）。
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
} from '@topos/core/plugin-commands';
import {
  materializePluginCommandReservations,
  materializePluginProcessCommandReservations,
} from '@topos/plugin-runtime';

import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import { kernelPluginCommandsOf } from './kernel-plugins.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/**
 * 这个宿主的内置斜杠命令名单。**空表是事实，不是待办**（理由见文件头第 1 条）。
 *
 * 留成一个具名常量而不是就地写 `[]`：桌面端哪天真加了一条内置命令，改的是这里，
 * 而"内置命令不可被覆盖"那条裁决自动跟着生效。
 */
export const DESKTOP_BUILTIN_COMMANDS: readonly string[] = Object.freeze([]);

/**
 * 按贡献者把命令归拢成 `resolvePluginCommands` 认的那种形状。
 *
 * **保持加载顺序**：生效表按贡献顺序排，那正是插件页上"这条命令是谁带来的"要念的
 * 顺序。同一个插件贡献了两条同名命令时它们仍落在同一个来源里——那一条也要被判成
 * 冲突（core 的 `plugin-conflict` 覆盖"同一个插件写了两遍"），拆成两个来源不影响
 * 结论，但会让理由里那句"插件「x」重复声明了 N 条"数不对。
 */
function sourcesOf(
  contributions: Awaited<ReturnType<typeof kernelPluginCommandsOf>>,
): readonly PluginCommandSource[] {
  const byPlugin = new Map<string, unknown[]>();
  for (const one of contributions) {
    const bucket = byPlugin.get(one.pluginId) ?? [];
    bucket.push(one.command);
    byPlugin.set(one.pluginId, bucket);
  }
  return [...byPlugin].map(([pluginId, commands]) => ({ pluginId, commands }));
}

/** 标准目录里的 app-action 只按运行时归属投影；宿主不认识任何动作或插件标识。 */
function catalogSourcesOf(
  host: ToposHost,
  enabledCapabilityKeys: ReadonlySet<string>,
): readonly PluginCommandSource[] {
  const enabledOwners = new Set(
    pluginCatalogOf(host)
      .filter(
        (entry) =>
          (entry.state === 'active' || entry.state === 'degraded') &&
          enabledCapabilityKeys.has(entry.manifest.capability.key),
      )
      .map((entry) => entry.manifest.id),
  );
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

/**
 * 这台机器上**此刻生效的**插件命令表，以及每一条没生效的理由。
 *
 * ## 它会变，因此是拉取式而不是一次性
 *
 * 用户可以在插件页上**第二轮**批准一个插件（`plugin.kernel.approve` →
 * `reloadKernelPlugins`），那一轮装上的包带来的命令必须当场可用。所以客户端在
 * 批准成功之后要**再问一次这条方法**（`host-actions.ts` 的 `trustKernelPlugin`
 * 与它旁边那次 `plugin.kernel.list` 走同一条路）。
 *
 * **刻意不做成推送**：推送要为它开一路会话之外的广播，而这张表一天变不了两次；
 * 而且推送与拉取并存时，两条路给出的表可以不一致，那种不一致没有任何一处会红。
 * 代价是**客户端不重问就看不到新命令**——那正是批准之后紧跟一次重拉要买的东西。
 */
export async function listPluginCommands(host: ToposHost): Promise<PluginCommandResolution> {
  const [contributions, disabled] = await Promise.all([
    kernelPluginCommandsOf(host),
    readDisabledCapabilities(host.process.docs),
  ]);
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled,
  });
  const enabledPluginIds = new Set(
    pluginCatalogOf(host)
      .filter(
        (entry) =>
          (entry.state === 'active' || entry.state === 'degraded') &&
          enabled.has(entry.manifest.capability.key),
      )
      .map((entry) => entry.manifest.id),
  );
  const processReserved = await materializePluginProcessCommandReservations(
    host.pluginContributions,
    { home: host.process.home },
    enabledPluginIds,
  );
  const workspaceReserved =
    host.selectedWorkspaceId === null || host.selectedWorkspaceId === undefined
      ? []
      : await materializePluginCommandReservations(
          host.pluginContributions,
          await host.workspaceOf(host.selectedWorkspaceId),
          enabledPluginIds,
        );
  return resolvePluginCommands({
    builtins: DESKTOP_BUILTIN_COMMANDS,
    reservedNames: [...new Set([...processReserved, ...workspaceReserved])],
    // 标准目录贡献排在动态模块贡献之前；撞名裁决与顺序无关，顺序只决定清单排列。
    sources: [...catalogSourcesOf(host, enabled), ...sourcesOf(contributions)],
  });
}
