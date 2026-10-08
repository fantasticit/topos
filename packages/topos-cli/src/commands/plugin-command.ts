import type {
  PluginCliCommandContext,
  PluginDataScopeIdentity,
  PluginProcessAccessProvider,
} from '@topos/plugin-node-api';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import type { CliPluginGeneration } from './plugin-generation.js';

import { openCliPluginProcessInvocation } from './plugin-process-access.js';

export interface PluginCliCommandDispatchOptions {
  readonly processAccessProvider?: PluginProcessAccessProvider | undefined;
  readonly closeProcessScope?: ((scope: PluginDataScopeIdentity) => Promise<void>) | undefined;
}

function commandOwner(registry: PluginContributionRegistry | undefined, commandId: string) {
  const owners = registry?.list('cli-command').filter((record) => record.id === commandId) ?? [];
  if (owners.length !== 1) {
    throw new Error(`CLI 命令 ${commandId} 缺少唯一 active owner。`);
  }
  return owners[0]!.plugin;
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
  context: Omit<PluginCliCommandContext, 'argv' | 'processes'>,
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
  const invocation = openCliPluginProcessInvocation(
    commandOwner(generation.snapshot.registry, name),
    name,
    options.processAccessProvider,
    {
      registry: generation.snapshot.registry,
      closeScope: options.closeProcessScope,
    },
  );
  try {
    return Promise.resolve(
      command.execute({ ...context, argv: argv.slice(1), processes: invocation.access }),
    ).finally(invocation.close);
  } catch (error) {
    void invocation.close();
    throw error;
  }
}
