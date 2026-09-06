import { describe, expect, it, vi } from 'vitest';

import { synchronizeDesktopBackground } from '@/desktop-preferences.js';
import type { DesktopSystemGlobals } from '@/desktop-system.js';
import type { HostBridge } from '@/host-bridge.js';

describe('桌面后台偏好恢复', () => {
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
});
