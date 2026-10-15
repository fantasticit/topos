import { useCallback, useMemo } from 'react';

import type { HostBridge } from '../../platform/host/host-bridge.js';
import { createHostActions, type HostActions } from './host-actions.js';
import { refreshPluginCommands } from './host-commands.js';
import type { LiveAction } from './live-state.js';

/**
 * 界面能对宿主做的那些事，**绑好当前工作区**再交给组件。
 *
 * 工作区取 `openedWorkspaceId`（已经打开的那个**事实**），而不是用户点选的那个
 * （**意图**）——两者在切换过程中会有一瞬不同，那一瞬发出的请求会带上一个还没
 * 打开的标识，于是界面上出现 A 的正文配 B 的名字。
 *
 * 还没打开任何工作区时给 `undefined`：那些入口于是根本不出现，而不是点下去才报错。
 */
export function useHostActions(
  bridge: HostBridge | undefined,
  openedWorkspaceId: string | null,
  dispatch: (action: LiveAction) => void,
): HostActions | undefined {
  return useMemo(
    () =>
      bridge === undefined || openedWorkspaceId === null
        ? undefined
        : createHostActions(bridge, openedWorkspaceId, dispatch),
    /*
     * `dispatch` 列进依赖里。它来自 `useReducer`，引用是稳定的，所以列进去**不会**
     * 让这份记忆多失效一次——省掉它换不来任何东西，只会让检查器每次都提醒一遍，
     * 而那种"已知无害"的告警积多了就没人再看告警了。
     */
    [bridge, openedWorkspaceId, dispatch],
  );
}

/**
 * 插件页错误提示里的「重试」：重读一次命令表。**不依赖已打开的工作区**——命令表是
 * 进程级的，一个工作区都没有时读失败也得重试得了。
 */
export function usePluginCommandsRetry(
  bridge: HostBridge | undefined,
  dispatch: (action: LiveAction) => void,
): (() => Promise<void>) | undefined {
  const retry = useCallback(
    () => (bridge === undefined ? Promise.resolve() : refreshPluginCommands(bridge, dispatch)),
    [bridge, dispatch],
  );
  return bridge === undefined ? undefined : retry;
}
