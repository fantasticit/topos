/**
 * 插件界面的外观请求（`appearance.*`）：原样交给组合根给的外观端口，平台不解释主题包内容。
 * 从 `PluginSurfaceHost.tsx` 分出来是行数逼的。
 */
import type { SurfacePlatformRequest, DockIconState } from '@topos/plugin-contract';

export interface AppearancePlatformPort {
  dockState?(): DockIconState | Promise<DockIconState>;
  selectDockIcon?(assetId: string): unknown | Promise<unknown>;
  tokens(): unknown | Promise<unknown>;
  installThemePack(pack: Readonly<Record<string, unknown>>): unknown | Promise<unknown>;
  applyTheme(appearance: Readonly<Record<string, unknown>>): unknown | Promise<unknown>;
  previewThemePack(pack: Readonly<Record<string, unknown>>): unknown | Promise<unknown>;
  clearPreview(): unknown | Promise<unknown>;
}

type AppearanceSurfaceRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: `appearance.${string}` }
>;

export function performAppearanceRequest(
  appearance: AppearancePlatformPort | undefined,
  request: AppearanceSurfaceRequest,
): Promise<unknown> {
  if (appearance === undefined) {
    return Promise.reject(new Error('外观能力当前不可用。'));
  }
  if (request.capability === 'appearance.dockState') {
    return appearance.dockState
      ? Promise.resolve(appearance.dockState())
      : Promise.reject(new Error('当前环境未提供桌面图标能力。'));
  }
  if (request.capability === 'appearance.selectDockIcon') {
    return appearance.selectDockIcon
      ? Promise.resolve(appearance.selectDockIcon(request.input.assetId))
      : Promise.reject(new Error('当前环境未提供桌面图标能力。'));
  }
  if (request.capability === 'appearance.tokens') {
    return Promise.resolve(appearance.tokens());
  }
  if (request.capability === 'appearance.installThemePack') {
    return Promise.resolve(appearance.installThemePack(request.input.pack));
  }
  if (request.capability === 'appearance.applyTheme') {
    return Promise.resolve(appearance.applyTheme(request.input.appearance));
  }
  if (request.capability === 'appearance.previewThemePack') {
    return Promise.resolve(appearance.previewThemePack(request.input.pack));
  }
  return Promise.resolve(appearance.clearPreview());
}
