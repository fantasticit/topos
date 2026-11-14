import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProgressNotifications } from '@/app/composition/SessionProgressNotifications.js';
import type { UiSession } from '@/features/conversation/model/session.js';

const api = vi.hoisted(() => ({ open: vi.fn(), destroy: vi.fn() }));
vi.mock('@/shared/ui/app-statics.js', () => ({ appNotification: () => api }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: 's1', workspaceId: 'ws', phase, pendingRequests: [], title: '任务' };
}

it('离开会话后，跨页状态连续更新，回到对话后关闭通知', () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  const running = session('running');
  const view = render(
    <SessionProgressNotifications sessions={[running]} visibleSession="s1" onOpen={onOpen} />,
  );
  act(() => vi.advanceTimersByTime(700));
  expect(api.open).not.toHaveBeenCalled();
  view.rerender(
    <SessionProgressNotifications sessions={[running]} visibleSession={null} onOpen={onOpen} />,
  );
  act(() => vi.advanceTimersByTime(250));
  view.rerender(
    <SessionProgressNotifications
      sessions={[{ ...running }]}
      visibleSession={null}
      onOpen={onOpen}
    />,
  );
  act(() => vi.advanceTimersByTime(50));
  expect(api.open).toHaveBeenCalledTimes(1);
  view.rerender(
    <SessionProgressNotifications
      sessions={[session('error')]}
      visibleSession={null}
      onOpen={onOpen}
    />,
  );
  expect(api.open).toHaveBeenCalledTimes(2);
  expect(api.open.mock.calls[0]?.[0].key).toBe(api.open.mock.calls[1]?.[0].key);
  view.rerender(
    <SessionProgressNotifications
      sessions={[session('error')]}
      visibleSession="s1"
      onOpen={onOpen}
    />,
  );
  expect(api.destroy).toHaveBeenCalledWith(api.open.mock.calls[0]?.[0].key);
});

it('离开会话后短时间内结束时直接显示终态', () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  const running = session('running');
  const view = render(
    <SessionProgressNotifications sessions={[running]} visibleSession="s1" onOpen={onOpen} />,
  );
  view.rerender(
    <SessionProgressNotifications sessions={[running]} visibleSession={null} onOpen={onOpen} />,
  );
  act(() => vi.advanceTimersByTime(250));
  expect(api.open).not.toHaveBeenCalled();
  view.rerender(
    <SessionProgressNotifications
      sessions={[session('error')]}
      visibleSession={null}
      onOpen={onOpen}
    />,
  );
  expect(api.open).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(300));
  expect(api.open).toHaveBeenCalledTimes(1);
});

it('打开应用时不为从未进入的运行中会话弹出跨页通知', () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  render(
    <SessionProgressNotifications
      sessions={[session('running')]}
      visibleSession={null}
      onOpen={onOpen}
    />,
  );
  act(() => vi.advanceTimersByTime(300));
  expect(api.open).not.toHaveBeenCalled();
});
