import {
  resolvePluginCommands,
  type PluginCommandResolution,
  type PluginCommandSource,
} from '@topos/core/plugin-commands';
import { capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import { kernelPluginCommandsOf, kernelPluginCapabilitiesOf } from './kernel-plugins.js';
import { diagnosticRuntimeOf } from './diagnostics/plugins.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/** 桌面没有内建斜杠命令；插件提供方的保留名由同一目录契约收集。 */
export const DESKTOP_BUILTIN_COMMANDS: readonly string[] = Object.freeze([]);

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

async function reservedNamesOf(host: ToposHost, workspaceId?: string): Promise<readonly string[]> {
  const selected = workspaceId ?? host.selectedWorkspaceId;
  const rows = await (
    await diagnosticRuntimeOf(host)
  ).catalog('reserved-command-names', selected == null ? {} : { workspaceId: selected });
  const names: string[] = [];
  for (const row of rows) {
    if (!Array.isArray(row.items) || row.items.some((item) => typeof item !== 'string')) {
      throw new HostError(
        'INVALID_COMMAND_RESERVATIONS',
        `插件 ${row.owner} 的命令保留名目录无效。请停用该插件后重试。`,
      );
    }
    names.push(...row.items);
  }
  return [...new Set(names)].sort();
}

/** 完整候选及冲突在服务端同一次快照生成，不依赖UI搜索词。 */
export async function listPluginCommands(
  host: ToposHost,
  workspaceId?: string,
): Promise<PluginCommandResolution & { readonly reservedNames: readonly string[] }> {
  const [contributions, reservedNames, disabled] = await Promise.all([
    kernelPluginCommandsOf(host),
    reservedNamesOf(host, workspaceId),
    readDisabledCapabilities(host.process.docs),
  ]);
  const capabilities = kernelPluginCapabilitiesOf(host);
  const enabled = capabilityEnabledSet({ env: host.env, disabled, plugins: capabilities });
  const active = contributions.filter((item) =>
    capabilities
      .filter((capability) => capability.pluginId === item.pluginId)
      .every((capability) => enabled.has(capability.contribution.id)),
  );
  return {
    ...resolvePluginCommands({
      builtins: DESKTOP_BUILTIN_COMMANDS,
      skills: reservedNames,
      sources: sourcesOf(active),
    }),
    reservedNames,
  };
}
