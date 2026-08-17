import type { UiSession } from './app-state.js';
import type { TranscriptState } from './transcript-model.js';

/**
 * 侧栏任务行该写哪句话。
 *
 * 会话标识对用户没有意义——那是 UUID。能当标题的只有**最新一条用户话**，
 * 没有转录时才退回本地 preview，再没有就写占位「新建任务」，绝不露出 id。
 */
export const UNTITLED_SESSION = '新建任务';

export function sessionTitleOf(
  session: Pick<UiSession, 'sessionId' | 'preview'>,
  transcript: TranscriptState | undefined,
): string {
  const users = (transcript?.rows ?? []).filter((row) => row.role === 'user');
  const last = users.at(-1);
  const fromUser = (last?.text ?? last?.preview ?? '').trim();
  if (fromUser !== '') {
    return fromUser;
  }
  const preview = session.preview?.trim() ?? '';
  if (preview === '' || preview === session.sessionId) {
    return UNTITLED_SESSION;
  }
  return preview;
}

export function titledSessions(
  sessions: readonly UiSession[],
  transcripts: Readonly<Record<string, TranscriptState>>,
): readonly UiSession[] {
  return sessions.map((session) => {
    const preview = sessionTitleOf(session, transcripts[session.sessionId]);
    return preview === session.preview ? session : { ...session, preview };
  });
}
