import { fixedSessionOrder } from '@/shared/lib/fixed-session-order.js';
import type { UiSession } from './session.js';
import type { TaskRef } from './history-actions.js';
export interface TaskViewFact {
  ref: TaskRef;
  tagIds: string[];
  section?: string;
  activityAt?: number;
  /** 用户置顶（宿主 `task-organization.ts`）；未置顶时缺席。 */
  pinned?: boolean;
}
export interface TaskViewPreference {
  style: 'list' | 'card';
  sortBy: 'activity' | 'created';
  groupBy: 'workspace' | 'date' | 'state' | 'none';
  fields: string[];
  filters: { tagIds: string[] };
}
export function taskViewSessions(
  sessions: readonly UiSession[],
  view: TaskViewPreference | undefined,
  facts: readonly TaskViewFact[],
): UiSession[] {
  const index = new Map(
    facts.map((fact) => [JSON.stringify([fact.ref.workspaceId, fact.ref.sessionId]), fact]),
  );
  const factOf = (session: UiSession) =>
    index.get(JSON.stringify([session.workspaceId, session.sessionId]));
  const filtered = sessions.filter(
    (session) =>
      !view?.filters.tagIds.length ||
      view.filters.tagIds.some((id) => factOf(session)?.tagIds.includes(id)),
  );
  return [...filtered].sort((a, b) => {
    const fixed = fixedSessionOrder(a, b);
    if (fixed !== 0 || a.presentation?.pinned) {
      return fixed;
    }
    const timeOrder =
      view?.sortBy === 'created'
        ? (b.createdAt ?? 0) - (a.createdAt ?? 0)
        : (factOf(b)?.activityAt ?? b.createdAt ?? 0) - (factOf(a)?.activityAt ?? a.createdAt ?? 0);
    return (
      timeOrder ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
      a.workspaceId.localeCompare(b.workspaceId) ||
      a.sessionId.localeCompare(b.sessionId)
    );
  });
}
