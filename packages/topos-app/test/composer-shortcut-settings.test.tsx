import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSettings } from '@/AppSettings.js';
import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { settingsPanelPropsOf } from '@/settings-panel.js';
import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

describe('设置里的快捷键页', () => {
  it('选择 Enter 发送会交出新的快捷键设置', () => {
    const onSave = vi.fn();
    render(
      <AppSettings
        scheme={initialState().scheme}
        composerSendShortcut="modifier-enter"
        onSaveComposerSendShortcut={onSave}
        dispatch={() => undefined}
      />,
    );
    fireEvent.click(document.querySelector('[data-settings-pane="shortcuts"]') as Element);
    fireEvent.click(document.querySelector('input[value="enter"]') as Element);

    expect(onSave).toHaveBeenCalledWith('enter');
  });

  it('设置面板会同时更新当前界面并请求持久化', () => {
    const dispatch = vi.fn();
    const persist = vi.fn();
    const state = initialState();
    render(
      <AppSettings
        {...settingsPanelPropsOf(state, dispatch, {
          models: [],
          currentModelId: null,
          lastError: '',
          userName: '',
          onSaveModel: () => undefined,
          onSaveName: () => undefined,
          onSaveComposerSendShortcut: persist,
        })}
      />,
    );
    fireEvent.click(document.querySelector('[data-settings-pane="shortcuts"]') as Element);
    fireEvent.click(document.querySelector('input[value="enter"]') as Element);

    expect(dispatch).toHaveBeenCalledWith({
      type: 'composer-send-shortcut',
      shortcut: 'enter',
    });
    expect(persist).toHaveBeenCalledWith('enter');
  });

  it('应用装配点把快捷键选择保存到桌面宿主', async () => {
    const host = createFakeHost();
    render(<App bridge={host} initial={{ ...initialState(), overlay: 'settings' }} />);
    await waitFor(() => {
      expect(document.querySelector('[data-settings-pane="shortcuts"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-settings-pane="shortcuts"]') as Element);
    fireEvent.click(document.querySelector('input[value="enter"]') as Element);

    await waitFor(() => {
      expect(host.calls).toContainEqual({
        method: 'desktop.remember-composer-shortcut',
        params: { shortcut: 'enter' },
      });
    });
  });
});
