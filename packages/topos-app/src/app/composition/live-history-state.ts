import type { GuiRow } from '@/features/conversation/model/index.js';
import { emptyTranscript } from '@/features/conversation/model/index.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { LiveState } from './live-state-types.js';
export interface HistorySnapshotAction {
  readonly type: 'history-snapshot';
  readonly sessionId: string;
  readonly rows: readonly GuiRow[];
  readonly envelope: AgentEnvelope;
}
/** 快照返回期间收到新帧时，保留新帧，不让迟到的修订快照覆盖当前转录。 */
export function applyHistorySnapshot(
  state: LiveState,
  action: HistorySnapshotAction,
  apply: (state: LiveState, envelope: AgentEnvelope) => LiveState,
): LiveState {
  if (
    action.envelope.type !== 'frames' ||
    action.envelope.sessionId !== action.sessionId ||
    action.envelope.replay !== true ||
    state.transcripts[action.sessionId]?.rows !== action.rows
  ) {
    return state;
  }
  return apply(
    { ...state, transcripts: { ...state.transcripts, [action.sessionId]: emptyTranscript() } },
    action.envelope,
  );
}
export function rememberUserPreview(state: LiveState, sessionId: string, text: string): LiveState {
  return {
    ...state,
    lastError: '',
    lastErrorSource: 'action',
    sessions: state.sessions.map((session) =>
      session.sessionId === sessionId ? { ...session, preview: text } : session,
    ),
  };
}
