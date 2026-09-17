import { registerCapabilityLabels } from '@/features/capabilities/model/index.js';
import { automationSurface } from '@topos/plugin-automation/surface/entry.js';
import { wikiSurface } from '@topos/plugin-wiki/surface/entry.js';
import { agentCollaborationSurface } from '@topos/plugin-team/surface/entry.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/** 编译期插件的桌面入口注册表；随能力清单启停，不与第三方脚本加载混用。 */
export const PLUGIN_SURFACES = [agentCollaborationSurface, wikiSurface, automationSurface] as const;
registerCapabilityLabels(PLUGIN_SURFACES);
export function activePluginSurfaces(capabilities: readonly CapabilityRow[]) {
  return PLUGIN_SURFACES.filter((surface) =>
    capabilities.some((item) => item.id === surface.capabilityId && item.enabled),
  );
}

export function pluginSurfaceLayout(route: string): 'page' | 'workbench' {
  return PLUGIN_SURFACES.find((surface) => surface.id === route)?.layout ?? 'page';
}

/**
 * 这一屏要不要贴边（宿主不出左右页边距，页面自己出内边距）。
 *
 * **判据在插件那一侧**：哪一屏自带分栏、自带分隔线，只有它自己知道；宿主认得的
 * 只是"这一格声明了没有"。
 */
export function pluginSurfaceFlush(route: string): boolean {
  return PLUGIN_SURFACES.find((surface) => surface.id === route)?.flush === true;
}
