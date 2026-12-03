import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useHistoryRuns } from '@/app/composition/use-history-durations.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

function replay(status = 'ok') {
  return {
    events: 1,
    runs: [{ status, entries: [{ kind: 'assistant', text: '完成', toolCalls: [] }] }],
  };
}

function setup() {
  const pending: Array<(value: unknown) => void> = [];
  const call = vi.fn(() => new Promise((resolve) => pending.push(resolve)));
  const bridge = { call } as unknown as HostBridge;
  const view = renderHook(
    ({ sessionId, workspaceId, connection }) =>
      useHistoryRuns(connection, sessionId, workspaceId, 'idle'),
    { initialProps: { sessionId: 'a', workspaceId: 'workspace', connection: bridge } },
  );
  const resolve = async (status = 'ok') => {
    const respond = pending.shift();
    expect(respond).toBeDefined();
    await act(async () => respond?.(replay(status)));
  };
  return { ...view, bridge, call, pending, resolve };
}

it('返回已读取的任务时保留运行结局，刷新完成后更新', async () => {
  const view = setup();
  await view.resolve();
  expect(view.result.current.runs.map((run) => run.status)).toEqual(['ok']);
  view.rerender({ sessionId: 'b', workspaceId: 'workspace', connection: view.bridge });
  await view.resolve('interrupted');
  view.rerender({ sessionId: 'a', workspaceId: 'workspace', connection: view.bridge });
  expect(view.result.current.runs.map((run) => run.status)).toEqual(['ok']);
  await view.resolve('interrupted');
  expect(view.result.current.runs.map((run) => run.status)).toEqual(['interrupted']);
});

it('相同会话标识在不同工作区和连接中不复用结果', async () => {
  const view = setup();
  await view.resolve();
  view.rerender({ sessionId: 'a', workspaceId: 'other', connection: view.bridge });
  expect(view.result.current.runs).toHaveLength(0);
  await view.resolve('interrupted');
  view.rerender({ sessionId: 'a', workspaceId: 'workspace', connection: view.bridge });
  expect(view.result.current.runs.map((run) => run.status)).toEqual(['ok']);
  const connection = { call: view.call } as unknown as HostBridge;
  view.rerender({ sessionId: 'a', workspaceId: 'workspace', connection });
  expect(view.result.current.runs).toHaveLength(0);
  await view.resolve();
  await view.resolve('interrupted');
  await waitFor(() =>
    expect(view.result.current.runs.map((run) => run.status)).toEqual(['interrupted']),
  );
});

it('首次读取失败后结束等待，保留无历史元数据的可用路径', async () => {
  const bridge = {
    call: vi.fn(async () => {
      throw new Error('历史读取不可用');
    }),
  } as unknown as HostBridge;
  const { result } = renderHook(() => useHistoryRuns(bridge, 'a', 'workspace', 'idle'));
  expect(result.current.ready).toBe(false);
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.runs).toHaveLength(0);
});
