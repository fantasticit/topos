import { useEffect } from 'react';

import { rememberDesktopPreference } from '@/features/preferences/data/index.js';
import {
  canControlDesktopSystem,
  setBackgroundEnabled,
  setDesktopPetIndependent,
  setKeepAwake,
  type DesktopSystemGlobals,
} from '@/platform/desktop/desktop-system.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { reportTo } from '@/shared/lib/report-error.js';
type DesktopPreferenceAction =
  | {
      readonly type: 'hydrate';
      readonly keepAwake?: boolean;
      readonly clientNotifications?: boolean;
      readonly petIndependent?: boolean;
    }
  | { readonly type: 'error'; readonly message: string };

type Dispatch = (action: DesktopPreferenceAction) => void;

export function desktopPreferencePortsOf(
  bridge: HostBridge | undefined,
  dispatch: Dispatch,
  capabilities: readonly CapabilityRow[],
): {
  readonly desktopPetEnabled: boolean;
  readonly onSaveKeepAwake?: (enabled: boolean) => Promise<void>;
  readonly onSaveClientNotifications?: (enabled: boolean) => Promise<void>;
  readonly onSavePetIndependent?: (enabled: boolean) => Promise<void>;
} {
  const desktopPetEnabled = capabilities.some(
    (capability) => capability.id === 'desktop-pet' && capability.enabled,
  );
  if (bridge === undefined) {
    return { desktopPetEnabled };
  }
  return {
    desktopPetEnabled,
    onSaveKeepAwake: async (enabled) => saveKeepAwake(bridge, dispatch, enabled),
    onSaveClientNotifications: async (enabled) => {
      await rememberDesktopPreference(bridge, 'client-notifications', enabled);
      dispatch({ type: 'hydrate', clientNotifications: enabled });
    },
    ...(canControlDesktopSystem(window)
      ? {
          onSavePetIndependent: async (enabled: boolean) => {
            await setDesktopPetIndependent(window, enabled);
            try {
              await rememberDesktopPreference(bridge, 'pet-independent', enabled);
            } catch (error) {
              await setDesktopPetIndependent(window, !enabled).catch(() => undefined);
              throw error;
            }
            dispatch({ type: 'hydrate', petIndependent: enabled });
          },
        }
      : {}),
  };
}

/**
 * 把唤醒锁与后台开关按**正确的先后**推到壳里。
 *
 * 两个方向的理由**不一样**，别把它们当成一条对称的规矩：
 *
 *  - **开启必须「先拿锁、再开后台」，这一条是硬的。** `set_background_enabled` 只在
 *    `enabled === true` 这一档查唤醒锁（`lib.rs` 的 `background_activation_allowed`），
 *    顺序反了会被**当场拒绝**。而在回滚路径上这个拒绝只能被咽掉——那里已经在处理另一个
 *    错误了——留下的是一台**开关显示为开、后台其实是关**的机器：用户关窗，壳照
 *    `CloseBehavior::Exit` 把后台服务连同正在跑的任务一起杀掉，界面上看不出任何异常。
 *  - **关闭「先撤后台、再放锁」，这一条是软的。** 关闭方向没有任何护栏，写反了不会被
 *    拒绝。它仍然值得守：先放锁会留下一个「锁已经放了、后台还标记着开」的窗口，机器
 *    可能恰好在这期间睡下去。
 *
 * **这一份不是全仓唯一的落点。** `saveKeepAwake` 的正向路径刻意不走它——那条路要把
 * `rememberDesktopPreference` 夹在两个开关中间（两头各钉着一条用例：系统连锁都拿不到
 * 时一个字都不许写；关窗策略提交失败时已写下的那一笔必须撤回）。这里收敛的是**回滚与
 * 启动恢复**这两条一次推两个开关的路。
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

export function useDesktopPetIndependentSynchronization(input: {
  readonly bootstrapped: boolean;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): void {
  const { bootstrapped, dispatch, enabled } = input;
  useEffect(() => {
    if (!bootstrapped || !canControlDesktopSystem(window)) {
      return;
    }
    void setDesktopPetIndependent(window, enabled).catch(reportTo(dispatch));
  }, [bootstrapped, dispatch, enabled]);
}

export function useDesktopPreferenceSynchronization(input: {
  readonly bridge: HostBridge | undefined;
  readonly bootstrapped: boolean;
  readonly keepAwake: boolean;
  readonly petIndependent: boolean;
  readonly dispatch: Dispatch;
}): void {
  useDesktopBackgroundSynchronization({
    bridge: input.bridge,
    bootstrapped: input.bootstrapped,
    enabled: input.keepAwake,
    dispatch: input.dispatch,
  });
  useDesktopPetIndependentSynchronization({
    bootstrapped: input.bootstrapped,
    enabled: input.petIndependent,
    dispatch: input.dispatch,
  });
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
