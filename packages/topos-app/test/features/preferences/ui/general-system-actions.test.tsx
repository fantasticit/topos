import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralCenter } from '@/features/preferences/ui/GeneralCenter.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('原生通知被拒绝后可打开系统设置，登录项开关等待原生写入后重新取状态', async () => {
  let autostart = false;
  const invoke = vi.fn(async (command: string, args?: { enabled: boolean }) => {
    if (command === 'set_autostart') {
      autostart = args!.enabled;
    }
    return command === 'desktop_system_state'
      ? { autostart, notificationPermission: 'denied' }
      : undefined;
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  render(<GeneralCenter keepAwake={false} clientNotifications onSaveName={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开系统通知设置' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('open_notification_settings', undefined));
  fireEvent.click(screen.getByRole('switch', { name: '登录后自动启动' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('set_autostart', { enabled: true }));
  await waitFor(() =>
    expect(
      screen.getByRole('switch', { name: '登录后自动启动' }).getAttribute('aria-checked'),
    ).toBe('true'),
  );
});
