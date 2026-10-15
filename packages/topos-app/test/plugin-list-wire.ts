import { capabilityRowsOf } from '@/features/capabilities/data/capability-commands.js';

/**
 * 用例里按「一行一个开关」写的扁平夹具 → `plugin.list` 线上形状（目录行 + `enablement` 栏）。
 *
 * 扁平夹具的 `id` 是能力键、`packageName` 是插件 id、`blockedBy` 是能力键；线上 `blockedBy`
 * 是插件 id，这里按同表换算，让夹具读起来仍是用户看到的那张表。
 */
export function pluginListWireOf(value: unknown): unknown[] {
  const rows = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
  const pluginIdOf = new Map(
    rows.map((row) => [row.id, typeof row.packageName === 'string' ? row.packageName : row.id]),
  );
  return rows.map((row) => {
    if (typeof row !== 'object' || row === null) {
      return row;
    }
    const { id, packageName, title, description, icon, blockedBy, ...enablement } = row;
    return {
      id: typeof packageName === 'string' ? packageName : `@fixture/${String(id)}`,
      capability: {
        ...(id === undefined ? {} : { key: id }),
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(icon === undefined ? {} : { icon }),
      },
      enablement: {
        ...enablement,
        ...(blockedBy === undefined ? {} : { blockedBy: pluginIdOf.get(blockedBy) ?? blockedBy }),
      },
    };
  });
}

/** 扁平夹具直接解析成界面行。 */
export function flatCapabilityRowsOf(value: unknown) {
  return capabilityRowsOf(pluginListWireOf(value));
}
