import type { UiSession } from './app-state.js';
import {
  withoutRequest,
  type PendingRequest,
  type RequestOutcomeStatus,
} from './pending-request.js';
import { emptyBoard, type TeamBoardData } from './TeamBoard.js';
import { applyFrame, emptyTranscript, type TranscriptState } from './transcript-model.js';
import { decodeServerFrame, type ServerFrame } from '@topos/core/protocol';

export type SessionPhase = UiSession['phase'];

export type AgentEnvelope =
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
    }
  | { readonly type: 'frame'; readonly sessionId: string; readonly frame: unknown };

export interface ListedWorkspace {
  readonly id: string;
  readonly name: string;
}

export interface ListedModel {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKeySet: boolean;
}

export interface LibraryRow {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly bytes: number;
  readonly createdAt: number;
  readonly mediaType: string;
  readonly sessionId: string;
}

export interface PluginRow {
  readonly id: string;
  readonly enabled: boolean;
  readonly error?: string | undefined;
}

export interface LiveState {
  readonly sessions: readonly UiSession[];
  readonly transcripts: Readonly<Record<string, TranscriptState>>;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly library: readonly LibraryRow[];
  readonly skills: readonly string[];
  readonly experts: readonly string[];
  readonly plugins: readonly PluginRow[];
  readonly teams: readonly string[];
  readonly board: TeamBoardData;
  /**
   * host 当前**真正打开**的那个工作区。
   *
   * 它与界面上的选中项分开：选中是意图，这个是事实。两者一样时界面是对的；
   * 不一样说明装载还在路上——而此前根本没有这个事实，于是"换了空间但内容没换"
   * 在状态里表达不出来，界面也就无从知道。
   */
  readonly openedWorkspaceId: string | null;
  readonly connected: boolean;
  readonly lastError: string;
}

export type LiveAction =
  | { readonly type: 'connected'; readonly connected: boolean }
  | { readonly type: 'error'; readonly message: string }
  | {
      readonly type: 'hydrate';
      readonly openedWorkspaceId?: string | undefined;
      readonly sessions?: readonly UiSession[];
      readonly workspaces?: readonly ListedWorkspace[];
      readonly models?: readonly ListedModel[];
      readonly currentModelId?: string | null;
      readonly library?: readonly LibraryRow[];
      readonly skills?: readonly string[];
      readonly experts?: readonly string[];
      readonly plugins?: readonly PluginRow[];
      readonly teams?: readonly string[];
      readonly board?: TeamBoardData;
    }
  | { readonly type: 'envelope'; readonly envelope: AgentEnvelope }
  | { readonly type: 'put-session'; readonly session: UiSession }
  | {
      readonly type: 'answered';
      readonly sessionId: string;
      readonly requestId: string;
      readonly status?: RequestOutcomeStatus;
    }
  | { readonly type: 'local-user'; readonly sessionId: string; readonly text: string };

export function parseClientEnvelope(raw: unknown): AgentEnvelope | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = raw as Record<string, unknown>;
  if (
    body.type === 'status' &&
    typeof body.sessionId === 'string' &&
    typeof body.phase === 'string'
  ) {
    return {
      type: 'status',
      sessionId: body.sessionId,
      phase: body.phase as SessionPhase,
      ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    };
  }
  if (body.type === 'frame' && typeof body.sessionId === 'string') {
    return { type: 'frame', sessionId: body.sessionId, frame: body.frame };
  }
  return undefined;
}

export function emptyLive(): LiveState {
  return {
    sessions: [],
    transcripts: {},
    workspaces: [],
    models: [],
    currentModelId: null,
    library: [],
    skills: [],
    experts: [],
    plugins: [],
    teams: [],
    board: emptyBoard(),
    openedWorkspaceId: null,
    connected: false,
    lastError: '',
  };
}

