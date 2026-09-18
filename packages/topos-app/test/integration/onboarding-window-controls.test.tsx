/** Windows 无系统标题栏时，窗控必须脱离所有业务浮层并始终可用。 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

const DEFAULT_UA = window.navigator.userAgent;
const WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';

afterEach(() => {
  cleanup();
  delete window.__TAURI_INTERNALS__;
  Object.defineProperty(window.navigator, 'userAgent', {
    value: DEFAULT_UA,
    configurable: true,
  });
});

describe('Windows 原生窗口动作', () => {
  it('有业务弹窗时仍在应用外层且接到当前窗口', async () => {
    const calls: [string, unknown][] = [];
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    const globals = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (command: string, args?: unknown) => Promise<unknown>;
      };
    };
    globals.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => void calls.push([command, args]),
    };

    const view = render(<App initial={{ ...initialState(), overlay: 'settings' }} />);
    // 设置页按需加载（`lazy-overlays.tsx`），要等它加载完。
    await waitFor(() => expect(document.querySelector('[data-overlay="settings"]')).not.toBeNull());
    const layer = document.querySelector('[data-native-window-controls]');
    const controls = Array.from(
      layer?.querySelectorAll<HTMLElement>('[data-window-control]') ?? [],
    );

    expect(layer?.parentElement).toBe(document.body);
    expect(view.container.contains(layer)).toBe(false);
    expect(controls.map((one) => one.getAttribute('data-window-control'))).toEqual([
      'minimize',
      'toggle-maximize',
      'close',
    ]);

    const user = userEvent.setup();
    for (const control of controls) {
      await user.click(control);
    }
    expect(calls).toContainEqual(['set_window_shortcut', { binding: 'alt|shift|KeyW' }]);
    /*
     * 只看**动作**。中间那颗要知道此刻该画「最大化」还是「向下还原」，会向当前窗口
     * 问一次 `is_maximized`——那是读，不是点下去做了什么，混进这条序列只会让它
     * 守不住自己要守的东西。
     */
    const actions = calls.filter(
      ([command]) => command.startsWith('plugin:window|') && !command.endsWith('|is_maximized'),
    );
    expect(actions).toEqual([
      ['plugin:window|minimize', { label: 'main' }],
      ['plugin:window|toggle_maximize', { label: 'main' }],
      ['plugin:window|close', { label: 'main' }],
    ]);
  });

  it('Windows 浏览器不伪造系统窗控', () => {
    Object.defineProperty(window.navigator, 'userAgent', { value: WIN_UA, configurable: true });
    const view = render(<App />);

    expect(view.container.querySelector('[data-native-window-controls]')).toBeNull();
    expect(document.querySelector('[data-native-window-controls]')).toBeNull();
  });
});
