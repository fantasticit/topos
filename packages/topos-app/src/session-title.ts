import type { UiSession } from './app-state.js';
import type { TranscriptState } from './transcript-model.js';

/**
 * 侧栏任务行该写哪句话。**四档，按这个顺序**：
 *
 *  1. 转录里**第一句用户话**——手上有转录时以它为准（刚建的那条会话尤其：后台服务
 *     还没重新列过，第 2 档此刻是空的）；
 *  2. 后台服务给的 `title`（会话日志里第一句用户消息）。**没打开过的那些任务只有它**：
 *     界面从前是把列表里每一条都 `attach`、再从转录里抠标题的，代价是开场把整个工作区
 *     的历史拉过来（`use-session-attach.ts` 记着实测数字）；
 *  3. 本地 `preview`——还没发出去的那句草稿，只够垫一下；
 *  4. 占位「新建任务」。
 *
 * ## 为什么两档都取**第一句**
 *
 * 这里从前取的是转录里**最新**那句。与第 2 档并存之后它就站不住了：同一张列表上，
 * 打开过的那条按"最近说了什么"命名、没打开过的按"这条任务是什么"命名——用户每说
 * 一句侧栏就改一次名，重启之后它又跳回第一句。
 *
 * 挑第一句而不是让第 2 档跟着改：标题回答的是**这条任务是干什么的**，那是它被建出来
 * 的理由，不随对话推进而变。宿主那一侧的用例（`session-list-title.test.ts`）已经把这条
 * 论证写死了。
 *
 * 会话标识对用户没有意义（那是 UUID），**四档走完也绝不露出 id**。
 */
export const UNTITLED_SESSION = '新建任务';

export function sessionTitleOf(
  session: Pick<UiSession, 'sessionId' | 'preview' | 'title'>,
  transcript: TranscriptState | undefined,
): string {
  const users = (transcript?.rows ?? []).filter((row) => row.role === 'user');
  const first = users.at(0);
  const fromUser = (first?.text ?? first?.preview ?? '').trim();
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
