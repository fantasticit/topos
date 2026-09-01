import type { UiSession } from './app-state.js';
import type { TranscriptState } from './transcript-model.js';

/**
 * 侧栏任务行该写哪句话。**四档，按这个顺序**：
 *
 *  1. 转录里**最新一条用户话**——打开着的那条会话，用户刚说的比什么都贴近他在做的事；
 *  2. 后台服务给的 `title`（会话日志里第一句用户消息）。**没打开过的那些任务只有它**：
 *     界面从前是把列表里每一条都 `attach`、再从转录里抠标题的，代价是开场把整个工作区
 *     的历史拉过来（`use-session-attach.ts` 记着实测数字）；
 *  3. 本地 `preview`——还没发出去的那句草稿，只够垫一下；
 *  4. 占位「新建任务」。
 *
 * 会话标识对用户没有意义（那是 UUID），**四档走完也绝不露出 id**。
 */
export const UNTITLED_SESSION = '新建任务';

export function sessionTitleOf(
  session: Pick<UiSession, 'sessionId' | 'preview' | 'title'>,
  transcript: TranscriptState | undefined,
): string {
  const users = (transcript?.rows ?? []).filter((row) => row.role === 'user');
  const last = users.at(-1);
  const fromUser = (last?.text ?? last?.preview ?? '').trim();
  if (fromUser !== '') {
    return fromUser;
  }
  const listed = session.title?.trim() ?? '';
  if (listed !== '') {
    return listed;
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
