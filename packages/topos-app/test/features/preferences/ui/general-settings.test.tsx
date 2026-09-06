import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeneralCenter } from '@/features/preferences/ui/GeneralCenter.js';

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

  /**
   * **浏览器里的通知授权是真能用的，别把它一起关掉。**
   *
   * `desktopSystemState` 在没有壳的环境里照样从 `Notification.permission` 读出真实
   * 状态，`requestDesktopNotificationPermission` 也留着 `Notification.requestPermission`
   * 那条分支。一旦把「去授权」按钮的渲染条件绑上 `available`，浏览器那条路就成了
   * 死代码——而它此前是工作的。
   *
   * 判据落在**那次授权请求有没有真的发出去**上，不落在按钮长什么样。
   */
  it('浏览器里仍然发得出通知授权请求', async () => {
    const requestPermission = vi.fn(async () => 'granted');
    const previous = Reflect.get(window, 'Notification');
    Reflect.set(window, 'Notification', { permission: 'default', requestPermission });
    try {
      const view = render(
        <GeneralCenter keepAwake={false} clientNotifications onSaveName={() => undefined} />,
      );
      /*
       * 等的是**授权入口真的出现**，不是那个位置上有东西：加载完成之前那里挂着一个
       * 只读标签，`querySelector` 立刻就能拿到它——点上去什么都不会发生，用例便会
       * 因为"点早了"而红，指向的原因与真正的缺陷毫无关系。
       */
      const entry = await waitFor(() => {
        const found = view.container.querySelector('button[data-notification-permission]');
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      await userEvent.click(entry);
      expect(requestPermission).toHaveBeenCalled();
    } finally {
      Reflect.set(window, 'Notification', previous);
    }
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
