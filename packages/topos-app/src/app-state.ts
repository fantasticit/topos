import type { MainRoute } from './nav.js';
import {
  withoutRequest,
  type PendingRequest,
  type RequestOutcomeStatus,
} from './pending-request.js';

export interface UiSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly phase: 'idle' | 'running' | 'queued' | 'needs-input' | 'error';
  readonly pendingRequests: readonly PendingRequest[];
  readonly requestOutcomes?: Readonly<Record<string, RequestOutcomeStatus>>;
  readonly preview?: string | undefined;
}

export interface AppState {
  readonly currentSessionId: string | null;
  readonly overlay: 'none' | 'settings';
  readonly route: MainRoute;
  readonly scheme: 'light' | 'dark';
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
