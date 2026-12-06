import { useMemo } from 'react';

import type { TaskViewFact } from '@/features/conversation/model/task-view.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { TaskRowControls } from '@/features/conversation/ui/task-row-controls.js';

const keyOf = (workspaceId: string, sessionId: string) => JSON.stringify([workspaceId, sessionId]);

/**
 * 侧栏交给任务行的那份整理动作：上游给的动作，加上从任务事实里读出的用户置顶判据，
 * 再把行上那枚归档钮的回调并进菜单（同一个动作，两个入口）。
 */
export function useSidebarRowControls(
  upstream: TaskRowControls | undefined,
  facts: readonly TaskViewFact[] | undefined,
  onArchive: ((sessionId: string) => void) | undefined,
): TaskRowControls {
  const pinned = useMemo(
    () =>
      new Set(
        (facts ?? [])
          .filter((fact) => fact.pinned === true)
          .map((fact) => keyOf(fact.ref.workspaceId, fact.ref.sessionId)),
      ),
    [facts],
  );
  return useMemo(
    () => ({
      ...upstream,
      isPinned: (session: UiSession) => pinned.has(keyOf(session.workspaceId, session.sessionId)),
      archive: onArchive,
    }),
    [upstream, pinned, onArchive],
  );
}
