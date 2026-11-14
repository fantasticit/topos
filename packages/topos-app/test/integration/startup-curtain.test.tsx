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
import { RpcError } from '@/platform/host/rpc-client.js';

/** 一个能答完首轮请求的替身。 */
function connectedBridge(): HostBridge {
  return {
    call: async (method) => (method === 'model.list' || method === 'desktop.settings' ? {} : []),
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
  it('通道已建立但首轮工作区尚未读完时仍遮住空界面', () => {
    let finishWorkspace = (_value: unknown): void => undefined;
    const pendingWorkspace = new Promise<unknown>((resolve) => {
      finishWorkspace = resolve;
    });
    const bridge: HostBridge = {
      ...connectedBridge(),
      call: async (method) => (method === 'workspace.list' ? pendingWorkspace : []),
    };
    render(<App bridge={bridge} />);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(curtain()).not.toBeNull();
    finishWorkspace([]);
  });

  it('首轮请求报连接故障后移走遮罩，让恢复提示可见', async () => {
    let fail = (_reason: Error): void => undefined;
    const pending = new Promise<unknown>((_resolve, reject) => {
      fail = reject;
    });
    const bridge: HostBridge = {
      ...connectedBridge(),
      call: async (method) => (method === 'workspace.list' ? pending : []),
    };
    render(<App bridge={bridge} />);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(curtain()).not.toBeNull();
    await act(async () => {
      fail(new Error('后台服务未应答'));
    });
    expect(document.querySelector('[data-host-error]')).not.toBeNull();
    expect(curtain()).toBeNull();
  });

  it('宿主明确拒绝首轮请求时移走遮罩，让操作错误可见', async () => {
    const bridge: HostBridge = {
      ...connectedBridge(),
      call: async (method) => {
        if (method === 'workspace.list') {
          throw new RpcError(-32000, '宿主拒绝');
        }
        return [];
      },
    };
    render(<App bridge={bridge} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(document.querySelector('[data-host-error]')).not.toBeNull();
    expect(curtain()).toBeNull();
  });

  it('还没连上后台服务、且已经等过阈值时盖住界面', () => {
    render(<App />);

    expect(curtain()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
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

  it('首轮数据在阈值内到齐时，一次都不出现', async () => {
    render(<App bridge={connectedBridge()} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(curtain()).toBeNull();
  });
});
