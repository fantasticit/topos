import { useRef, useState } from 'react';
import type { AppState } from '@/app/composition/app-state.js';

export interface NavigationLocation {
  route: AppState['route'];
  workspaceId: string;
  sessionId: string | null;
}
function locationOf(state: AppState): NavigationLocation {
  return {
    route: state.route,
    workspaceId: state.workspaceId,
    sessionId: state.route === 'transcript' ? state.currentSessionId : null,
  };
}
function same(a: NavigationLocation, b: NavigationLocation): boolean {
  return a.route === b.route && a.workspaceId === b.workspaceId && a.sessionId === b.sessionId;
}
/** 只保存应用位置；后台状态更新与设置浮层不产生浏览记录。 */
export function useNavigationHistory(
  state: AppState,
  navigate: (location: NavigationLocation) => void | Promise<boolean>,
  workspaceIds: readonly string[],
) {
  const current = locationOf(state);
  const [history, setHistory] = useState({ entries: [current], cursor: 0 });
  const pending = useRef<number | undefined>(undefined);
  const active = history.entries[history.cursor]!;
  if (!same(active, current)) {
    const target = pending.current;
    pending.current = undefined;
    if (target !== undefined && same(history.entries[target]!, current)) {
      setHistory({ ...history, cursor: target });
    } else {
      // 启动时落位的工作区不是一次用户导航。
      const entries =
        active.workspaceId === ''
          ? [current]
          : [...history.entries.slice(0, history.cursor + 1), current].slice(-100);
      setHistory({ entries, cursor: entries.length - 1 });
    }
  }
  const available = (entry: NavigationLocation) =>
    (entry.workspaceId === '' || workspaceIds.includes(entry.workspaceId)) &&
    (entry.sessionId === null ||
      state.sessions.some((session) => session.sessionId === entry.sessionId));
  const find = (step: number) => {
    for (
      let index = history.cursor + step;
      index >= 0 && index < history.entries.length;
      index += step
    ) {
      if (available(history.entries[index]!) && !same(history.entries[index]!, current)) {
        return index;
      }
    }
    return -1;
  };
  const back = find(-1);
  const forward = find(1);
  const move = (cursor: number) => {
    if (cursor < 0) {
      return;
    }
    const target = history.entries[cursor]!;
    pending.current = cursor;
    void Promise.resolve(navigate(target)).then((accepted) => {
      if (accepted === false && pending.current === cursor) {
        pending.current = undefined;
      }
    });
  };
  return {
    canBack: back >= 0,
    canForward: forward >= 0,
    goBack: () => move(back),
    goForward: () => move(forward),
  };
}
