import { describe, expect, it, vi } from 'vitest';

import {
  desktopSystemState,
  requestDesktopNotificationPermission,
  setAutostart,
  setBackgroundEnabled,
  setDesktopPetIndependent,
  setKeepAwake,
} from '@/platform/desktop/desktop-system.js';

describe('桌面系统能力', () => {
  it('没有桌面壳时明确返回不可用', async () => {
    await expect(desktopSystemState({})).resolves.toEqual({
      available: false,
      autostart: false,
      notificationPermission: 'unavailable',
    });
  });

  it('通过桌面壳读取系统事实', async () => {
    const invoke = vi.fn(async (command: string) => {
      expect(command).toBe('desktop_system_state');
      return { autostart: true, notificationPermission: 'granted' };
    });

    await expect(desktopSystemState({ __TAURI_INTERNALS__: { invoke } })).resolves.toEqual({
      available: true,
      autostart: true,
      notificationPermission: 'granted',
    });
  });

  it('所有修改都走窄命令，且使用结构化参数', async () => {
    const invoke = vi.fn(async () => undefined);
    const globals = { __TAURI_INTERNALS__: { invoke } };

    await setKeepAwake(globals, true);
    await setBackgroundEnabled(globals, true);
    await setDesktopPetIndependent(globals, true);
    await setAutostart(globals, false);
    await requestDesktopNotificationPermission(globals);

    expect(invoke.mock.calls).toEqual([
      ['set_keep_awake', { enabled: true }],
      ['set_background_enabled', { enabled: true }],
      ['set_desktop_pet_independent', { enabled: true }],
      ['set_autostart', { enabled: false }],
      ['request_notification_permission'],
    ]);
  });
});
