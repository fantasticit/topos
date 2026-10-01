import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { appearanceSkinOf } from '@/features/preferences/data/index.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import { nativeSkinOf } from '@/shared/theme/skin.js';

type Dispatch = (action: AppAction) => void;

function appearancePatchOf(value: Readonly<Record<string, unknown>>): AppAction[] {
  const actions: AppAction[] = [];
  const motion: Appearance['motion'] | undefined =
    value.motion === 'system' || value.motion === 'reduce' ? value.motion : undefined;
  if (value.scheme === 'light' || value.scheme === 'dark') {
    actions.push({ type: 'scheme', scheme: value.scheme });
  }
  const patch: Partial<Appearance> = {
    ...(typeof value.font === 'string' ? { font: value.font } : {}),
    ...(typeof value.typeSize === 'number' && Number.isFinite(value.typeSize)
      ? { typeSize: value.typeSize }
      : {}),
    ...(typeof value.monoFont === 'string' ? { monoFont: value.monoFont } : {}),
    ...(typeof value.codeSize === 'number' && Number.isFinite(value.codeSize)
      ? { codeSize: value.codeSize }
      : {}),
    ...(motion === undefined ? {} : { motion }),
    ...(typeof value.fontSmoothing === 'boolean' ? { fontSmoothing: value.fontSmoothing } : {}),
  };
  if (Object.keys(patch).length > 0) {
    actions.push({ type: 'appearance', appearance: patch });
  }
  return actions;
}

function selectedSkin(state: AppState, value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }
  return state.skins.find((skin) => skin.id === value) ?? nativeSkinOf(value);
}

/** 把 App 自有外观引擎收口成插件 surface 可用的通用、结构化能力。 */
export function appearanceSurfacePortOf(state: AppState, dispatch: Dispatch) {
  return Object.freeze({
    tokens: () => ({
      appearance: {
        scheme: state.scheme,
        font: state.font,
        typeSize: state.typeSize,
        monoFont: state.monoFont,
        codeSize: state.codeSize,
        motion: state.motion,
        fontSmoothing: state.fontSmoothing,
        themeId: state.skin.id,
      },
      themePacks: state.skins,
    }),
    installThemePack: (pack: Readonly<Record<string, unknown>>) => {
      const skin = appearanceSkinOf(pack);
      if (skin === undefined) {
        return Promise.reject(new Error('主题包不符合外观能力契约。'));
      }
      dispatch({ type: 'skin', skin });
      return Promise.resolve({ accepted: true, themeId: skin.id });
    },
    applyTheme: (appearance: Readonly<Record<string, unknown>>) => {
      const skin = selectedSkin(state, appearance.themeId);
      for (const action of appearancePatchOf(appearance)) {
        dispatch(action);
      }
      if (skin !== undefined) {
        dispatch({ type: 'skin', skin });
      }
      return Promise.resolve({ accepted: true });
    },
  });
}
