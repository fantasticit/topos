import type { WorkItem } from './types.js';

/** 建项时丢弃外部 attempt；直接建成运行态的第一轮固定为 1。 */
export function createdAttemptOf(entry: WorkItem): WorkItem {
  const { attempt, ...withoutAttempt } = entry;
  void attempt;
  return entry.status === 'in_progress' ? { ...withoutAttempt, attempt: 1 } : withoutAttempt;
}

/** 每次从非运行态进入运行态时原子递增；历史无字段视为第 0 轮。 */
export function enteredAttemptOf(current: WorkItem, next: WorkItem): WorkItem {
  return current.status !== 'in_progress' && next.status === 'in_progress'
    ? { ...next, attempt: (current.attempt ?? 0) + 1 }
    : next;
}
