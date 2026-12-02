import { ASK_TOOL_NAME } from '@topos/core';
import type { ToposHost } from './host.js';
import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { listBuiltinTools } from './builtin-tools.js';
/** 核心工具逐项呈现，活动贡献按发行名称分组；不暴露工具内部标识作为名称。 */
export async function sessionToolCatalog(host: ToposHost, workspaceId: string) {
  const catalog = await listBuiltinTools(host, workspaceId);
  const enabled = await enabledPluginIdsOf(host);
  const builtin = catalog.items.map((one) => {
    const reason = !one.requestedEnabled
      ? '全局设置中已关闭，请先在全局启用。'
      : (catalog.commandUnavailableReason ?? '当前环境无法提供此工具。');
    return {
      id: one.key,
      name: one.title,
      available: one.effectiveEnabled,
      toolNames: [one.key],
      unavailableReason: one.effectiveEnabled ? undefined : reason,
    };
  });
  const groups = new Map<
    string,
    {
      id: string;
      name: string;
      available: boolean;
      toolNames: string[];
      unavailableReason?: string | undefined;
    }
  >();
  for (const record of host.pluginContributions?.list('tool') ?? []) {
    const registry = host.pluginContributions!;
    if (registry.generationState(record.plugin) !== 'active' || !enabled.has(record.plugin.id)) {
      continue;
    }
    const manifest = registry.manifestOf(record.plugin);
    if (!manifest) {
      continue;
    }
    const group = groups.get(record.plugin.id) ?? {
      id: record.plugin.id,
      name: manifest.capability.title,
      available: true,
      toolNames: [],
    };
    if (!group.toolNames.includes(record.id)) {
      group.toolNames.push(record.id);
    }
    groups.set(record.plugin.id, group);
  }
  for (const entry of pluginCatalogOf(host)) {
    const names = entry.manifest.declares.tools.map((one) =>
      typeof one === 'string' ? one : one.id,
    );
    if (names.length && !groups.has(entry.manifest.id)) {
      groups.set(entry.manifest.id, {
        id: entry.manifest.id,
        name: entry.manifest.capability.title,
        toolNames: names,
        available: false,
        unavailableReason: enabled.has(entry.manifest.id)
          ? '当前环境未提供此能力，请检查全局插件配置。'
          : '全局插件未启用或当前不可用，请先检查全局设置。',
      });
    }
  }
  // 宿主每次运行均提供交互通道；目录须包含它，避免编辑其他项时意外丢失提问工具。
  const interaction = {
    id: ASK_TOOL_NAME,
    name: '向用户提问',
    available: true,
    toolNames: [ASK_TOOL_NAME],
  };
  return [...builtin, interaction, ...groups.values()];
}
