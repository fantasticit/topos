import { reduceApp, type AppAction, type AppState } from '@/app/composition/app-state.js';
import { appearanceSnapshotOf } from '@/app/composition/use-workspace-appearance.js';
import { appearanceSkinOf } from '@/features/preferences/data/index.js';
import type { PreferenceService } from '@/features/preferences/model/index.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import { NATIVE_STYLES, nativeSkinOf } from '@/shared/theme/skin.js';
import type { SchemePreference } from '@/shared/theme/scheme-preference.js';
import type { ColorScheme } from '@/shared/theme/theme.js';
import { readDockState, selectDockIcon } from '@/platform/desktop/native-settings.js';

type Dispatch = (action: AppAction) => void;
type Paint = (appearance: Appearance, scheme: ColorScheme, preference: SchemePreference) => void;
type Persist = PreferenceService['pushAppearance'];
type ActionPlan = (state: AppState) => readonly AppAction[];
type CommitQueue = (
  getState: () => AppState,
  plan: ActionPlan,
  persist: Persist,
  dispatch: Dispatch,
) => Promise<void>;
let nextAppearanceCommitId = 0;

/** 一个 surface 的外观写入按用户提交顺序执行，失败不阻断后续重试。 */
export function appearanceCommitQueueOf(): CommitQueue {
  let tail = Promise.resolve();
  let committedActions: AppAction[] = [];
  let lastCommitId: number | undefined;
  return (getState, plan, persist, dispatch) => {
    const current = tail.then(async () => {
      const actual = getState();
      const caughtUp = lastCommitId !== undefined && actual.appearanceCommitId === lastCommitId;
      if (caughtUp) {
        committedActions = [];
      }
      const base = caughtUp ? actual : committedActions.reduce(reduceApp, actual);
      const actions = plan(base);
      await persistActions(base, actions, persist, dispatch);
      if (actions.length > 0) {
        lastCommitId = ++nextAppearanceCommitId;
        dispatch({ type: 'appearance-commit', id: lastCommitId });
        committedActions.push(...actions);
      }
    });
    tail = current.catch(() => undefined);
    return current;
  };
}

async function persistActions(
  state: AppState,
  actions: readonly AppAction[],
  persist: Persist,
  dispatch: Dispatch,
): Promise<AppState> {
  if (actions.length === 0) {
    return state;
  }
  const next = actions.reduce(reduceApp, state);
  await persist(appearanceSnapshotOf(next));
  for (const action of actions) {
    dispatch(action);
  }
  return next;
}

function appearancePatchOf(value: Readonly<Record<string, unknown>>): AppAction[] {
  const actions: AppAction[] = [];
  const motion: Appearance['motion'] | undefined =
    value.motion === 'system' || value.motion === 'reduce' ? value.motion : undefined;
  if (value.scheme === 'light' || value.scheme === 'dark') {
    if (value.schemePreference !== 'system') {
      actions.push({ type: 'scheme', scheme: value.scheme });
    }
  }
  if (
    value.schemePreference === 'light' ||
    value.schemePreference === 'dark' ||
    value.schemePreference === 'system'
  ) {
    actions.push({ type: 'scheme-preference', preference: value.schemePreference });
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
    ...(typeof value.reduceTransparency === 'boolean'
      ? { reduceTransparency: value.reduceTransparency }
      : {}),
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

function appearanceOf(state: AppState, skin = state.skin): Appearance {
  return {
    font: state.font,
    typeSize: state.typeSize,
    monoFont: state.monoFont,
    codeSize: state.codeSize,
    motion: state.motion,
    fontSmoothing: state.fontSmoothing,
    reduceTransparency: state.reduceTransparency,
    skin,
  };
}

function paintDocument(
  appearance: Appearance,
  scheme: ColorScheme,
  preference: SchemePreference,
): void {
  applyAppearance(document.documentElement, appearance, scheme, preference);
}

function nativeMaterialAvailable(): Promise<boolean> {
  if (typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const root = document.documentElement;
  if (root.dataset.translucency !== 'pending') {
    return Promise.resolve(root.dataset.translucency === 'native');
  }
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (root.dataset.translucency === 'pending') {
        return;
      }
      observer.disconnect();
      resolve(root.dataset.translucency === 'native');
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-translucency'] });
  });
}

/** 把 App 自有外观引擎收口成插件 surface 可用的通用、结构化能力。 */
export function appearanceSurfacePortOf(
  state: AppState,
  dispatch: Dispatch,
  persist: Persist,
  paint: Paint = paintDocument,
  queue: CommitQueue = appearanceCommitQueueOf(),
  getState: () => AppState = () => state,
) {
  return Object.freeze({
    dockState: readDockState,
    selectDockIcon,
    tokens: async () => {
      const translucencyAvailable = await nativeMaterialAvailable();
      const current = getState();
      return {
        translucencyAvailable,
        appearance: {
          scheme: current.scheme,
          schemePreference: current.schemePreference ?? current.scheme,
          font: current.font,
          typeSize: current.typeSize,
          monoFont: current.monoFont,
          codeSize: current.codeSize,
          motion: current.motion,
          fontSmoothing: current.fontSmoothing,
          reduceTransparency: current.reduceTransparency,
          themeId: current.skin.id,
        },
        themePacks: [
          ...NATIVE_STYLES.filter((style) => !current.skins.some((skin) => skin.id === style.id)),
          ...current.skins,
        ],
      };
    },
    installThemePack: async (pack: Readonly<Record<string, unknown>>) => {
      const skin = appearanceSkinOf(pack);
      if (skin === undefined) {
        throw new Error('主题包不符合外观能力契约。');
      }
      await queue(
        getState,
        (base) => [
          { type: 'skin', skin },
          { type: 'scheme-preference', preference: base.schemePreference ?? base.scheme },
        ],
        persist,
        dispatch,
      );
      return { accepted: true, themeId: skin.id };
    },
    applyTheme: async (appearance: Readonly<Record<string, unknown>>) => {
      await queue(
        getState,
        (base) => {
          const skin = selectedSkin(base, appearance.themeId);
          const patch = appearancePatchOf(appearance);
          return [
            ...(skin === undefined ? [] : [{ type: 'skin' as const, skin }]),
            ...(skin !== undefined &&
            !patch.some((action) => action.type === 'scheme' || action.type === 'scheme-preference')
              ? [
                  {
                    type: 'scheme-preference' as const,
                    preference: base.schemePreference ?? base.scheme,
                  },
                ]
              : []),
            ...patch,
          ];
        },
        persist,
        dispatch,
      );
      return { accepted: true };
    },
    previewThemePack: (pack: Readonly<Record<string, unknown>>) => {
      const skin = appearanceSkinOf(pack);
      if (skin === undefined) {
        return Promise.reject(new Error('主题包不符合外观能力契约。'));
      }
      const current = getState();
      paint(
        appearanceOf(current, skin),
        current.scheme,
        current.schemePreference ?? current.scheme,
      );
      return Promise.resolve({ accepted: true });
    },
    clearPreview: () => {
      const current = getState();
      paint(appearanceOf(current), current.scheme, current.schemePreference ?? current.scheme);
      return Promise.resolve({ accepted: true });
    },
  });
}
