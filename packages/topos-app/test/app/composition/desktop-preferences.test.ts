import { describe, expect, it, vi } from 'vitest';

import {
  desktopPreferencePortsOf,
  synchronizeDesktopBackground,
} from '@/app/composition/desktop-preferences.js';
import type { DesktopSystemGlobals } from '@/platform/desktop/desktop-system.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('桌面后台偏好恢复', () => {
  it('桌宠独立运行偏好保存失败时撤回壳层状态', async () => {
    const invoke = vi.fn(async () => undefined);
    const bridge = {
      call: vi.fn(async () => {
        throw new Error('REMEMBER_FAILED');
      }),
    } as unknown as HostBridge;
    const dispatch = vi.fn();
    window.__TAURI_INTERNALS__ = { invoke };

    try {
      const ports = desktopPreferencePortsOf(bridge, dispatch, []);
      await expect(ports.onSavePetIndependent?.(true)).rejects.toThrow('REMEMBER_FAILED');
    } finally {
      delete window.__TAURI_INTERNALS__;
    }

    expect(invoke.mock.calls).toEqual([
      ['set_desktop_pet_independent', { enabled: true }],
      ['set_desktop_pet_independent', { enabled: false }],
    ]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('关窗策略提交失败时直接释放已经取得的唤醒锁', async () => {
    const invoke = vi.fn(async (command: string, args?: unknown) => {
      if (
        command === 'set_background_enabled' &&
        (args as { enabled?: boolean } | undefined)?.enabled === true
      ) {
        throw new Error('BACKGROUND_COMMIT_FAILED');
      }
      return undefined;
    });
    const bridge = {
      call: vi.fn(async () => undefined),
    } as unknown as HostBridge;
    const dispatch = vi.fn();

    await expect(
      synchronizeDesktopBackground({
        globals: { __TAURI_INTERNALS__: { invoke } } satisfies DesktopSystemGlobals,
        bridge,
        enabled: true,
        dispatch,
      }),
    ).rejects.toThrow('BACKGROUND_COMMIT_FAILED');

    expect(invoke.mock.calls).toEqual([
      ['set_keep_awake', { enabled: true }],
      ['set_background_enabled', { enabled: true }],
      ['set_background_enabled', { enabled: false }],
      ['set_keep_awake', { enabled: false }],
    ]);
    expect(bridge.call).toHaveBeenCalledWith('desktop.remember-background', { enabled: false });
    expect(dispatch).toHaveBeenCalledWith({ type: 'hydrate', keepAwake: false });
  });

  /**
   * **回滚回"开"的时候，锁必须先拿回来。**
   *
   * 关闭这条路上唤醒锁已经先放掉了。偏好写不进去要回滚回"开"时，若先调
   * `set_background_enabled(true)`，壳侧的 `background_activation_allowed` 会因为
   * 此刻没有锁而拒绝——而回滚路径只能把这个拒绝咽掉（它正在处理另一个错误）。
   * 留下的是一台**开关显示为开、后台其实是关**的机器：用户关窗，壳照
   * `CloseBehavior::Exit` 把后台服务连同正在跑的任务一起杀掉。
   *
   * 判据落在**两条命令谁先谁后**上，不是"回滚调用过它们"——后者在写反的顺序下
   * 照样绿，而写反正是要防的那一种。
   */
  it('关闭失败回滚时先取回唤醒锁再打开关窗策略', async () => {
    const invoke = vi.fn(async () => undefined);
    const bridge = {
      call: vi.fn(async () => {
        throw new Error('REMEMBER_FAILED');
      }),
    } as unknown as HostBridge;
    const dispatch = vi.fn();
    window.__TAURI_INTERNALS__ = { invoke };

    try {
      const ports = desktopPreferencePortsOf(bridge, dispatch, []);
      await expect(ports.onSaveKeepAwake?.(false)).rejects.toThrow('REMEMBER_FAILED');
    } finally {
      delete window.__TAURI_INTERNALS__;
    }

    expect(invoke.mock.calls).toEqual([
      ['set_keep_awake', { enabled: false }],
      ['set_keep_awake', { enabled: true }],
      ['set_background_enabled', { enabled: true }],
    ]);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
