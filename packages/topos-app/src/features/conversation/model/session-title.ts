import { type UiSession } from '@/features/conversation/model/session.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 侧栏任务行该写哪句话。**四档，按这个顺序**：
 *
 *  1. 后台服务给的 `title`（会话日志里第一句用户消息）；
 *  2. 转录里**第一句用户话**——后台服务还没给出标题时靠它（刚建的那条会话就是这样：
 *     列表还没重新拉过，或者日志里还没有 `user.message`）；
 *  3. 本地 `preview`——还没发出去的那句草稿，只够垫一下；
 *  4. 占位「新建任务」。
 *
 * ## 为什么两档都取**第一句**
 *
 * 第 2 档从前取的是转录里**最新**那句。与第 1 档并存之后它就站不住了：同一张列表上，
 * 打开过的那条按"最近说了什么"命名、没打开过的按"这条任务是什么"命名——用户每说
 * 一句侧栏就改一次名，重启之后它又跳回第一句。
 *
 * 挑第一句而不是让第 1 档跟着改：标题回答的是**这条任务是干什么的**，那是它被建出来
 * 的理由，不随对话推进而变。宿主那一侧的用例（`session-list-title.test.ts`）已经把这条
 * 论证写死了。
 *
 * ## 为什么日志那一档排在转录前面
 *
 * 两者**多数时候是同一句**，但转录会残缺，日志不会。`replayHistory` 有一道闸：内存里
 * 有帧就不投影日志（`host.ts` 自己记着这个口子）。于是有这么一种形态——会话是上一个
 * 后台服务进程里建的，今天打开过、又发了一句，随后刷新界面或重连；新监听器 attach 时
 * 内存里已经有帧，这道闸跳过日志投影，**这个客户端拿到的转录只剩今天那几轮**。
 *
 * 那时转录里的"第一句"是今天那句中间话，而 `title` 是从日志读的、不受这道闸影响。
 * 转录在前会让对的那一档被盖掉，而侧栏、工作栏与后台通知三处同时写成那句中间话。
 *
 * 反过来把 `title` 提前不伤任何场景：刚建的那条会话此刻根本没有 `title`，自然落到第 2 档。
 *
 * 会话标识对用户没有意义（那是 UUID），**四档走完也绝不露出 id**。
 */
export const UNTITLED_SESSION = '新建任务';

export function sessionTitleOf(
  session: Pick<UiSession, 'sessionId' | 'preview' | 'title' | 'assistantName'>,
  transcript: TranscriptState | undefined,
): string {
  if (session.assistantName) {
    return session.assistantName;
  }
  const listed = session.title?.trim() ?? '';
  if (listed !== '') {
    return listed;
  }
  // 只要第一句用户话：找到就停，不为它把整份转录过滤一遍（这一步每帧跑）。
  const first = (transcript?.rows ?? []).find((row) => row.role === 'user');
  const fromUser = (first?.text ?? first?.preview ?? '').trim();
  if (fromUser !== '') {
    return fromUser;
  }
  const preview = session.preview?.trim() ?? '';
  if (preview === '' || preview === session.sessionId) {
    return UNTITLED_SESSION;
  }
  return preview;
}

/*
 * **同一条任务、同一个标题，派生出来的就是同一个对象。**
 *
 * 这一步在根组件的每一次渲染里跑，而根组件每收一帧就渲染一次。每次现造
 * `{ ...session, preview }` 的话，侧栏那几行的 `memo` 永远不命中——展开「查看更多」
 * 后每一帧都要重画全部任务行（实测 1000 条时每帧 119ms）。按输入对象记一份，输入没换
 * 且标题没变就交回上一次那份；输入对象被丢掉，这一格跟着被回收。
 */
const TITLED = new WeakMap<UiSession, UiSession>();

const LAST_TITLED = new WeakMap<readonly UiSession[], readonly UiSession[]>();

export function titledSessions(
  sessions: readonly UiSession[],
  transcripts: Readonly<Record<string, TranscriptState>>,
): readonly UiSession[] {
  const titled = sessions.map((session) => titledOf(session, transcripts));
  /*
   * **每一条都没变，就交回上一份数组。** 元素的身份上面已经钉住了，数组也得钉：侧栏
   * 按它排序、通知效应按它重跑，每帧一份新数组就是每帧白做一遍。
   */
  const last = LAST_TITLED.get(sessions);
  if (
    last !== undefined &&
    last.length === titled.length &&
    last.every((item, index) => item === titled[index])
  ) {
    return last;
  }
  LAST_TITLED.set(sessions, titled);
  return titled;
}

function titledOf(
  session: UiSession,
  transcripts: Readonly<Record<string, TranscriptState>>,
): UiSession {
  const preview = sessionTitleOf(session, transcripts[session.sessionId]);
  if (preview === session.preview) {
    return session;
  }
  const cached = TITLED.get(session);
  if (cached?.preview === preview) {
    return cached;
  }
  const titled = { ...session, preview };
  TITLED.set(session, titled);
  return titled;
}
