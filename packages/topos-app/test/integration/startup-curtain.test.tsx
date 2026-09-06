/**
 * 启动过渡页出现与消失的时机。
 *
 * 判据落在**它在不在 DOM 里**，不在它长什么样：这一屏的全部意义是"该盖的时候盖住、
 * 不该盖的时候一眼都别闪"，而那是个可观察的行为。
 *
 * 时间用假时钟推，不睡墙钟。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 一个"已经连上了"的替身：这一屏只关心 bridge 在不在，它答什么无所谓。 */
function connectedBridge(): HostBridge {
  return {
    call: async () => undefined,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  };
}

const curtain = () => document.querySelector('[data-startup-curtain]');

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // 这个仓库不装全局清理，各用例自己收——不收的话下一条会看见上一条留下的 DOM，
  // 而"幕布在不在"正是本文件唯一的判据。
  cleanup();
  vi.useRealTimers();
});

describe('启动过渡页', () => {
  it('还没连上后台服务、且已经等过阈值时盖住界面', () => {
    render(<App />);

    expect(curtain()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(curtain()).not.toBeNull();
  });

  it('阈值之内不画——快的机器上它一眼都不该闪', () => {
    render(<App />);

    act(() => {
      vi.advanceTimersByTime(199);
    });

    expect(curtain()).toBeNull();
  });

  it('一开始就连得上时，一次都不出现', () => {
    render(<App bridge={connectedBridge()} />);

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(curtain()).toBeNull();
  });
});
