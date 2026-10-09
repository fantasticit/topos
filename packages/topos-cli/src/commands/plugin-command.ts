import type {
  PluginCliCommandContext,
  PluginDataScopeIdentity,
  PluginIdentity,
  PluginProcessAccessProvider,
  PluginProcessRunAttachmentProvider,
  PluginCliSessionHost,
} from '@topos/plugin-node-api';
import {
  type OwnedPluginContribution,
  type PluginContributionRegistry,
  pluginInvocationLedgerOf,
} from '@topos/plugin-runtime';

import type { CliPluginGeneration } from './plugin-generation.js';

import { cliPeerAccess } from './plugin-peer-control.js';
import { openCliPluginProcessInvocation } from './plugin-process-access.js';

export interface PluginCliCommandDispatchOptions {
  readonly processAccessProvider?: PluginProcessAccessProvider | undefined;
  readonly closeProcessScope?: ((scope: PluginDataScopeIdentity) => Promise<void>) | undefined;
  /** 按命令所属插件签发每轮工作目录的进程附件；缺省不签发（插件拿不到 `processRuns`）。 */
  readonly processRunsFor?:
    ((plugin: PluginIdentity) => PluginProcessRunAttachmentProvider) | undefined;
  /** 按命令所属插件签发通用持续会话宿主（会话归属记在这个插件名下）；缺省用上下文里那一份。 */
  readonly sessionHostFor?: ((plugin: PluginIdentity) => PluginCliSessionHost) | undefined;
}

function commandOwner(
  registry: PluginContributionRegistry | undefined,
  commandId: string,
): { readonly registry: PluginContributionRegistry; readonly record: OwnedPluginContribution } {
  const owners = registry?.list('cli-command').filter((record) => record.id === commandId) ?? [];
  if (registry === undefined || owners.length !== 1) {
    throw new Error(`CLI 命令 ${commandId} 缺少唯一 active owner。`);
  }
  return { registry, record: owners[0]! };
}

/** 平台帮助只投影当前可执行的插件命令摘要，不解释插件自己的子命令语法。 */
export function pluginCommandUsage(usage: string, generation: CliPluginGeneration): string {
  const listings = generation.promptCommands.cli.listings;
  if (listings.length === 0) {
    return usage;
  }
  const rows = listings.map(({ id, description }) => `  topos ${id.padEnd(24)}${description}`);
  return `${usage}\n插件命令：\n${rows.join('\n')}\n`;
}

/** 已激活插件拥有自己的 argv 解析与退出码；CLI 只按顶层命令名路由。 */
export function dispatchPluginCliCommand(
  argv: readonly string[],
  generation: CliPluginGeneration,
  context: Omit<PluginCliCommandContext, 'argv' | 'processes' | 'processRuns' | 'peers'>,
  options: PluginCliCommandDispatchOptions = {},
): Promise<number> | undefined {
  const name = argv[0];
  if (name === undefined) {
    return undefined;
  }
  const command = generation.promptCommands.cli.commands.get(name);
  if (command === undefined) {
    return undefined;
  }
  const owner = commandOwner(generation.snapshot.registry, name);
  const invocation = openCliPluginProcessInvocation(
    owner.record.plugin,
    name,
    options.processAccessProvider,
    {
      registry: generation.snapshot.registry,
      closeScope: options.closeProcessScope,
    },
  );
  // 插件间调用端口按命令所属插件这一代签发；授权与目标侧账本都在平台一侧。
  const peers = cliPeerAccess(
    {
      registry: owner.registry,
      runtime: context.runtime,
      userId: context.userId,
      workspaceId: context.workspaceId,
      environment: context.env,
    },
    owner.record.plugin,
  );
  // 进程附件只按命令的 exact owner 签发：调用方无法替别的插件申请工作目录 scope。
  const processRuns = options.processRunsFor?.(owner.record.plugin);
  const sessionHost = options.sessionHostFor?.(owner.record.plugin) ?? context.sessionHost;
  // 经在途账本执行：所属插件代排空时命令收到 signal，排空后兑现的退出码改报「结果未知」。
  return pluginInvocationLedgerOf(owner.registry)
    .invoke(owner.record, (signal) =>
      command.execute({
        ...context,
        argv: argv.slice(1),
        processes: invocation.access,
        ...(processRuns === undefined ? {} : { processRuns }),
        ...(sessionHost === undefined ? {} : { sessionHost }),
        peers,
        signal,
      }),
    )
    .finally(invocation.close);
}
