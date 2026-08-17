import { DEFAULT_APPEARANCE, type Appearance } from './appearance.js';
import { NATIVE_SKIN, nativeSkinOf, type SkinManifest } from './skin.js';
import type { MainRoute } from './nav.js';
import {
  withoutRequest,
  type PendingRequest,
  type RequestOutcomeEntry,
} from './pending-request.js';

export interface UiSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly phase: 'idle' | 'running' | 'queued' | 'needs-input' | 'error';
  readonly pendingRequests: readonly PendingRequest[];
  /** 每一问的落点。**两种形态**：老的裸状态串与带答案值的对象，读时走归一。 */
  readonly requestOutcomes?: Readonly<Record<string, RequestOutcomeEntry>>;
  readonly preview?: string | undefined;
}

export interface AppState {
  readonly currentSessionId: string | null;
  readonly overlay: 'none' | 'settings';
  readonly route: MainRoute;
  readonly scheme: 'light' | 'dark';
  readonly font: Appearance['font'];
  readonly typeSize: Appearance['typeSize'];
  readonly skin: SkinManifest;
  readonly skins: readonly SkinManifest[];
  readonly sessions: readonly UiSession[];
  readonly sandboxMode: 'read-only' | 'workspace-write';
  readonly workspaceId: string;
  readonly sidebarCollapsed: boolean;
}

export function initialState(): AppState {
  return {
    currentSessionId: null,
    overlay: 'none',
    route: 'launchpad',
    scheme: 'light',
    font: DEFAULT_APPEARANCE.font,
    typeSize: DEFAULT_APPEARANCE.typeSize,
    skin: NATIVE_SKIN,
    skins: [],
    sessions: [],
    sandboxMode: 'workspace-write',
    workspaceId: '',
    sidebarCollapsed: false,
  };
}

export type AppAction =
  | { readonly type: 'open-settings' }
  | { readonly type: 'close-settings' }
  | { readonly type: 'select-session'; readonly sessionId: string }
  | { readonly type: 'route'; readonly route: AppState['route'] }
  | { readonly type: 'scheme'; readonly scheme: AppState['scheme'] }
  | { readonly type: 'appearance'; readonly appearance: Partial<Appearance> }
  | { readonly type: 'skin'; readonly skin: SkinManifest }
  | { readonly type: 'forget-skin'; readonly id: string }
  | {
      readonly type: 'hydrate-appearance';
      readonly skins: readonly SkinManifest[];
      readonly appearance?: {
        readonly scheme?: AppState['scheme'];
        readonly font?: string;
        readonly typeSize?: number;
        readonly skinId?: string;
      };
    }
  | { readonly type: 'sessions'; readonly sessions: readonly UiSession[] }
  | { readonly type: 'sandbox'; readonly sandboxMode: AppState['sandboxMode'] }
  | { readonly type: 'workspace'; readonly workspaceId: string }
  | { readonly type: 'begin'; readonly sessionId: string; readonly workspaceId: string }
  | { readonly type: 'answer'; readonly requestId: string }
  | { readonly type: 'sidebar'; readonly collapsed: boolean };

export function reduceApp(state: AppState, action: AppAction): AppState {
  if (action.type === 'open-settings') {
    return { ...state, overlay: 'settings' };
  }
  if (action.type === 'close-settings') {
    return { ...state, overlay: 'none' };
  }
  if (action.type === 'select-session') {
    return { ...state, currentSessionId: action.sessionId, route: 'transcript' };
  }
  if (action.type === 'begin') {
    return {
      ...state,
      currentSessionId: action.sessionId,
      workspaceId: action.workspaceId,
      route: 'launchpad',
    };
  }
  if (action.type === 'route') {
    return { ...state, route: action.route };
  }
  if (action.type === 'scheme') {
    return { ...state, scheme: action.scheme };
  }
  if (action.type === 'appearance') {
    return patchAppearance(state, action.appearance);
  }
  if (action.type === 'skin') {
    return selectSkin(state, action.skin);
  }
  if (action.type === 'forget-skin') {
    return forgetSkin(state, action.id);
  }
  if (action.type === 'hydrate-appearance') {
    return hydrateAppearance(state, action);
  }
  if (action.type === 'sessions') {
    return { ...state, sessions: action.sessions };
  }
  if (action.type === 'sandbox') {
    return { ...state, sandboxMode: action.sandboxMode };
  }
  if (action.type === 'workspace') {
    return { ...state, workspaceId: action.workspaceId };
  }
  if (action.type === 'sidebar') {
    return { ...state, sidebarCollapsed: action.collapsed };
  }
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.sessionId === state.currentSessionId
        ? {
            ...session,
            pendingRequests: withoutRequest(session.pendingRequests, action.requestId),
          }
        : session,
    ),
  };
}

function patchAppearance(state: AppState, appearance: Partial<Appearance>): AppState {
  return {
    ...state,
    ...(appearance.font === undefined ? {} : { font: appearance.font }),
    ...(appearance.typeSize === undefined ? {} : { typeSize: appearance.typeSize }),
    ...(appearance.skin === undefined ? {} : { skin: appearance.skin }),
  };
}

function selectSkin(state: AppState, skin: SkinManifest): AppState {
  const skins =
    skin.origin === 'user'
      ? [skin, ...state.skins.filter((entry) => entry.id !== skin.id)]
      : state.skins;
  return {
    ...state,
    skin,
    skins,
    scheme: skin.origin === 'native' ? state.scheme : skin.appearance,
  };
}

function hydrateAppearance(
  state: AppState,
  action: Extract<AppAction, { type: 'hydrate-appearance' }>,
): AppState {
  const appearance = action.appearance ?? {};
  const skin =
    state.skin.origin === 'user'
      ? state.skin
      : (action.skins.find((entry) => entry.id === appearance.skinId) ??
        nativeSkinOf(appearance.skinId ?? '') ??
        (appearance.skinId === undefined ? NATIVE_SKIN : state.skin));
  return {
    ...state,
    skins: mergeSkins(action.skins, state.skin),
    skin,
    scheme: appearance.scheme ?? state.scheme,
    font: appearance.font ?? state.font,
    typeSize: appearance.typeSize ?? state.typeSize,
  };
}

function mergeSkins(
  loaded: readonly SkinManifest[],
  current: SkinManifest,
): readonly SkinManifest[] {
  if (current.origin !== 'user' || loaded.some((entry) => entry.id === current.id)) {
    return loaded;
  }
  return [current, ...loaded];
}

function forgetSkin(state: AppState, id: string): AppState {
  const skins = state.skins.filter((entry) => entry.id !== id);
  if (state.skin.id !== id) {
    return { ...state, skins };
  }
  return { ...state, skins, skin: NATIVE_SKIN };
}

export interface LaunchpadAsset {
  readonly kind: 'expert' | 'skill';
  readonly id: string;
  readonly workspaceId: string;
  readonly summary?: string;
}

export function launchpadEntries(
  assets: readonly LaunchpadAsset[],
  workspaceId: string,
): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.workspaceId === workspaceId);
}

export function listedSkills(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'skill');
}

export function listedExperts(assets: readonly LaunchpadAsset[]): readonly LaunchpadAsset[] {
  return assets.filter((asset) => asset.kind === 'expert');
}

export function matchingSkills(
  skills: readonly LaunchpadAsset[],
  query: string,
): readonly LaunchpadAsset[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return skills;
  }
  return skills.filter((skill) => {
    const haystack = `${skill.id} ${skill.summary ?? ''}`.toLowerCase();
    return haystack.includes(needle);
  });
}
