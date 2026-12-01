import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBriefing } from '@/app/composition/use-briefing.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const source = (workspaceId: string, modelReady = true) => ({
  workspaceId,
  revision: workspaceId,
  modelReady,
  previous: null,
  items: [
    {
      workspaceId,
      sessionId: workspaceId,
      ref: workspaceId,
      kind: 'working',
      title: workspaceId,
      seq: 1,
      at: null,
    },
  ],
  issues: [],
  total: 1,
  scanned: 1,
  truncated: false,
});
it('切换工作区取消旧请求并丢弃迟到结果，旧来源不进入新范围', async () => {
  const old = deferred<unknown>();
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'briefing.read') {
      return source(String(params?.workspaceId));
    }
    if (method === 'briefing.generate') {
      return params?.workspaceId === 'one' ? old.promise : { ...source('two'), generatedAt: 2 };
    }
    return {};
  });
  const bridge = { call, subscribe: () => () => undefined } as unknown as HostBridge;
  const hook = renderHook(({ id }) => useBriefing(bridge, id), { initialProps: { id: 'one' } });
  await waitFor(() =>
    expect(call.mock.calls.some(([method]) => method === 'briefing.generate')).toBe(true),
  );
  hook.rerender({ id: 'two' });
  await waitFor(() => expect(hook.result.current.result?.workspaceId).toBe('two'));
  await act(async () => old.resolve({ ...source('one'), generatedAt: 1 }));
  expect(hook.result.current.source?.workspaceId).toBe('two');
  expect(hook.result.current.result?.workspaceId).toBe('two');
  expect(call.mock.calls.filter(([method]) => method === 'briefing.cancel').length).toBeGreaterThan(
    0,
  );
  hook.unmount();
});
it('无主模型不生成，生成失败保留原始来源和可重试路径', async () => {
  let configured = false;
  const bridge = {
    call: vi.fn(async (method: string) => {
      if (method === 'briefing.read') {
        return source('one', configured);
      }
      if (method === 'briefing.generate') {
        throw new Error('连接中断');
      }
      return {};
    }),
    subscribe: () => () => undefined,
  } as unknown as HostBridge;
  const hook = renderHook(() => useBriefing(bridge, 'one'));
  await waitFor(() => expect(hook.result.current.source?.modelReady).toBe(false));
  expect(vi.mocked(bridge.call).mock.calls.some(([method]) => method === 'briefing.generate')).toBe(
    false,
  );
  configured = true;
  await act(async () => hook.result.current.refresh());
  expect(hook.result.current.error).toBeDefined();
  expect(hook.result.current.source?.items).toHaveLength(1);
  expect(hook.result.current.loading).toBe(false);
  hook.unmount();
});

it('无效控制面快照转成可恢复错误，不发布为当前来源', async () => {
  const bridge = {
    call: async () => ({}),
    subscribe: () => () => undefined,
  } as unknown as HostBridge;
  const hook = renderHook(() => useBriefing(bridge, 'one'));
  await waitFor(() => expect(hook.result.current.error).toBeDefined());
  expect(hook.result.current.source).toBeUndefined();
  expect(hook.result.current.loading).toBe(false);
  hook.unmount();
});

it('过期简报刷新成功后采用新结果并清除过期标记', async () => {
  const snapshot = {
    ...source('one'),
    stale: true,
    previous: { ...source('one'), revision: 'old', generatedAt: 1 },
  };
  const bridge = {
    call: async (method: string) =>
      method === 'briefing.read' ? snapshot : { ...source('one'), generatedAt: 2 },
    subscribe: () => () => undefined,
  } as unknown as HostBridge;
  const hook = renderHook(() => useBriefing(bridge, 'one'));
  await waitFor(() => expect(hook.result.current.result?.generatedAt).toBe(2));
  expect(hook.result.current.source?.stale).toBe(false);
  hook.unmount();
});
