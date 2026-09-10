import { useEffect } from 'react';
import type { AppState } from './app-state.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import { NATIVE_SKIN, skinColorsForScheme, surfaceFromSkin } from '@/shared/theme/skin.js';
import { surfaceOf } from '@/shared/theme/theme.js';

export function useWorkspaceAppearance(state: AppState) {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.scheme = state.scheme;
    applyAppearance(
      root,
      { font: state.font, typeSize: state.typeSize, skin: state.skin },
      state.scheme,
    );
  }, [state.scheme, state.font, state.typeSize, state.skin]);
  const wallpaper = state.skin.origin === 'user' && Boolean(state.skin.hero);
  const surface =
    state.skin.origin === 'native' && state.skin.id === NATIVE_SKIN.id
      ? surfaceOf(state.scheme)
      : surfaceFromSkin(skinColorsForScheme(state.skin, state.scheme), state.scheme);
  return { wallpaper, surface };
}
