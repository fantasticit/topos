/**
 * 插件界面的外观请求（`appearance.*`）：原样交给组合根给的外观端口，平台不解释主题包内容。
 * 从 `PluginSurfaceHost.tsx` 分出来是行数逼的。
 */
import type { SurfacePlatformRequest } from '@topos/plugin-contract';
import { useEffect, useRef } from 'react';

/** 外观端口随 App 状态更新；只在外观快照真变时通知已经连接的 iframe。 */
export function useAppearancePush(appearance: AppearancePlatformPort | undefined) {
  const push = useRef<(() => void) | undefined>(undefined);
  const last = useRef<string | undefined>(undefined);
  const previous = useRef(appearance);
  useEffect(() => {
    if (appearance === previous.current) {
      return;
    }
    previous.current = appearance;
    if (appearance === undefined) {
      return;
    }
    let current = true;
    void Promise.resolve()
      .then(() => appearance.tokens())
      .then((value) => {
        if (!current) {
          return;
        }
        const key = JSON.stringify((value as { appearance?: unknown } | null)?.appearance ?? null);
        if (key !== last.current) {
          last.current = key;
          push.current?.();
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [appearance]);
  return push;
}

export interface AppearancePlatformPort {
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
