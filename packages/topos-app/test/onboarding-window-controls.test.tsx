/**
 * Windows 无系统标题栏时，首次引导也必须保留窗口控制区。
 *
 * 引导层覆盖整个 AppShell；只在工作栏里画窗控，会让全新安装无法用鼠标关闭窗口。
 * 这里钉住真实组合：Windows Tauri 壳 + 缺少工作区的全屏引导。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { Onboarding } from '@/Onboarding.js';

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

function renderOnboarding() {
  return render(
    <Onboarding
      displayName="老赵"
      workspaces={[]}
      models={[{ id: 'm1', name: 'm1' } as never]}
      onSaveName={() => undefined}
      onSkipName={() => undefined}
      onCreateWorkspace={() => undefined}
      onSaveModel={() => undefined}
    />,
  );
}

describe('首次引导覆盖主界面时仍保留原生窗口动作', () => {
  it('Windows 壳里三颗窗控位于引导层内并接到当前窗口', async () => {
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

    const view = renderOnboarding();
    const onboarding = view.container.querySelector('[data-onboarding]');
    const controls = Array.from(
      onboarding?.querySelectorAll<HTMLElement>('[data-window-control]') ?? [],
    );

    expect(controls.map((one) => one.getAttribute('data-window-control'))).toEqual([
      'minimize',
      'toggle-maximize',
      'close',
    ]);

    const user = userEvent.setup();
    for (const control of controls) {
      await user.click(control);
    }
    expect(calls).toEqual([
      ['plugin:window|minimize', { label: 'main' }],
      ['plugin:window|toggle_maximize', { label: 'main' }],
      ['plugin:window|close', { label: 'main' }],
    ]);
  });

  it('浏览器里的引导页不伪造系统窗控', () => {
    const view = renderOnboarding();

    expect(view.container.querySelector('[data-window-controls]')).toBeNull();
  });
});