export function reduceLive(state: LiveState, action: LiveAction): LiveState {
  if (action.type === 'connected') {
    return {
      ...state,
      connected: action.connected,
      lastError: action.connected ? '' : state.lastError,
    };
  }
  if (action.type === 'error') {
    return { ...state, lastError: action.message };
  }
  if (action.type === 'hydrate') {
    return {
      ...state,
      ...(action.sessions === undefined ? {} : { sessions: action.sessions }),
      ...(action.workspaces === undefined ? {} : { workspaces: action.workspaces }),
      ...(action.models === undefined ? {} : { models: action.models }),
      ...(action.currentModelId === undefined ? {} : { currentModelId: action.currentModelId }),
      ...(action.library === undefined ? {} : { library: action.library }),
      ...(action.skills === undefined ? {} : { skills: action.skills }),
      ...(action.experts === undefined ? {} : { experts: action.experts }),
      ...(action.plugins === undefined ? {} : { plugins: action.plugins }),
      ...(action.teams === undefined ? {} : { teams: action.teams }),
      ...(action.board === undefined ? {} : { board: action.board }),
      ...(action.openedWorkspaceId === undefined
        ? {}
        : { openedWorkspaceId: action.openedWorkspaceId }),
    };
  }
  if (action.type === 'put-session') {
    return upsertSession(state, action.session);
  }
  if (action.type === 'local-user') {
    return appendLocalUser(state, action.sessionId, action.text);
  }
  if (action.type === 'answered') {
    const status = action.status ?? 'answered';
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.sessionId === action.sessionId
          ? {
              ...session,
              pendingRequests: withoutRequest(session.pendingRequests, action.requestId),
              requestOutcomes: { ...session.requestOutcomes, [action.requestId]: status },
            }
          : session,
      ),
    };
  }
  return applyEnvelope(state, action.envelope);
}

export function upsertSession(state: LiveState, session: UiSession): LiveState {
  const without = state.sessions.filter((item) => item.sessionId !== session.sessionId);
  const transcripts =
    state.transcripts[session.sessionId] === undefined
      ? { ...state.transcripts, [session.sessionId]: emptyTranscript() }
      : state.transcripts;
  return { ...state, sessions: [...without, session], transcripts };
}

export function applyEnvelope(state: LiveState, envelope: AgentEnvelope): LiveState {
  if (envelope.type === 'status') {
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.sessionId === envelope.sessionId ? { ...session, phase: envelope.phase } : session,
      ),
    };
  }
  const frame = serverFrameOf(envelope.frame);
  if (frame === undefined) {
    return state;
  }
  const current = state.transcripts[envelope.sessionId] ?? emptyTranscript();
  const nextTranscript = applyFrame(current, frame);
  const pending: PendingRequest | undefined =
    frame.kind === 'request' ? { id: frame.id, request: frame.request } : undefined;
  return {
    ...state,
    transcripts: { ...state.transcripts, [envelope.sessionId]: nextTranscript },
    sessions: state.sessions.map((session) => mergeRequest(session, envelope.sessionId, pending)),
  };
}

function appendLocalUser(state: LiveState, sessionId: string, text: string): LiveState {
  const current = state.transcripts[sessionId] ?? emptyTranscript();
  return {
    ...state,
    lastError: '',
    sessions: state.sessions.map((session) =>
      session.sessionId === sessionId ? { ...session, preview: text } : session,
    ),
    transcripts: {
      ...state.transcripts,
      [sessionId]: {
        ...current,
        rows: [
          ...current.rows,
          {
            id: `local-${current.rows.length}`,
            kind: 'text',
            frozen: true,
            text,
            preview: text,
            seq: current.lastSeq,
            role: 'user',
          },
        ],
      },
    },
  };
}

function mergeRequest(
  session: UiSession,
  sessionId: string,
  pending: PendingRequest | undefined,
): UiSession {
  if (session.sessionId !== sessionId || pending === undefined) {
    return session;
  }
  if (session.pendingRequests.some((item) => item.id === pending.id)) {
    return { ...session, phase: 'needs-input' };
  }
  return {
    ...session,
    phase: 'needs-input',
    pendingRequests: [...session.pendingRequests, pending],
  };
}

function serverFrameOf(raw: unknown): ServerFrame | undefined {
  const decoded = decodeServerFrame(typeof raw === 'string' ? raw : JSON.stringify(raw));
  return decoded.ok ? decoded.frame : undefined;
}
