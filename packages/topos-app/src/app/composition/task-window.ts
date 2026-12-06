import { useCallback } from 'react';

import type { UiSession } from '@/features/conversation/model/index.js';
import { initialState, type AppAction, type AppState } from './app-state.js';

/**
 * **任务窗口**（U20）：一扇只放一条任务的对话与输入框的窗口。
 *
 * 与主窗口共用同一套组合（转录、输入框、请求卡片都是同一份实现），差别只在这一处
 * 说清楚：开在哪条任务上、哪些界面动作在这扇窗口里不成立、任务什么时候算「没了」。
 * 窗口间的状态不在页面之间互传——两扇窗口连的是同一个后台服务，各自订阅、各自重读。
 */
export interface TaskWindowTarget {
  readonly workspaceId: string;
  readonly sessionId: string;
}

/** 页面地址里的任务位置（`task-window.rs` 的 `page_of`）；不是任务窗口时答 `undefined`。 */
export function taskWindowTargetOf(search: string): TaskWindowTarget | undefined {
  const params = new URLSearchParams(search);
  const workspaceId = params.get('workspaceId') ?? '';
  const sessionId = params.get('sessionId') ?? '';
  if (params.get('desktopSurface') !== 'task' || workspaceId === '' || sessionId === '') {
    return undefined;
  }
  return { workspaceId, sessionId };
}

/** 开窗即在这条任务的对话页上；没有侧栏。 */
export function taskWindowState(
  target: TaskWindowTarget,
  base: AppState = initialState(),
): AppState {
  return {
    ...base,
    workspaceId: target.workspaceId,
    currentSessionId: target.sessionId,
    route: 'transcript',
    sidebarCollapsed: true,
  };
}

/** 工作区组合的初始状态：给了就用给的，任务窗口开在它那条任务上，否则照常。 */
export function workspaceInitialState(input: {
  readonly initial?: AppState | undefined;
  readonly taskWindow?: TaskWindowTarget | undefined;
}): AppState {
  if (input.initial !== undefined) {
    return input.initial;
  }
  return input.taskWindow === undefined ? initialState() : taskWindowState(input.taskWindow);
}

/**
 * 这扇窗口里还成立的界面动作；不成立的答 `undefined`（丢掉）。
 *
 * 换任务、换工作区、离开对话页、新建任务、展开侧栏、打开设置与命令面板都属于主窗口：
 * 任务窗口只看这一条。填输入框那一档缺省会跳到起始页，这里改成留在原地。
 */
export function taskWindowAction(
  target: TaskWindowTarget,
  action: AppAction,
): AppAction | undefined {
  switch (action.type) {
    case 'select-session':
      return action.sessionId === target.sessionId ? action : undefined;
    case 'route':
      return action.route === 'transcript' ? action : undefined;
    case 'workspace':
      return action.workspaceId === target.workspaceId ? action : undefined;
    case 'sidebar':
      return action.collapsed ? action : undefined;
    case 'compose-prompt':
      return { ...action, keepRoute: true };
    case 'begin':
    case 'restore-location':
    case 'open-settings':
    case 'open-palette':
    case 'open-plugin-config':
      return undefined;
    default:
      return action;
  }
}

/** 主窗口原样放行；任务窗口过一遍 {@link taskWindowAction}。 */
export function useTaskWindowDispatch(
  dispatch: (action: AppAction) => void,
  target: TaskWindowTarget | undefined,
): (action: AppAction) => void {
  const workspaceId = target?.workspaceId;
  const sessionId = target?.sessionId;
  return useCallback(
    (action: AppAction) => {
      if (workspaceId === undefined || sessionId === undefined) {
        dispatch(action);
        return;
      }
      const kept = taskWindowAction({ workspaceId, sessionId }, action);
      if (kept !== undefined) {
        dispatch(kept);
      }
    },
    [dispatch, workspaceId, sessionId],
  );
}

/**
 * 这条任务在别处被归档或删除了：首轮拉取完成、连接在线，而任务清单里已经没有它。
 *
 * 只认「已经拉到清单之后不在」：还没连上、还没拉完时清单是空的，那不是任务没了。
 * 归档后被恢复，它重新出现在清单里，这一位随之回落。
 */
export function taskWindowGone(
  target: TaskWindowTarget | undefined,
  live: {
    readonly connected: boolean;
    readonly bootstrapped: boolean;
    readonly sessions: readonly Pick<UiSession, 'sessionId'>[];
  },
): boolean {
  return (
    target !== undefined &&
    live.connected &&
    live.bootstrapped &&
    !live.sessions.some((session) => session.sessionId === target.sessionId)
  );
}
