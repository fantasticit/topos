/**
 * **窗口是不是最大化，只有系统说了算。**
 *
 * 自绘窗控中间那颗要在「最大化」与「向下还原」之间切。改变最大化状态的途径远不止点
 * 这颗按钮：双击标题栏、`Win` + `↑`、把窗口拖到屏幕顶边吸附、外接显示器插拔重排。
 * 因此不能在点击回调里翻一个本地布尔——那样除了自己那一颗，其余途径一律对不上。
 *
 * 判据只有一处：向系统问 `isMaximized()`。事件只是**重新去问**的触发器。
 */
import { describe, expect, it } from 'vitest';

import {
  readWindowMaximized,
  watchWindowMaximized,
  type WindowControlGlobals,
} from '@/platform/desktop/window-controls.js';

/** 一个可被外力改状态的假窗口：`maximize()` 之外的途径全都长这样。 */
function fakeShell(initial: boolean) {
  const resizeHandlers: (() => void)[] = [];
  let unlistened = 0;
  let maximized = initial;
  const globals = {
    __TAURI__: {
      window: {
        getCurrentWindow: () => ({
          minimize: async () => undefined,
          toggleMaximize: async () => undefined,
          close: async () => undefined,
          isMaximized: async () => maximized,
          onResized: async (handler: () => void) => {
            resizeHandlers.push(handler);
            return () => {
              unlistened += 1;
            };
          },
        }),
      },
    },
  } as unknown as WindowControlGlobals;
  return {
    globals,
    unlistenCount: () => unlistened,
    /** 系统侧的状态变了（吸附、快捷键、显示器重排），随后窗口收到一次 resize。 */
    async systemChangedTo(next: boolean) {
      maximized = next;
      for (const handler of [...resizeHandlers]) {
        handler();
      }
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('读取窗口的最大化状态', () => {
  it('问的是系统，不是本地记的那一份', async () => {
    expect(await readWindowMaximized(fakeShell(true).globals)).toBe(true);
    expect(await readWindowMaximized(fakeShell(false).globals)).toBe(false);
  });

  it('不在桌面壳里时当作没最大化，不抛异常', async () => {
    expect(await readWindowMaximized({})).toBe(false);
  });
});

describe('跟住窗口的最大化状态', () => {
  it('较早发出的查询最后返回时，不覆盖较新的窗口状态', async () => {
    const pending: ((value: boolean) => void)[] = [];
    let resized: (() => void) | undefined;
    const globals = {
      __TAURI__: {
        window: {
          getCurrentWindow: () => ({
            isMaximized: () =>
              new Promise<boolean>((resolve) => {
                pending.push(resolve);
              }),
            onResized: async (handler: () => void) => {
              resized = handler;
              return () => undefined;
            },
          }),
        },
      },
    } as unknown as WindowControlGlobals;
    const seen: boolean[] = [];
    const stop = watchWindowMaximized(globals, (value) => seen.push(value));
    resized?.();
    expect(pending).toHaveLength(2);

    pending[1]?.(true);
    await Promise.resolve();
    await Promise.resolve();
    pending[0]?.(false);
    await Promise.resolve();
    await Promise.resolve();
    stop();

    expect(seen).toEqual([true]);
  });

  it('订阅上来先给一次当前状态', async () => {
    const shell = fakeShell(true);
    const seen: boolean[] = [];

    const stop = watchWindowMaximized(shell.globals, (value) => seen.push(value));
    await shell.systemChangedTo(true);
    stop();

    expect(seen).toEqual([true]);
  });

  it('没人点那颗按钮、窗口被系统改成最大化时照样跟上', async () => {
    const shell = fakeShell(false);
    const seen: boolean[] = [];

    const stop = watchWindowMaximized(shell.globals, (value) => seen.push(value));
    await shell.systemChangedTo(false);
    await shell.systemChangedTo(true);
    await shell.systemChangedTo(false);
    stop();

    // 中间那次 resize 没有改变状态（例如拖边框改大小），不该多报一次。
    expect(seen).toEqual([false, true, false]);
  });

  it('退订之后不再上报，并且把系统那条监听也摘掉', async () => {
    const shell = fakeShell(false);
    const seen: boolean[] = [];

    const stop = watchWindowMaximized(shell.globals, (value) => seen.push(value));
    await shell.systemChangedTo(false);
    stop();
    await shell.systemChangedTo(true);

    expect(seen).toEqual([false]);
    expect(shell.unlistenCount()).toBe(1);
  });
});
