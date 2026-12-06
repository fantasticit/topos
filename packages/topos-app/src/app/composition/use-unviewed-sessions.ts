import { useCallback, useEffect, useRef, useState } from 'react';

import type { UiSession } from '@/features/conversation/model/session.js';
import { trackUnviewed, type PhaseSnapshot } from '@/features/conversation/model/unviewed.js';
import { setAppBadge } from '@/platform/desktop/app-badge.js';

/**
 * 未查看集合（U18）：跑完或进入待确认、而用户没在看的任务。
 *
 * 判据在 `trackUnviewed`；这里只负责逐帧推进它、把计数交给程序坞角标，以及「标为已读」。
 * **只在主窗口里记**：独立任务窗口不推进这份集合，它们在看的任务经 `viewing` 交进来
 * 算作「正在看」。集合只活在本次运行里——重启之后列表全是空闲任务，凭空点亮没有依据。
 */
export function useUnviewedSessions(
  sessions: readonly UiSession[],
  viewing: ReadonlySet<string>,
  badge: boolean,
): { readonly unviewed: ReadonlySet<string>; readonly markRead: (sessionId: string) => void } {
  const [unviewed, setUnviewed] = useState<ReadonlySet<string>>(() => new Set());
  const latest = useRef(unviewed);
  latest.current = unviewed;
  const previous = useRef<PhaseSnapshot>(new Map());
  useEffect(() => {
    const before = previous.current;
    previous.current = new Map(sessions.map((one) => [one.sessionId, one.phase]));
    const next = trackUnviewed(before, sessions, latest.current, viewing);
    /*
     * **没变就不调 setState。** 调用方的任务列表每一帧都是新数组；哪怕更新函数原样返回旧值，
     * 一次 setState 也会让组件再渲一遍、带来又一个新数组、又跑一次这里——实测把整页卡死。
     */
    if (!sameMembers(latest.current, next)) {
      latest.current = next;
      setUnviewed(next);
    }
  }, [sessions, viewing]);
  useEffect(() => {
    if (badge) {
      void setAppBadge(unviewed.size);
    }
  }, [badge, unviewed.size]);
  const markRead = useCallback((sessionId: string) => {
    setUnviewed((current) => {
      if (!current.has(sessionId)) {
        return current;
      }
      const next = new Set(current);
      next.delete(sessionId);
      return next;
    });
  }, []);
  return { unviewed, markRead };
}

function sameMembers(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((id) => right.has(id));
}
