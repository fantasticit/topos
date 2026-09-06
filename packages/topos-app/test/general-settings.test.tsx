import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeneralCenter } from '@/GeneralCenter.js';

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
});

describe('通用设置', () => {
  it('四项设置都接到各自的事实来源', async () => {
    const keepAwake = vi.fn(async () => undefined);
    const clientNotifications = vi.fn(async () => undefined);
    const invoke = vi.fn(async (command: string) => {
      if (command === 'desktop_system_state') {
        return { autostart: false, notificationPermission: 'default' };
      }
      if (command === 'request_notification_permission') {
        return 'granted';
      }
      return undefined;
    });
    window.__TAURI_INTERNALS__ = { invoke };
    const view = render(
      <GeneralCenter
        displayName="老赵"
        keepAwake={false}
        clientNotifications
        onSaveName={() => undefined}
        onSaveKeepAwake={keepAwake}
        onSaveClientNotifications={clientNotifications}
      />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-autostart]')?.hasAttribute('disabled')).toBe(
        false,
      );
    });
    await userEvent.click(view.container.querySelector('[data-keep-awake]') as HTMLElement);
    await userEvent.click(view.container.querySelector('[data-autostart]') as HTMLElement);
    await userEvent.click(
      view.container.querySelector('[data-notification-permission]') as HTMLElement,
    );
    await userEvent.click(
      view.container.querySelector('[data-client-notifications]') as HTMLElement,
    );

    expect(keepAwake).toHaveBeenCalledWith(true);
    expect(clientNotifications).toHaveBeenCalledWith(false);
    expect(invoke).toHaveBeenCalledWith('set_autostart', { enabled: true });
    expect(invoke).toHaveBeenCalledWith('request_notification_permission');
  });

  it('浏览器预览不伪装成支持系统登录项', async () => {
    const view = render(
      <GeneralCenter keepAwake={false} clientNotifications onSaveName={() => undefined} />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-autostart]')?.hasAttribute('disabled')).toBe(true);
    });
  });

  it('开机自启修改后重新读取系统事实', async () => {
    let reads = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === 'desktop_system_state') {
        reads += 1;
        return { autostart: reads > 1, notificationPermission: 'unavailable' };
      }
      return undefined;
    });
    window.__TAURI_INTERNALS__ = { invoke };
    const view = render(
      <GeneralCenter keepAwake={false} clientNotifications onSaveName={() => undefined} />,
    );
    const autostart = await waitFor(
      () => view.container.querySelector('[data-autostart]') as HTMLElement,
    );
    await waitFor(() => expect(autostart.getAttribute('aria-checked')).toBe('false'));
    await userEvent.click(autostart);
    await waitFor(() => expect(autostart.getAttribute('aria-checked')).toBe('true'));
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('持久化失败时在当前页面显示错误状态', async () => {
    const view = render(
      <GeneralCenter
        keepAwake={false}
        clientNotifications
        onSaveName={() => undefined}
        onSaveKeepAwake={async () => Promise.reject(new Error('WRITE_FAILED'))}
      />,
    );

    await waitFor(() => {
      expect(view.container.querySelector('[data-keep-awake]')?.hasAttribute('disabled')).toBe(
        false,
      );
    });
    await userEvent.click(view.container.querySelector('[data-keep-awake]') as HTMLElement);

    await waitFor(() => {
      expect(view.container.querySelector('.ant-alert-error')).not.toBeNull();
    });
  });
});
