/**
 * 活动面板与插件转录卡要的那一半目录信息（U6 / U7，design §23.9）：插件之间的依赖图、
 * 此刻停用了哪些、插件叫什么。App 只按目录声明回答，不认识任何插件 id 的语义。
 */
import type { DockPlugins } from '@/features/conversation/model/index.js';
import type { DockPluginInfo } from '@/features/conversation/index.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';

/** 活动可见的插件状态：其余一律视为不在场（停用、失败、不兼容…）。 */
function live(row: PluginCatalogRow): boolean {
  return row.state === 'active' || row.state === 'degraded';
}

/** `dependent` 是否经声明依赖（传递地）够得到 `dependency`。环与自依赖不算。 */
export function dependsOnIn(
  catalog: readonly PluginCatalogRow[],
): (dependent: string, dependency: string) => boolean {
  const edges = new Map(catalog.map((row) => [row.id, row.dependencies ?? []]));
  return (dependent, dependency) => {
    if (dependent === dependency) {
      return false;
    }
    const seen = new Set<string>([dependent]);
    const pending = [...(edges.get(dependent) ?? [])];
    while (pending.length > 0) {
      const next = pending.pop() ?? '';
      if (next === dependency) {
        return true;
      }
      if (!seen.has(next)) {
        seen.add(next);
        pending.push(...(edges.get(next) ?? []));
      }
    }
    return false;
  };
}

/** 目录里有、但此刻不在场的插件。宿主没接目录（空表）时一个都没有。 */
export function disabledOwnersOf(catalog: readonly PluginCatalogRow[]): ReadonlySet<string> {
  return new Set(catalog.filter((row) => !live(row)).map((row) => row.id));
}

export function dockPluginInfoOf(
  catalog: readonly PluginCatalogRow[],
  onManage?: () => void,
): DockPluginInfo {
  const disabled = disabledOwnersOf(catalog);
  const titles = new Map(catalog.map((row) => [row.id, row.capability.title]));
  const dock: DockPlugins = {
    dependsOn: dependsOnIn(catalog),
    disabled: (owner) => disabled.has(owner),
  };
  return {
    dock,
    titleOf: (owner) => titles.get(owner) ?? '插件',
    ...(onManage === undefined ? {} : { onManage }),
  };
}
