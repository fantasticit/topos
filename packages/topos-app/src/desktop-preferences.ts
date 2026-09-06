import { useEffect } from 'react';

import { reportTo } from './app-flows.js';
import {
  canControlDesktopSystem,
  setBackgroundEnabled,
  setKeepAwake,
  type DesktopSystemGlobals,
} from './desktop-system.js';
import { rememberDesktopPreference } from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import type { LiveAction } from './live-state.js';

type Dispatch = (action: LiveAction) => void;

export function desktopPreferencePortsOf(
  bridge: HostBridge | undefined,
  dispatch: Dispatch,
): {
  readonly onSaveKeepAwake?: (enabled: boolean) => Promise<void>;
  readonly onSaveClientNotifications?: (enabled: boolean) => Promise<void>;
} {
  if (bridge === undefined) {
    return {};
  }
  return {
    onSaveKeepAwake: async (enabled) => saveKeepAwake(bridge, dispatch, enabled),
    onSaveClientNotifications: async (enabled) => {
      await rememberDesktopPreference(bridge, 'client-notifications', enabled);
      dispatch({ type: 'hydrate', clientNotifications: enabled });
    },
  };
}

/**
 * 把唤醒锁与后台开关按**正确的先后**推到壳里。
 *
 * 顺序不是风格问题，是**护栏的方向**：`set_background_enabled` 在 `enabled === true`
 * 这一档要求此刻手里已经握着唤醒锁（`background_activation_allowed`）。于是
 *
 *  - 开启必须「先拿锁、再开后台」；
 *  - 关闭必须「先撤后台、再放锁」。
 *
 * 反过来的那一半会被护栏当场拒绝。**在回滚路径上这个拒绝只能被咽掉**——那里已经在
 * 处理另一个错误了——于是留下的是一台**开关显示为开、后台其实是关**的机器：用户关窗，
 * 壳照 `CloseBehavior::Exit` 把后台服务连同正在跑的任务一起杀掉，而这正是这个设置
 * 承诺要挡住的事，界面上还看不出任何异常。
 *
 * 两个方向共用这一份，是为了让「顺序」只有一个落点：调用方各写各的，第二个人就会
 * 把它写反，而写反的代价上面那段已经说清楚了。
 */
async function applyDesktopBackground(
  globals: DesktopSystemGlobals,
  enabled: boolean,
): Promise<void> {
  if (enabled) {
    await setKeepAwake(globals, true);
    await setBackgroundEnabled(globals, true);
    return;
  }
  await setBackgroundEnabled(globals, false);
  await setKeepAwake(globals, false);
}

async function saveKeepAwake(bridge: HostBridge, dispatch: Dispatch, enabled: boolean) {
  const controllable = canControlDesktopSystem(window);
  /*
   * **唤醒锁先于偏好，关窗策略后于偏好。**这个次序不是随手排的，两头各钉着一条用例：
   * 系统连锁都拿不到时一个字都不许写进偏好；而关窗策略提交失败时，已经写下的那一笔
   * 必须撤回来。中间这一步失败要能分辨"写过没有"，`persisted` 就是为它留的。
   */
  if (controllable) {
    await setKeepAwake(window, enabled);
  }
  let persisted = false;
  try {
    await rememberDesktopPreference(bridge, 'background', enabled);
    persisted = true;
    if (controllable) {
      await setBackgroundEnabled(window, enabled);
    }
  } catch (error) {
    if (persisted) {
      await rememberDesktopPreference(bridge, 'background', !enabled).catch(() => undefined);
    }
    if (controllable) {
      await applyDesktopBackground(window, !enabled).catch(() => undefined);
    }
    throw error;
  }
  dispatch({ type: 'hydrate', keepAwake: enabled });
}

export function useDesktopBackgroundSynchronization(input: {
  readonly bridge: HostBridge | undefined;
  readonly bootstrapped: boolean;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): void {
  const { bridge, bootstrapped, dispatch, enabled } = input;
  useEffect(() => {
    if (!bootstrapped || !canControlDesktopSystem(window)) {
      return;
    }
    void synchronizeDesktopBackground({
      globals: window,
      bridge,
      enabled,
      dispatch,
    }).catch(reportTo(dispatch));
  }, [bridge, bootstrapped, enabled, dispatch]);
}

export async function synchronizeDesktopBackground(input: {
  readonly globals: DesktopSystemGlobals;
  readonly bridge: HostBridge | undefined;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): Promise<void> {
  try {
    await applyDesktopBackground(input.globals, input.enabled);
  } catch (error) {
    if (input.enabled) {
      if (input.bridge !== undefined) {
        await rememberDesktopPreference(input.bridge, 'background', false).catch(() => undefined);
      }
      await applyDesktopBackground(input.globals, false).catch(() => undefined);
      input.dispatch({ type: 'hydrate', keepAwake: false });
    }
    throw error;
  }
}
