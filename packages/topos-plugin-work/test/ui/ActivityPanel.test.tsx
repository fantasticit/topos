import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UiServices, UiSessionEvents } from '@topos/ui-extension';
import { ActivityPanel } from '@/ui/ActivityPanel.js';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
});
afterEach(cleanup);
const item = (id: string, status = 'pending') => ({
  id,
  title: id,
  status,
  scope: 'workspace',
  assignee: 'self',
});
function fixture() {
  const listeners = new Map<string, Parameters<UiSessionEvents['subscribe']>[1]>();
  const call = vi.fn<(method: string, params?: Record<string, unknown>) => Promise<unknown>>(
    async () => [],
  );
  const services: UiServices = {
    control: { call },
    events: {
      subscribe(id, listener) {
        listeners.set(id, listener);
        return () => {
          listeners.delete(id);
        };
      },
    },
  };
  const emit = (id = 's1', event: Record<string, unknown> = { type: 'work.delta' }) => {
    listeners.get(id)?.({ event, seq: 1, runId: 'r1', replay: false });
  };
  return { services, call, emit, listeners };
}
const ids = () =>
  [...document.querySelectorAll('[data-dock-row]')].map((node) =>
    node.getAttribute('data-dock-row'),
  );
const expectedId = (id: string) => `@topos/plugin-work:task:${id}`;

it('初次读取完整持久树，跨会话项和依赖原样可见', async () => {
  const f = fixture();
  f.call.mockResolvedValue([
    item('a'),
    {
      ...item('b', 'blocked'),
      dependsOn: ['a'],
      blocked: { kind: 'awaiting-dependency', ref: 'a' },
    },
  ]);
  render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
  await waitFor(() => expect(ids()).toEqual([expectedId('a'), expectedId('b')]));
  expect(f.call).toHaveBeenCalledWith('@topos/plugin-work.tree', {
    workspaceId: 'w',
    sessionId: 's1',
  });
  expect(
    document.querySelector('[data-depends-pending]')?.getAttribute('data-depends-pending'),
  ).toBe('1');
});

it('新增变更删除通过重新读取权威快照对齐，而不是合并旧帧', async () => {
  const f = fixture();
  f.call.mockResolvedValue([item('a')]);
  render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
  await waitFor(() => expect(ids()).toEqual([expectedId('a')]));
  f.call.mockResolvedValue([item('a', 'done'), item('b')]);
  act(() => f.emit());
  await waitFor(() => expect(ids()).toEqual([expectedId('b')]));
  f.call.mockResolvedValue([]);
  act(() => f.emit());
  await waitFor(() => expect(ids()).toEqual([]));
});

it('重复旧增量只触发读当前树，已删除项不会复活', async () => {
  const f = fixture();
  f.call.mockResolvedValue([item('current')]);
  render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
  await waitFor(() => expect(ids()).toEqual([expectedId('current')]));
  act(() => f.emit('s1', { type: 'work.delta', added: [item('deleted')] }));
  await waitFor(() => expect(f.call).toHaveBeenCalledTimes(2));
  expect(ids()).toEqual([expectedId('current')]);
});

it('读取失败保留已有树并提供可见错误，下一事件可恢复', async () => {
  const f = fixture();
  f.call.mockResolvedValue([item('a')]);
  render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
  await waitFor(() => expect(ids()).toHaveLength(1));
  f.call.mockRejectedValueOnce(new Error('断开'));
  act(() => f.emit());
  await waitFor(() => expect(document.querySelector('[data-activity-error]')).not.toBeNull());
  expect(ids()).toEqual([expectedId('a')]);
  act(() => f.emit());
  await waitFor(() => expect(document.querySelector('[data-activity-error]')).toBeNull());
});

it('无关事件与别的会话不触发读取，卸载释放订阅', async () => {
  const f = fixture();
  const view = render(
    <ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />,
  );
  await waitFor(() => expect(f.call).toHaveBeenCalledOnce());
  act(() => {
    f.emit('s2');
    f.emit('s1', { type: 'message.delta' });
    f.emit('s1', { type: 'work.focus' });
  });
  expect(f.call).toHaveBeenCalledOnce();
  view.unmount();
  expect(f.listeners.size).toBe(0);
});

it('切换会话时迟到请求不能污染新会话', async () => {
  const f = fixture();
  let resolve!: (value: unknown) => void;
  f.call
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValue([item('new')]);
  const view = render(
    <ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />,
  );
  view.rerender(<ActivityPanel rows={[]} workspaceId="w" sessionId="s2" services={f.services} />);
  await waitFor(() => expect(ids()).toEqual([expectedId('new')]));
  await act(async () => resolve([item('old')]));
  expect(ids()).toEqual([expectedId('new')]);
  expect(f.listeners.has('s1')).toBe(false);
});

it('读取过程中收到更新，丢弃旧快照并补读，避免短暂显示过期树', async () => {
  const f = fixture();
  let resolve!: (value: unknown) => void;
  f.call
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValue([item('latest')]);
  render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
  act(() => {
    f.emit();
    f.emit();
  });
  await act(async () => resolve([item('outdated')]));
  await waitFor(() => expect(ids()).toEqual([expectedId('latest')]));
  expect(f.call).toHaveBeenCalledTimes(2);
});

it.each([null, [{ id: 'invalid' }]])(
  '拒绝无效树数据，显示错误而不是伪造空列表：%j',
  async (value) => {
    const f = fixture();
    f.call.mockResolvedValue(value);
    render(<ActivityPanel rows={[]} workspaceId="w" sessionId="s1" services={f.services} />);
    await waitFor(() => expect(document.querySelector('[data-activity-error]')).not.toBeNull());
  },
);

it('没有工作区或会话时不打开存储控制面', () => {
  const f = fixture();
  render(<ActivityPanel rows={[]} services={f.services} />);
  expect(f.call).not.toHaveBeenCalled();
  expect(f.listeners.size).toBe(0);
});
