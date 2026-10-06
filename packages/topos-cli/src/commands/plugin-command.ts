import type { PluginCliCommandContext, PluginProcessAccessProvider } from '@topos/plugin-node-api';
import {
  materializePluginCliCommandListings,
  materializePluginCliCommands,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import { openCliPluginProcessInvocation } from './plugin-process-access.js';

export interface PluginCliCommandDispatchOptions {
  readonly processAccessProvider?: PluginProcessAccessProvider | undefined;
}

function commandOwner(registry: PluginContributionRegistry | undefined, commandId: string) {
  const owners = registry?.list('cli-command').filter((record) => record.id === commandId) ?? [];
  if (owners.length !== 1) {
    throw new Error(`CLI 命令 ${commandId} 缺少唯一 active owner。`);
  }
  return owners[0]!.plugin;
}

/** 平台帮助只投影当前可执行的插件命令摘要，不解释插件自己的子命令语法。 */
export function pluginCommandUsage(
  usage: string,
  registry: PluginContributionRegistry | undefined,
): string {
  const listings = materializePluginCliCommandListings(registry);
  if (listings.length === 0) {
    return usage;
  }
  const rows = listings.map(({ id, description }) => `  topos ${id.padEnd(24)}${description}`);
  return `${usage}\n插件命令：\n${rows.join('\n')}\n`;
}

/** 已激活插件拥有自己的 argv 解析与退出码；CLI 只按顶层命令名路由。 */
export function dispatchPluginCliCommand(
  argv: readonly string[],
  registry: PluginContributionRegistry | undefined,
  context: Omit<PluginCliCommandContext, 'argv' | 'processes'>,
  options: PluginCliCommandDispatchOptions = {},
): Promise<number> | undefined {
  const name = argv[0];
  if (name === undefined) {
    return undefined;
  }
  const command = materializePluginCliCommands(registry).get(name);
  if (command === undefined) {
    return undefined;
  }
  const invocation = openCliPluginProcessInvocation(
    commandOwner(registry, name),
    name,
    options.processAccessProvider,
  );
  try {
    return Promise.resolve(
      command.execute({ ...context, argv: argv.slice(1), processes: invocation.access }),
    ).finally(invocation.close);
  } catch (error) {
    invocation.close();
    throw error;
  }
}
