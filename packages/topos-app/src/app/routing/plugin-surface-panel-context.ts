/**
 * 插件面板的打开口（design §23.15 v2 修订·裁决 ⑦）：组合根在会话页提供，任何一块插件界面都经它
 * 打开**自己插件**的面板；没人提供（例如独立页面）即打不开。
 */
import { createContext, useContext } from 'react';

import type { SurfacePanelOpener } from './plugin-surface-hosting.js';

export const SurfacePanelContext = createContext<SurfacePanelOpener | undefined>(undefined);

export function useSurfacePanelOpener(): SurfacePanelOpener | undefined {
  return useContext(SurfacePanelContext);
}

/**
 * 会话页里的插件界面跳到**本插件自己**的页面（route 槽）：按调用方插件给出它自己的那几个页面句柄，
 * 别家的页面不在里面。
 */
export type SurfaceOwnRoutes = (
  pluginId: string,
) => { readonly targets: Readonly<Record<string, string>>; open(handle: string): void } | undefined;

export const SurfaceOwnRoutesContext = createContext<SurfaceOwnRoutes | undefined>(undefined);

export function useSurfaceOwnRoutes(): SurfaceOwnRoutes | undefined {
  return useContext(SurfaceOwnRoutesContext);
}
