import type { PluginCliCommandContext } from '@topos/plugin-node-api';
import {
  materializePluginCliCommands,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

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
