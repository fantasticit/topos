import { describe, expect, it } from 'vitest';

import { runWindowControl } from '@/platform/desktop/window-controls.js';

describe('沉浸式标题栏窗控', () => {
  it('三颗按钮分别触发当前窗口的原生动作', async () => {
    const calls: string[] = [];
    const currentWindow = {
      minimize: async () => void calls.push('minimize'),
      toggleMaximize: async () => void calls.push('toggle-maximize'),
      close: async () => void calls.push('close'),
    };
    const globals = {
      __TAURI__: {
        window: { getCurrentWindow: () => currentWindow },
      },
    };

    const results = [];
    for (const action of ['minimize', 'toggle-maximize', 'close'] as const) {
      results.push(await runWindowControl(globals, action));
    }

    expect(results).toEqual([true, true, true]);
    expect(calls).toEqual(['minimize', 'toggle-maximize', 'close']);
  });
});
