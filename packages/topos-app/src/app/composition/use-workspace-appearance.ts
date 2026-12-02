import { illustratedSurface } from '@topos/ui/illustrated/surface.js';
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { systemScheme } from '@/shared/theme/scheme-preference.js';
import type { AppState } from './app-state.js';
import { useAppearanceSync } from '@/features/preferences/application/index.js';
import type { PreferenceAction, PreferenceService } from '@/features/preferences/model/index.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import { isIllustratedSkin, surfaceFromSkin, usesDefaultPalette } from '@/shared/theme/skin.js';
import { surfaceOf, type ColorScheme } from '@/shared/theme/theme.js';

/**
 * 从界面状态里摘出**外观那一整份**（含 `scheme`）。
 *
 * 两个调用点：落地到根元素（本文件）与推给宿主记住（`AppWorkspace.tsx`）。
 * 各写一遍的下场是新增一格时只改一处——屏幕上变了、盘上没记住，或者反过来。
 *
 * 返回类型**不写 `AppearanceSnapshot`**：那个名字住在 `features/preferences/model` 里，
 * 而这一层够不着别的功能模块的私有文件（`module-boundaries` 那条门禁拦着）。
 * 结构完全一样，写成 `Appearance & { scheme }` 即可，两边仍然对得上。
 */
export function appearanceSnapshotOf(state: AppState): Appearance & {
  readonly scheme: ColorScheme;
  readonly schemePreference?: 'light' | 'dark' | 'system' | undefined;
} {
  return {
    scheme: state.scheme,
    schemePreference: state.schemePreference,
    font: state.font,
    typeSize: state.typeSize,
    skin: state.skin,
    monoFont: state.monoFont,
    codeSize: state.codeSize,
    motion: state.motion,
    fontSmoothing: state.fontSmoothing,
    reduceTransparency: state.reduceTransparency,
  };
}

export function useAppearanceReady(
  service: PreferenceService | undefined,
  state: AppState,
  dispatch: (action: PreferenceAction) => void,
  onError?: (error: unknown) => void,
): boolean {
  return useAppearanceSync(service, appearanceSnapshotOf(state), dispatch, onError);
}

export function useWorkspaceAppearance(
  state: AppState,
  dispatch?: (action: PreferenceAction) => void,
) {
  useEffect(() => {
    if (dispatch === undefined || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => dispatch({ type: 'system-scheme', scheme: systemScheme() });
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, [dispatch]);
  /*
   * **依赖逐格列**，不是列 `state`。`applyAppearance` 会重写一整套自定义属性，
   * 而 `state` 每来一帧消息就是一个新对象——列 `state` 等于每次打字都重刷一遍主题。
   */
  const {
    scheme,
    font,
    typeSize,
    skin,
    monoFont,
    codeSize,
    motion,
    fontSmoothing,
    reduceTransparency,
  } = state;
  useLayoutEffect(() => {
    const root = document.documentElement;
    applyAppearance(
      root,
      { font, typeSize, skin, monoFont, codeSize, motion, fontSmoothing, reduceTransparency },
      scheme,
      state.schemePreference ?? scheme,
    );
  }, [
    scheme,
    state.schemePreference,
    font,
    typeSize,
    skin,
    monoFont,
    codeSize,
    motion,
    fontSmoothing,
    reduceTransparency,
  ]);
  const wallpaper = useSyncExternalStore(
    subscribeWallpaper,
    effectiveWallpaper,
    effectiveWallpaper,
  );
  /*
   * **记住，别每次渲染现算。** 它会一路进到 antd 的 `ConfigProvider`（`AppProviders`），
   * 身份一变全应用的 antd 组件就全部重渲——而根组件每收一帧就渲染一次。
   */
  const surface = useMemo(() => {
    if (isIllustratedSkin(skin)) {
      return illustratedSurface(scheme);
    }
    return usesDefaultPalette(skin, scheme)
      ? surfaceOf(scheme)
      : surfaceFromSkin(skin.colors, scheme);
  }, [skin, scheme]);
  return { wallpaper, surface };
}

function effectiveWallpaper() {
  return document.documentElement.dataset.bgImage === 'on';
}
function subscribeWallpaper(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-bg-image'],
  });
  return () => observer.disconnect();
}
