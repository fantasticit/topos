import type { SurfaceSession } from '@topos/ui/surface.js';

export type CollaborationTaskFilter = 'all' | 'active' | 'needs-input';

function matchesFilter(session: SurfaceSession, filter: CollaborationTaskFilter): boolean {
  if (filter === 'active') {
    return session.phase === 'running' || session.phase === 'queued';
  }
  return filter === 'needs-input' ? session.phase === 'needs-input' : true;
}

function searchableText(session: SurfaceSession): string {
  return [session.title, session.preview, session.assistantName, session.sessionId]
    .filter((value): value is string => value !== undefined)
    .join('\n')
    .toLocaleLowerCase();
}

/** 当前工作区、当前小队的原任务投影；不产生第二份任务对象。 */
export function collaborationTasksOf(input: {
  readonly sessions: readonly SurfaceSession[];
  readonly workspaceId: string;
  readonly teamId: string;
  readonly filter: CollaborationTaskFilter;
  readonly query: string;
}): readonly SurfaceSession[] {
  const needle = input.query.trim().toLocaleLowerCase();
  return [...input.sessions]
    .filter(
      (session) =>
        session.workspaceId === input.workspaceId &&
        session.summon?.kind === 'team' &&
        session.summon.id === input.teamId &&
        matchesFilter(session, input.filter) &&
        (needle === '' || searchableText(session).includes(needle)),
    )
    .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0));
}

export function collaborationTaskCountOf(
  sessions: readonly SurfaceSession[],
  workspaceId: string,
  teamId: string,
  filter: CollaborationTaskFilter,
): number {
  return collaborationTasksOf({ sessions, workspaceId, teamId, filter, query: '' }).length;
}
