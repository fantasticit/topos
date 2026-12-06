import { useCallback, useMemo, useRef, useState } from 'react';

import type { TaskShortcutCommands } from '@/app/routing/use-app-shortcuts.js';
import type { TaskRowControls, TaskRowShortcut } from '@/features/conversation/index.js';
import {
  nextAttentionSessionId,
  type TaskViewFact,
  type UiSession,
} from '@/features/conversation/model/index.js';
import { shortcutLabel } from '@/features/preferences/index.js';
import type { AppShortcuts } from '@/features/preferences/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { sidebarHandlers } from './app-flows.js';
import type { AppAction, AppState } from './app-state.js';
import type { HostActions } from './host-actions.js';
import type { LiveAction } from './live-state.js';
import { useTaskRowActions } from './use-task-row-actions.js';
import { useTaskWindows } from './use-task-windows.js';
import { useUnviewedSessions } from './use-unviewed-sessions.js';

/**
 * 主窗口侧栏任务行的那一整份（U18 / U19 / U22）：未查看集合与角标、行上的整理动作、
 * 既有的归档 / 打开文件夹回调（`sidebarHandlers`），以及侧栏任务那几条快捷键。
 *
 * 「正在看」= 主窗口当前打开的那条（在对话页上时），加上开着任务窗口的那几条（U20）。
 *
 * 任务窗口里同样装配这一份（同一个组合根），但它没有侧栏：`mainWindow` 为否时不碰角标、
 * 不订任务窗口名单、不给「在新窗口打开」。
 */
export function useSidebarTasks(props: {
  readonly mainWindow?: boolean | undefined;
  readonly bridge: HostBridge | undefined;
  readonly state: Pick<AppState, 'workspaceId' | 'currentSessionId' | 'route' | 'appShortcuts'>;
  readonly sessions: readonly UiSession[];
  readonly dispatchLive: (action: LiveAction) => void;
  readonly actions: HostActions | undefined;
  readonly dispatch: (action: AppAction) => void;
}) {
  const { state, actions, dispatch, sessions } = props;
  const mainWindow = props.mainWindow !== false;
  const { windowed, openInWindow } = useTaskWindows(mainWindow, props.dispatchLive);
  const current = state.route === 'transcript' ? state.currentSessionId : null;
  const viewing = useMemo(
    () => new Set(current === null ? windowed : [current, ...windowed]),
    [current, windowed],
  );
  const { unviewed, markRead } = useUnviewedSessions(sessions, viewing, mainWindow);
  const rowActions = useTaskRowActions(props.bridge, state.workspaceId, props.dispatchLive);
  const [renameRequest, setRenameRequest] = useState<TaskRowControls['renameRequest']>();
  const consumeRenameRequest = useCallback(() => setRenameRequest(undefined), []);
  const shortcutLabels = useMemo(() => rowShortcutLabels(state.appShortcuts), [state.appShortcuts]);
  const taskRowControls = useMemo<TaskRowControls>(
    () => ({
      ...rowActions,
      isUnviewed: (sessionId: string) => unviewed.has(sessionId),
      markRead,
      openInWindow,
      shortcutLabels,
      renameRequest,
      consumeRenameRequest,
    }),
    [
      rowActions,
      unviewed,
      markRead,
      openInWindow,
      shortcutLabels,
      renameRequest,
      consumeRenameRequest,
    ],
  );
  const handlers = useMemo(
    () => sidebarHandlers(actions, (next) => dispatch({ type: 'sessions', sessions: next })),
    [actions, dispatch],
  );
  /*
   * 「更新时间」= 任务事实里的最近活动时刻。事实由侧栏读（它在任务管理上下文里），读到即
   * 报上来；按键时才取，存在 ref 里，不为它重渲染。还没报上来时为空表，排序退回创建时间。
   */
  const activityAt = useRef<ReadonlyMap<string, number>>(new Map());
  const onTaskFacts = useCallback((facts: readonly TaskViewFact[]) => {
    activityAt.current = new Map(
      facts.flatMap((fact) =>
        fact.activityAt === undefined ? [] : [[fact.ref.sessionId, fact.activityAt] as const],
      ),
    );
  }, []);
  const sidebarProps = useMemo(
    () => ({ ...handlers, taskRowControls, onTaskFacts }),
    [handlers, taskRowControls, onTaskFacts],
  );
  const selected = state.currentSessionId;
  const taskCommands = useMemo<TaskShortcutCommands>(
    () => ({
      nextAttention: () => {
        const target = nextAttentionSessionId(sessions, unviewed, selected, activityAt.current);
        if (target !== undefined) {
          dispatch({ type: 'select-session', sessionId: target });
        }
      },
      renameTask: () => {
        if (selected !== null && rowActions?.rename !== undefined) {
          setRenameRequest((last) => ({ sessionId: selected, nonce: (last?.nonce ?? 0) + 1 }));
        }
      },
      archiveTask: () => {
        if (selected !== null) {
          handlers.onArchiveSession?.(selected);
        }
      },
      switchTask: (slot: number) => {
        const target = sidebarTaskAt(slot);
        if (target !== undefined) {
          dispatch({ type: 'select-session', sessionId: target });
        }
      },
      openInWindow: () => {
        const target = sessions.find((one) => one.sessionId === selected);
        if (target !== undefined) {
          openInWindow?.(target);
        }
      },
    }),
    [sessions, unviewed, selected, rowActions, handlers, dispatch, openInWindow],
  );
  return { sidebarProps, unviewed, taskRowControls, taskCommands };
}

function rowShortcutLabels(shortcuts: AppShortcuts): Partial<Record<TaskRowShortcut, string>> {
  const labels: Partial<Record<TaskRowShortcut, string>> = {};
  if (shortcuts.renameTask !== 'none') {
    labels.rename = shortcutLabel(shortcuts.renameTask);
  }
  if (shortcuts.archiveTask !== 'none') {
    labels.archive = shortcutLabel(shortcuts.archiveTask);
  }
  if (shortcuts.openInWindow !== 'none') {
    labels.openInWindow = shortcutLabel(shortcuts.openInWindow);
  }
  return labels;
}

/**
 * 侧栏里自上而下第 `slot` 个任务行（1 起）。按屏幕上的顺序取——置顶组、各分组的排列
 * 都只在侧栏渲染里决定，这里不另算一份，免得两处对「第几个」的理解不一样。
 */
function sidebarTaskAt(slot: number): string | undefined {
  const rows = document.querySelectorAll<HTMLElement>('[data-sidebar="true"] [data-session]');
  return rows[slot - 1]?.dataset.session;
}
