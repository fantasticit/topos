import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState } from '@/app/composition/app-state.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

describe('对话输入框里的发送方式', () => {
  it('设置页只管理应用快捷键，不再摆对话发送方式', () => {
    render(
      <AppSettings
        scheme={initialState().scheme}
        composerSendShortcut="modifier-enter"
        onSaveComposerSendShortcut={vi.fn()}
        dispatch={() => undefined}
      />,
    );
    fireEvent.click(document.querySelector('[data-settings-pane="shortcuts"]') as Element);
    expect(document.querySelector('[data-composer-settings]')).toBeNull();
  });

  it('在对话输入框修改发送方式，并保存到桌面宿主', async () => {
    const host = createFakeHost();
    const call = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'model.list') {
        return { currentId: 'm1', profiles: [{ id: 'm1', displayName: '模型' }] };
      }
      if (method === 'desktop.settings') {
        return { nameSkipped: true, workspaceId: 'main' };
      }
      return call(method, params);
    };
    render(<App bridge={host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(document.querySelector('[data-composer-shortcut]')).not.toBeNull();
    });
    const sendButton = document.querySelector('[data-composer-send]');
    const shortcutButton = document.querySelector('[data-composer-shortcut]');
    expect(sendButton?.nextElementSibling).toBe(shortcutButton);
    /*
     * 守的是「这颗按钮带一枚图标」，不是「带哪一枚」。
     *
     * 原先断言的是 `.lucide-chevron-down`——图标库自己生成的 class，换库当场全断，
     * 而且它本来就越过了本仓「测行为不测表现层」那条线：具体哪一枚图标是表现层的事。
     */
    expect(shortcutButton?.querySelector('svg')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-composer-shortcut]') as Element);
    fireEvent.click(document.querySelector('input[value="modifier-enter"]') as Element);

    await waitFor(() => {
      expect(host.calls).toContainEqual({
        method: 'desktop.remember-composer-shortcut',
        params: { shortcut: 'modifier-enter' },
      });
    });
  });
});
