import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { HostBridge } from '@/host-bridge.js';
import { useSessionQueue } from '@/use-session-queue.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

const oldItem = { id: 'q1', text: '旧会话内容', at: 1 };
const queues = {
  s1: [oldItem],
  s2: [{ id: 'q2', text: '新会话内容', at: 2 }],
};

describe('队列编辑跟随会话作用域', () => {
  it('开始编辑的回执晚于会话切换时，取消旧锁且不把旧内容灌进新会话', async () => {
    const inner = createFakeHost();
    let resolveStart: ((value: unknown) => void) | undefined;
    const bridge: HostBridge = {
      ...inner,
      call(method, params) {
        if (method === 'session.queue.edit.start') {
          inner.calls.push({ method, params });
          return new Promise((resolve) => {
            resolveStart = resolve;
          });
        }
        return inner.call(method, params);
      },
    };
    const recalled: string[] = [];
    const view = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useSessionQueue(
          bridge,
          sessionId,
          queues,
          () => undefined,
          (text) => recalled.push(text),
        ),
      { initialProps: { sessionId: 's1' } },
    );

    act(() => {
      view.result.current?.onRecall(oldItem);
    });
    view.rerender({ sessionId: 's2' });
    await act(async () => {
      resolveStart?.({ ok: true });
      await Promise.resolve();
    });

    expect(recalled).toEqual([]);
    expect(inner.calls).toContainEqual({
      method: 'session.queue.edit.cancel',
      params: { sessionId: 's1', id: 'q1' },
    });
  });

  it('已经进入编辑后切换会话，不会把旧项目提交到新会话', async () => {
    const bridge = createFakeHost();
    const view = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useSessionQueue(
          bridge,
          sessionId,
          queues,
          () => undefined,
          () => undefined,
        ),
      { initialProps: { sessionId: 's1' } },
    );

    await act(async () => {
      view.result.current?.onRecall(oldItem);
      await Promise.resolve();
    });
    view.rerender({ sessionId: 's2' });

    expect(view.result.current?.onCommitEdit('不应提交')).toBe(false);
    expect(bridge.calls).not.toContainEqual({
      method: 'session.queue.update',
      params: { sessionId: 's2', id: 'q1', text: '不应提交' },
    });
    expect(bridge.calls).toContainEqual({
      method: 'session.queue.edit.cancel',
      params: { sessionId: 's1', id: 'q1' },
    });
  });
});
