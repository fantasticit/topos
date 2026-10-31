import type { PluginCatalogRow, PluginCatalogSurface } from '@/features/capabilities/data/index.js';

/*
 * 插件界面的身份与统一键（design「组件」第 2 条）。只认 manifest 与目录，不认识具体插件。
 * 保留层（`surface-retention.tsx`）与常驻挂载点（输入框扩展、全局反馈、检视分区）共用这一份。
 */

type DigestRow = Pick<PluginCatalogRow, 'id' | 'digest'>;

/** 所属插件此刻的包摘要；键里带它，插件升级后旧界面卸下、按新摘要重开。 */
export function digestOf(catalog: readonly DigestRow[], pluginId: string): string {
  return catalog.find((plugin) => plugin.id === pluginId)?.digest ?? '';
}

/** 统一键的身份一半：作用域、槽位、插件、界面、包摘要。 */
export function surfaceIdentity(
  scope: string,
  surface: PluginCatalogSurface,
  catalog: readonly DigestRow[],
): string {
  return JSON.stringify([
    scope,
    surface.slot,
    surface.pluginId,
    surface.id,
    digestOf(catalog, surface.pluginId),
  ]);
}

/** 统一键：身份 + 上下文（工作区、会话）。 */
export function surfaceKey(identity: string, workspaceId?: string, contextKey?: string): string {
  return JSON.stringify([identity, workspaceId ?? null, contextKey ?? null]);
}
