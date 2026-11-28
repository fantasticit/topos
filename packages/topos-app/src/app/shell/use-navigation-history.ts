import { useRef, useState, useSyncExternalStore } from 'react';
import type { AppState } from '@/app/composition/app-state.js';
import { surfaceLocations } from '@/app/routing/surface-location-store.js';

export interface NavigationLocation {
  route: AppState['route'];
  workspaceId: string;
  sessionId: string | null;
  settings?: { pane: string; section?: string | undefined } | undefined;
  pluginConfig?: AppState['pluginConfig'];
  views?: Readonly<Record<string, string | null>>;
}
export function locationOf(
  state: AppState,
  views = surfaceLocations.snapshot(),
): NavigationLocation {
  return {
    route: state.route,
    workspaceId: state.workspaceId,
    sessionId: state.route === 'transcript' ? state.currentSessionId : null,
    settings:
      state.overlay === 'settings'
        ? { pane: state.settingsPane ?? 'user', section: state.settingsSection }
        : undefined,
    pluginConfig: state.pluginConfig,
    views,
  };
}
const same = (a: NavigationLocation, b: NavigationLocation) =>
  JSON.stringify(a) === JSON.stringify(b);
/** 所有入口只切换位置；此常驻控制器统一记账，后台消息不进入历史。 */
export function useNavigationHistory(
  state: AppState,
  navigate: (location: NavigationLocation) => void | Promise<boolean>,
  workspaceIds: readonly string[],
  options: {
    available?(location: NavigationLocation): boolean;
    notice?(message: string): void;
  } = {},
) {
  const views = useSyncExternalStore(surfaceLocations.subscribe, surfaceLocations.snapshot);
  const current = locationOf(state, views);
  const [history, setHistory] = useState({ entries: [current], cursor: 0 });
  const pending = useRef<number | undefined>(undefined);
  const active = history.entries[history.cursor]!;
  if (!same(active, current)) {
    const target = pending.current;
    if (target !== undefined && same(history.entries[target]!, current)) {
      pending.current = undefined;
      setHistory({ ...history, cursor: target });
    } else if (target === undefined) {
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
      state.sessions.some(
        (session) =>
          session.sessionId === entry.sessionId && session.workspaceId === entry.workspaceId,
      )) &&
    options.available?.(entry) !== false;
  const find = (step: number) => {
    let skipped = false;
    for (
      let index = history.cursor + step;
      index >= 0 && index < history.entries.length;
      index += step
    ) {
      const entry = history.entries[index]!;
      if (!available(entry)) {
        skipped = true;
        continue;
      }
      if (!same(entry, current)) {
        return { index, skipped };
      }
    }
    return { index: -1, skipped };
  };
  const back = find(-1),
    forward = find(1);
  const move = (destination: { index: number; skipped: boolean }) => {
    if (destination.skipped) {
      options.notice?.('已跳过不再可用的页面或任务。');
    }
    if (destination.index < 0) {
      return;
    }
    pending.current = destination.index;
    void Promise.resolve(navigate(history.entries[destination.index]!))
      .then((accepted) => {
        if (accepted === false) {
          pending.current = undefined;
        }
      })
      .catch(() => {
        pending.current = undefined;
        options.notice?.('页面暂时无法恢复，请重新选择。');
      });
  };
  return {
    canBack: back.index >= 0,
    canForward: forward.index >= 0,
    goBack: () => move(back),
    goForward: () => move(forward),
  };
}
