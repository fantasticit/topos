import type { UiAppearance, UiAppearanceSnapshot } from '@topos/ui-extension';
import type { AppAction, AppState } from './app-state.js';
import { skinFromImageFile } from './appearance.js';
import { NATIVE_STYLES } from './skin.js';
import { surfaceForAppearance } from './surface-for-appearance.js';

function snapshotOf(state: AppState): UiAppearanceSnapshot {
  return {
    surface: surfaceForAppearance(state.skin, state.scheme),
    scheme: state.scheme,
    font: state.font,
    typeSize: state.typeSize,
    theme: state.skin,
    themes: state.skins,
    nativeThemes: NATIVE_STYLES,
  };
}

export function createUiAppearance(
  initial: AppState,
  dispatch: (action: AppAction) => void,
): UiAppearance & { update(state: AppState): void } {
  let snapshot = snapshotOf(initial);
  const listeners = new Set<() => void>();
  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(state) {
      snapshot = snapshotOf(state);
      for (const listener of listeners) {
        listener();
      }
    },
    apply(change) {
      if (change.themes !== undefined) {
        dispatch({ type: 'skins', skins: change.themes });
      }
      if (change.font !== undefined || change.typeSize !== undefined) {
        dispatch({
          type: 'appearance',
          appearance: {
            ...(change.font === undefined ? {} : { font: change.font }),
            ...(change.typeSize === undefined ? {} : { typeSize: change.typeSize }),
          },
        });
      }
      if (change.theme !== undefined) {
        dispatch({ type: 'skin', skin: change.theme });
      }
      if (change.scheme !== undefined) {
        dispatch({ type: 'scheme', scheme: change.scheme });
      }
      if (change.forgetThemeId !== undefined) {
        dispatch({ type: 'forget-skin', id: change.forgetThemeId });
      }
    },
    importImage: (file) => skinFromImageFile(file, snapshot.scheme),
  };
}
