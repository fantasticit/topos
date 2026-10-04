import type { PluginCliCommandContext } from '@topos/plugin-node-api';
import {
  materializePluginCliCommandListings,
  materializePluginCliCommands,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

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
  context: Omit<PluginCliCommandContext, 'argv'>,
): Promise<number> | undefined {
  const name = argv[0];
  if (name === undefined) {
    return undefined;
  }
  const command = materializePluginCliCommands(registry).get(name);
  if (command === undefined) {
    return undefined;
  }
  return Promise.resolve(command.execute({ ...context, argv: argv.slice(1) }));
}
