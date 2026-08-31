import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { UiControlProxy as HostBridge } from '@topos/ui-extension';
class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}
import { useCollaboration } from '@/ui/use-collaboration.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Agent 对话后台同步', () => {
  it('转录序号变化不会触发协作全量刷新，只有面板可见时才轮询', async () => {
    vi.useFakeTimers();
    const participants = [
      {
        participant: { kind: 'member', id: 'researcher', sessionId: 'member-1' },
        status: 'active',
      },
    ];
    const bridge = bridgeOf(participants, []);
    const view = renderHook(
      ({ refreshKey }) => {
        void refreshKey;
        return useCollaboration(bridge, 'session-1');
      },
      { initialProps: { refreshKey: 0 } },
    );
    await act(async () => Promise.resolve());
    expect(bridge.call).toHaveBeenCalledTimes(2);

    view.rerender({ refreshKey: 1 });
    await act(async () => Promise.resolve());
    act(() => vi.advanceTimersByTime(2_000));
    await act(async () => Promise.resolve());
    expect(bridge.call).toHaveBeenCalledTimes(2);

    act(() => view.result.current?.setVisible(true));
    await act(async () => Promise.resolve());
    expect(bridge.call).toHaveBeenCalledTimes(4);
    act(() => vi.advanceTimersByTime(2_000));
    await act(async () => Promise.resolve());
    expect(bridge.call).toHaveBeenCalledTimes(6);

    act(() => view.result.current?.setVisible(false));
    act(() => vi.advanceTimersByTime(2_000));
    await act(async () => Promise.resolve());
    expect(bridge.call).toHaveBeenCalledTimes(6);
  });

  it('明确发送失败后再次发送相同内容会生成新的消息标识', async () => {
    const bridge = bridgeOf([], []);
    vi.mocked(bridge.call).mockImplementation(async (method: string) => {
      if (method === '@topos/plugin-subagent.collaboration-send') {
        throw new RpcError(-32_020, '目标已结束', { code: 'COLLABORATION_REJECTED' });
      }
      return method === '@topos/plugin-subagent.collaboration-list' ? [] : [];
    });
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));
    await act(async () => Promise.resolve());

    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow(
      '目标已结束',
    );
    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow(
      '目标已结束',
    );

    const ids = vi
      .mocked(bridge.call)
      .mock.calls.filter(([method]) => method === '@topos/plugin-subagent.collaboration-send')
      .map(([, input]) => (input as { messageId: string }).messageId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('消息提交成功后历史刷新失败不把发送改判为失败', async () => {
    const bridge = bridgeOf([], []);
    let historyCalls = 0;
    vi.mocked(bridge.call).mockImplementation(async (method: string) => {
      if (method === '@topos/plugin-subagent.collaboration-send') {
        return {};
      }
      if (method === '@topos/plugin-subagent.collaboration-history') {
        historyCalls += 1;
        if (historyCalls > 1) {
          throw new Error('历史刷新失败');
        }
      }
      return [];
    });
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));
    await act(async () => Promise.resolve());

    await expect(
      view.result.current?.send('member-1', 'adjust', '缩小范围'),
    ).resolves.toBeUndefined();
    await act(async () => Promise.resolve());
    expect(view.result.current?.error).toBe('历史刷新失败');
  });

  it('连接结果不确定时保留消息标识，重连后不会制造重复消息', async () => {
    const bridge = bridgeOf([], []);
    vi.mocked(bridge.call).mockImplementation(async (method: string) => {
      if (method === '@topos/plugin-subagent.collaboration-send') {
        throw new Error('连接已断开');
      }
      return [];
    });
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));
    await act(async () => Promise.resolve());

    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow(
      '连接已断开',
    );
    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow(
      '连接已断开',
    );

    const ids = vi
      .mocked(bridge.call)
      .mock.calls.filter(([method]) => method === '@topos/plugin-subagent.collaboration-send')
      .map(([, input]) => (input as { messageId: string }).messageId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it('无业务错误码的 RPC 失败同样视为结果不确定并复用消息标识', async () => {
    const bridge = bridgeOf([], []);
    vi.mocked(bridge.call).mockImplementation(async (method: string) => {
      if (method === '@topos/plugin-subagent.collaboration-send') {
        throw new RpcError(-32_000, '宿主暂时不可用');
      }
      return [];
    });
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));
    await act(async () => Promise.resolve());

    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow();
    await expect(view.result.current?.send('member-1', 'adjust', '缩小范围')).rejects.toThrow();

    const ids = vi
      .mocked(bridge.call)
      .mock.calls.filter(([method]) => method === '@topos/plugin-subagent.collaboration-send')
      .map(([, input]) => (input as { messageId: string }).messageId);
    expect(ids[0]).toBe(ids[1]);
  });

  it('面板关闭时低频发现后来启动的参与者，但不读取消息历史', async () => {
    vi.useFakeTimers();
    const active = [
      {
        participant: { kind: 'member', id: 'researcher', sessionId: 'member-1' },
        status: 'active',
      },
    ];
    const bridge = bridgeOf([], []);
    let listCalls = 0;
    vi.mocked(bridge.call).mockImplementation(async (method: string) => {
      if (method === '@topos/plugin-subagent.collaboration-list') {
        listCalls += 1;
        return listCalls === 1 ? [] : active;
      }
      return [];
    });
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));
    await act(async () => Promise.resolve());

    act(() => vi.advanceTimersByTime(5_000));
    await act(async () => Promise.resolve());

    expect(view.result.current?.participants).toEqual(active);
    expect(
      vi
        .mocked(bridge.call)
        .mock.calls.filter(([method]) => method === '@topos/plugin-subagent.collaboration-history'),
    ).toHaveLength(1);
  });

  it('轮询时不进入加载态，返回内容未变化时保留数据引用', async () => {
    vi.useFakeTimers();
    const participants = [
      {
        participant: { kind: 'member', id: 'researcher', sessionId: 'member-1' },
        status: 'active',
      },
    ];
    const messages: never[] = [];
    const bridge = bridgeOf(participants, messages);
    const view = renderHook(() => useCollaboration(bridge, 'session-1'));

    await act(async () => Promise.resolve());
    act(() => view.result.current?.setVisible(true));
    await act(async () => Promise.resolve());
    const firstParticipants = view.result.current?.participants;
    const firstMessages = view.result.current?.messages;

    act(() => vi.advanceTimersByTime(2_000));
    expect(view.result.current?.loading).toBe(false);
    await act(async () => Promise.resolve());

    expect(view.result.current?.participants).toBe(firstParticipants);
    expect(view.result.current?.messages).toBe(firstMessages);
  });
});

function bridgeOf(participants: unknown, messages: unknown): HostBridge {
  return {
    call: vi.fn(async (method: string) =>
      method === '@topos/plugin-subagent.collaboration-list' ? participants : messages,
    ),
  };
}
