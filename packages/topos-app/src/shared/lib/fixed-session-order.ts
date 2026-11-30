/** 固定来源分组位于普通任务之后；组内顺序不依赖活动状态。 */
export function fixedSessionOrder(left: FixedSession, right: FixedSession): number {
  const leftFixed = left.presentation?.pinned === true;
  const rightFixed = right.presentation?.pinned === true;
  if (leftFixed !== rightFixed) {
    return leftFixed ? 1 : -1;
  }
  if (!leftFixed) {
    return 0;
  }
  return (
    (left.presentation?.title ?? '').localeCompare(right.presentation?.title ?? '', 'zh-CN') ||
    (left.createdAt ?? 0) - (right.createdAt ?? 0) ||
    (left.sessionId ?? '').localeCompare(right.sessionId ?? '')
  );
}
interface FixedSession {
  readonly sessionId?: string | undefined;
  readonly createdAt?: number | undefined;
  readonly presentation?:
    | {
        readonly pinned?: boolean | undefined;
        readonly title?: string | undefined;
      }
    | undefined;
}
