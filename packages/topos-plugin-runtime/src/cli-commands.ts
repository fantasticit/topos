import type { PluginCliCommandContribution } from '@topos/plugin-node-api';
import type { PluginCliCommandDeclaration } from '@topos/plugin-contract';

import type { PluginContributionRegistry } from './contribution-registry.js';

function commandOf(value: unknown, id: string): PluginCliCommandContribution {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly execute?: unknown }).execute !== 'function'
  ) {
    throw new TypeError(`CLI 命令贡献 ${id} 必须提供 execute()。`);
  }
  return value as PluginCliCommandContribution;
}

/** 由激活后的贡献表解析顶层命令；命令名冲突必须在执行任一插件代码前失败。 */
export function materializePluginCliCommands(
  registry: PluginContributionRegistry | undefined,
): ReadonlyMap<string, PluginCliCommandContribution> {
  const commands = new Map<string, PluginCliCommandContribution>();
  for (const record of registry?.list('cli-command') ?? []) {
    if (commands.has(record.id)) {
      throw new Error(`多个插件声明了同一个 CLI 命令：${record.id}。`);
    }
    commands.set(record.id, commandOf(record.value, record.id));
  }
  return commands;
}

/** 只展示清单声明与当前活跃注册表交集中的命令。 */
export function materializePluginCliCommandListings(
  registry: PluginContributionRegistry | undefined,
): readonly PluginCliCommandDeclaration[] {
  const commands = materializePluginCliCommands(registry);
  if (registry === undefined) {
    return Object.freeze([]);
  }
  const listings = registry.list('cli-command').flatMap((record) => {
    if (!commands.has(record.id)) {
      return [];
    }
    const declaration = registry
      .manifestOf(record.plugin)
      ?.declares.cliCommands?.find((candidate) => candidate.id === record.id);
    return declaration === undefined ? [] : [declaration];
  });
  return Object.freeze(listings.sort((left, right) => left.id.localeCompare(right.id)));
}
