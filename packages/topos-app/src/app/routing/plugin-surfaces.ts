import { AGENT_COLLABORATION_SURFACE } from '@topos/plugin-team/browser';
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
] as const;
