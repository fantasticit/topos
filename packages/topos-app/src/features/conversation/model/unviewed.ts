import type { UiSession } from './session.js';

/** 上一帧各任务的阶段。只用来判断「这一帧是不是刚从运行中落地」。 */
export type PhaseSnapshot = ReadonlyMap<string, UiSession['phase']>;

const RUNNING = new Set<UiSession['phase']>(['queued', 'running']);
const SETTLED = new Set<UiSession['phase']>(['idle', 'error']);

/**
 * 未查看集合的下一帧（U18）。
 *
 * 判据只看**这一帧发生的变化**，不看静态阶段：
 *
 * - 从排队 / 运行落到空闲或失败（跑完了）——记一笔；
 * - 刚进入待确认——记一笔；
 * - 正在看的任务（主窗口当前那条、已在独立窗口里打开的那些）不计，且立即清掉；
 * - 从列表里消失的（归档、删除）一并清掉。
 *
 * **第一次见到的任务不凭空记**：启动时的初始列表里那些空闲任务从来没跑过、或者早就看过，
 * 把它们标成未查看等于把整张列表都点亮。
 */
export function trackUnviewed(
  previous: PhaseSnapshot,
  sessions: readonly UiSession[],
  unviewed: ReadonlySet<string>,
  viewing: ReadonlySet<string>,
): Set<string> {
  const present = new Set(sessions.map((one) => one.sessionId));
  const next = new Set([...unviewed].filter((id) => present.has(id) && !viewing.has(id)));
  for (const session of sessions) {
    const before = previous.get(session.sessionId);
    if (before === undefined || viewing.has(session.sessionId)) {
      continue;
    }
    const finished = RUNNING.has(before) && SETTLED.has(session.phase);
    const asking = before !== 'needs-input' && session.phase === 'needs-input';
    if (finished || asking) {
      next.add(session.sessionId);
    }
  }
  return next;
}

/**
 * 「跳到下一个需要处理的任务」（U22）。
 *
 * 需要处理 = 待确认的任务，其次是未查看的任务（U18）；各自按更新时间从近到远排，
 * 待确认整组在前。从当前那条往后循环；当前那条不在序列里时从头开始；没有可去的就答
 * `undefined`（调用方不动作）。
 *
 * 「更新时间」取任务事实里的最近活动时刻（`activityAt`），没有时退回创建时刻。
 */
export function nextAttentionSessionId(
  sessions: readonly UiSession[],
  unviewed: ReadonlySet<string>,
  currentSessionId: string | null,
  activityAt: ReadonlyMap<string, number>,
): string | undefined {
  const updatedAt = (one: UiSession) => activityAt.get(one.sessionId) ?? one.createdAt ?? 0;
  const newestFirst = (left: UiSession, right: UiSession) => updatedAt(right) - updatedAt(left);
  const asking = sessions.filter((one) => one.phase === 'needs-input').sort(newestFirst);
  const unseen = sessions
    .filter((one) => one.phase !== 'needs-input' && unviewed.has(one.sessionId))
    .sort(newestFirst);
  const order = [...asking, ...unseen].map((one) => one.sessionId);
  if (order.length === 0) {
    return undefined;
  }
  const at = currentSessionId === null ? -1 : order.indexOf(currentSessionId);
  return order[(at + 1) % order.length];
}
