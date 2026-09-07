import { AUTOMATION_SURFACE } from '@topos/plugin-automation/browser';
import { WIKI_SURFACE } from '@topos/plugin-wiki/browser';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/** 编译期插件的桌面入口注册表；随能力清单启停，不与第三方脚本加载混用。 */
export const PLUGIN_SURFACES = [WIKI_SURFACE, AUTOMATION_SURFACE] as const;
export function activePluginSurfaces(capabilities: readonly CapabilityRow[]) {
  return PLUGIN_SURFACES.filter((surface) =>
    capabilities.some((item) => item.id === surface.capabilityId && item.enabled),
  );
}
