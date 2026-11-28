import type { ToposHost } from './host.js';
import { listBuiltinTools } from './builtin-tools.js';
/** 核心工具逐项呈现，活动贡献按发行名称分组；不暴露工具内部标识作为名称。 */
export async function sessionToolCatalog(host: ToposHost, workspaceId: string) {
  const builtin = (await listBuiltinTools(host, workspaceId)).items.map((one) => ({
    id: one.key,
    name: one.title,
    available: one.effectiveEnabled,
    toolNames: [one.key],
  }));
  const groups = new Map<
    string,
    { id: string; name: string; available: boolean; toolNames: string[] }
  >();
  for (const record of host.pluginContributions?.list('tool') ?? []) {
    const registry = host.pluginContributions!;
    if (registry.generationState(record.plugin) !== 'active') {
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
  return [...builtin, ...groups.values()];
}
