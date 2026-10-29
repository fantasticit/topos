import { describe, expect, it } from 'vitest';

import { bootstrapHost } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('首轮加载期间的连接状态', () => {
  it('连接建立后仍在读取数据时保留恢复提示，全部读完才清除', async () => {
    let finishWorkspace = (_value: unknown): void => undefined;
    const pendingWorkspace = new Promise<unknown>((resolve) => {
      finishWorkspace = resolve;
    });
    const bridge: HostBridge = {
      call: async (method) => {
        if (method === 'workspace.list') {
          return pendingWorkspace;
        }
        return method === 'model.list' ? {} : [];
      },
      attach() {},
      subscribe: () => () => undefined,
      close() {},
      closed: new Promise(() => undefined),
    };
    let state: LiveState = reduceLive(emptyLive(), {
      type: 'error',
      message: '此前连接未响应，请完整退出并重开。',
      source: 'connection',
    });
    const boot = bootstrapHost(bridge, (action) => {
      state = reduceLive(state, action);
    });

    expect(state.connected).toBe(false);
    expect(state.lastError).not.toBe('');
    finishWorkspace([]);
    await boot;
    expect(state.connected).toBe(true);
    expect(state.bootstrapped).toBe(true);
    expect(state.lastError).toBe('');
  });

  it('首轮读取期间发生的操作错误不会被随后完成的连接清除', async () => {
    let finishWorkspace = (_value: unknown): void => undefined;
    const pendingWorkspace = new Promise<unknown>((resolve) => {
      finishWorkspace = resolve;
    });
    const bridge: HostBridge = {
      call: async (method) => (method === 'workspace.list' ? pendingWorkspace : []),
      attach() {},
      subscribe: () => () => undefined,
      close() {},
      closed: new Promise(() => undefined),
    };
    let state = emptyLive();
    const dispatch = (action: Parameters<typeof reduceLive>[1]): void => {
      state = reduceLive(state, action);
    };
    const boot = bootstrapHost(bridge, dispatch);
    dispatch({ type: 'error', message: '提交失败' });
    finishWorkspace([]);
    await boot;
    expect(state.connected).toBe(true);
    expect(state.lastError).toBe('提交失败');
  });
});
