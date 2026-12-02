/**
 * **什么时候该弹一条系统通知。** 纯函数，不认识系统通知怎么发（那是 `notify.ts`）。
 *
 * ## 它要解决的事故
 *
 * 一次运行需要用户批准（`needs-input`）时，界面上有一张卡等着他点。**但窗口在后台，
 * 他根本不知道**——运行就停在那儿，直到他偶然切回来。任务跑完同理：用户切走去干别的，
 * 回来才发现十分钟前就结束了。
 *
 * ## 三条判据，缺一条都会变成噪音或漏报
 *
 *  1. **只在窗口不在前台时发。** 用户正看着屏幕时再弹一条系统通知，是把他已经看见的
 *     事又说一遍——那种通知很快会被整体关掉，连带真正要紧的那条一起没了。
 *  2. **按「跃迁」发，不按「状态」发。** 会话清单是被反复推下来的：按状态发的话，
 *     同一个 `needs-input` 每推一次就弹一条。判据是**上一份快照里它是什么**。
 *  3. **前台期间的跃迁不补发。** 用户在前台看着它跑完、然后切走——回来不该收到一条
 *     「任务完成」。所以焦点判断作用在**发生的那一刻**，不做队列。
 *
 * ## 为什么不做「只通知我没在看的那一条」
 *
 * 想过，否了：窗口不在前台时，"正在看哪一条"这件事没有意义——用户什么都没在看。
 * 再按当前会话过滤一次，只会让"我明明开着那条任务却没收到通知"变成一种可能。
 */
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { type UiSession } from '@/features/conversation/model/index.js';

/** 一条通知的由来。**它同时是去重的键**：同一会话同一由来，一次跃迁只发一条。 */
export type NotifyKind = 'needs-input' | 'finished' | 'failed';

export interface Notification {
  readonly sessionId: string;
  readonly kind: NotifyKind;
  readonly title: string;
  readonly body: string;
}

export interface NotifyInput {
  readonly before: readonly UiSession[];
  readonly after: readonly UiSession[];
  /** 窗口此刻在前台吗。前台即一条都不发（判据 1）。 */
  readonly focused: boolean;
}

const TITLES: Readonly<Record<NotifyKind, string>> = {
  'needs-input': '等待您的确认',
  finished: '任务已完成',
  failed: '任务失败',
};

/** 会话在这一刻属于哪一档；`undefined` 表示这一档不值得通知。 */
function kindOf(session: UiSession): NotifyKind | undefined {
  if (session.phase === 'idle' && session.runOutcome === 'stopped') {
    return undefined;
  }
  if (session.presentation?.notifyNeedsInput === false && session.phase === 'needs-input') {
    return undefined;
  }
  if (session.phase === 'needs-input') {
    return 'needs-input';
  }
  if (session.phase === 'error' || (session.phase === 'idle' && session.runOutcome === 'failed')) {
    return 'failed';
  }
  return session.phase === 'idle' ? 'finished' : undefined;
}

/**
 * 这一档是「刚跑完」还是「本来就闲着」。
 *
 * `idle` 是**静止态**：一条从没跑过的会话也是 `idle`。不区分的话，第一次拿到会话清单
 * 就会给每一条闲着的任务各弹一条「任务已完成」。判据是上一份快照里它**在跑**。
 */
const ACTIVE = new Set<UiSession['phase']>(['running', 'queued', 'needs-input']);

/** 会话有标题时在通知中标识任务。 */
function labelOf(session: UiSession): string {
  // 通知正文只吃字符串，画不出芯片——`session.preview` 就是用户那句话，里面可能挂着
  // 引用。不收的话用户会在通知中心读到内部 mention 文法（独立评审点名）。
  const preview = mentionPlainText((session.title ?? session.preview ?? '').trim());
  return preview === '' ? `打开${BRAND_NAME}查看任务状态。` : preview;
}

/**
 * 算出这一次状态推送该发哪些通知。
 *
 * **上一份快照里没有的会话不发**：那是首次加载（或换了工作区），把历史上所有失败过的
 * 任务一次性弹出来毫无意义。
 */
export function notificationsFor(input: NotifyInput): readonly Notification[] {
  if (input.focused) {
    return [];
  }
  const before = new Map(input.before.map((session) => [session.sessionId, session]));
  const out: Notification[] = [];
  for (const session of input.after) {
    const previous = before.get(session.sessionId);
    if (previous === undefined) {
      continue;
    }
    const kind = kindOf(session);
    if (kind === undefined || kind === kindOf(previous)) {
      continue;
    }
    if (kind === 'finished' && !ACTIVE.has(previous.phase)) {
      continue;
    }
    out.push({ sessionId: session.sessionId, kind, title: TITLES[kind], body: labelOf(session) });
  }
  return out;
}
