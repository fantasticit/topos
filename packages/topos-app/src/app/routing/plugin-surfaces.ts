import { registerCapabilityLabels } from '@/features/capabilities/model/index.js';
import { AUTOMATION_SURFACE } from '@topos/plugin-automation/browser';
import { AGENT_COLLABORATION_SURFACE } from '@topos/plugin-team/browser';
import { WIKI_SURFACE } from '@topos/plugin-wiki/browser';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { lazySurface } from './lazy-surface.js';

/**
 * 编译期插件的桌面入口注册表；随能力清单启停，不与第三方脚本加载混用。
 *
 * **元数据取各插件的 `browser` 出口（纯常量），页面组件用到时才加载**（`lazy-surface.tsx`）。
 * 元数据与插件入口里那份逐项一致，由 `plugin-surfaces-lazy.test.tsx` 钉住。
 */
export const PLUGIN_SURFACES = [
  lazySurface(AGENT_COLLABORATION_SURFACE, async () => {
    const entry = await import('@topos/plugin-team/surface/entry.js');
    return entry.agentCollaborationSurface.Component;
  }),
  lazySurface(WIKI_SURFACE, async () => {
    const entry = await import('@topos/plugin-wiki/surface/entry.js');
    return entry.wikiSurface.Component;
  }),
  lazySurface(AUTOMATION_SURFACE, async () => {
    const entry = await import('@topos/plugin-automation/surface/entry.js');
    return entry.automationSurface.Component;
  }),
] as const;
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
