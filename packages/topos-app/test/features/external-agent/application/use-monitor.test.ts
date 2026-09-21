import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMonitor } from '@/features/external-agent/application/use-monitor.js';
import type { ExternalAgentPort } from '@/features/external-agent/model/types.js';
import type { MonitorItem, MonitorSnapshot } from '@/features/external-agent/model/monitor.js';
afterEach(cleanup);
const row = (id: string, revision = 1) => ({ id, revision, updatedAt: revision }) as MonitorItem;
const snapshot = (items: MonitorItem[], reset = true): MonitorSnapshot => ({
  epoch: 'one',
  version: 1,
  reset,
  items,
  total: items.length,
});
it('切换作用域后迟到的旧请求不覆盖新快照', async () => {
  let resolve!: (value: MonitorSnapshot) => void;
  const first = {
    monitor: () =>
      new Promise<MonitorSnapshot>((done) => {
        resolve = done;
      }),
  } as ExternalAgentPort;
  const second = { monitor: async () => snapshot([row('new')]) } as ExternalAgentPort;
  const view = renderHook(({ port }) => useMonitor(port), { initialProps: { port: first } });
  view.rerender({ port: second });
  await waitFor(() => expect(view.result.current.items[0]?.id).toBe('new'));
  await act(async () => {
    resolve(snapshot([row('old')]));
  });
  expect(view.result.current.items.map((item) => item.id)).toEqual(['new']);
});
it('分页不推进增量基线，补拉仍能接收前页在分页期间发生的变化', async () => {
  const monitor = vi
    .fn()
    .mockResolvedValueOnce({ ...snapshot([row('a')]), nextCursor: 'a' })
    .mockResolvedValueOnce({ ...snapshot([row('b')], false), version: 2 })
    .mockResolvedValueOnce({ ...snapshot([row('a', 2)], false), version: 2 });
  const port = { monitor } as unknown as ExternalAgentPort;
  const view = renderHook(() => useMonitor(port));
  await waitFor(() => expect(view.result.current.nextCursor).toBe('a'));
  act(() => view.result.current.loadMore());
  await waitFor(() => expect(view.result.current.items).toHaveLength(2));
  act(() => view.result.current.refresh());
  await waitFor(() =>
    expect(view.result.current.items.find((item) => item.id === 'a')?.revision).toBe(2),
  );
  expect(monitor.mock.calls[2]?.[0]).toEqual({ epoch: 'one', after: 1 });
});

it('首次断线不显示加载中，恢复连接后可读取快照', async () => {
  let online = false;
  const monitor = vi.fn().mockResolvedValue(snapshot([row('a')]));
  const port = { monitor, connected: () => online } as unknown as ExternalAgentPort;
  const view = renderHook(() => useMonitor(port));
  expect(view.result.current.loading).toBe(false);
  expect(monitor).not.toHaveBeenCalled();
  online = true;
  act(() => view.result.current.refresh());
  await waitFor(() => expect(view.result.current.items).toHaveLength(1));
  expect(view.result.current.loading).toBe(false);
});
