import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import { useCollaboration } from '@/use-collaboration.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Agent 对话后台同步', () => {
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
    const view = renderHook(() => useCollaboration(bridge, 'session-1', 0));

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
      method === 'collaboration.list' ? participants : messages,
    ),
    attach: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
    close: vi.fn(),
    closed: Promise.resolve(),
  };
}
