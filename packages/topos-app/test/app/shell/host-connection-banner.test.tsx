import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

import {
  FIRST_CONNECT_GRACE_MS,
  HostConnectionBanner,
  RECOVERED_VISIBLE_MS,
} from '@/app/shell/HostConnectionBanner.js';
import {
  createHostConnectionStore,
  FAILED_AFTER,
  reduceHostConnection,
  INITIAL_CONNECTION,
} from '@/platform/host/host-connection.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function kind(container: HTMLElement): string | null {
  return (
    container.querySelector('[data-host-connection]')?.getAttribute('data-host-connection') ?? null
  );
}

it('U21 首连超过宽限才出横幅；连上后撤掉，首连成功不报「已重新连接」', () => {
  vi.useFakeTimers();
  const store = createHostConnectionStore();
  const view = render(<HostConnectionBanner store={store} />);
  expect(kind(view.container)).toBeNull();
  act(() => vi.advanceTimersByTime(FIRST_CONNECT_GRACE_MS));
  expect(kind(view.container)).toBe('connecting');
  act(() => store.report({ type: 'up' }));
  expect(kind(view.container)).toBeNull();
});

it('U21 断开后报第几次重连；连续启动失败到阈值转失败（alert），重试回到重连并叫醒循环', () => {
  const store = createHostConnectionStore();
  const wake = vi.fn();
  store.onRetry(wake);
  store.report({ type: 'up' });
  const view = render(<HostConnectionBanner store={store} />);
  act(() => store.report({ type: 'down' }));
  expect(kind(view.container)).toBe('reconnecting');
  act(() => store.report({ type: 'attempt-failed' }));
  act(() => store.report({ type: 'attempt-failed' }));
  expect(store.get().attempts).toBe(2);
  // 循环落空不判失败（后台服务可能只是起得慢）；只有壳报来的启动失败才算。
  for (let i = 0; i < FAILED_AFTER + 3; i += 1) {
    act(() => store.report({ type: 'attempt-failed' }));
  }
  expect(kind(view.container)).toBe('reconnecting');
  for (let i = 0; i < FAILED_AFTER; i += 1) {
    act(() => store.report({ type: 'start-failed' }));
  }
  expect(kind(view.container)).toBe('failed');
  expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
  expect(store.get().startFailures).toBe(FAILED_AFTER);
  fireEvent.click(view.container.querySelector('[data-host-connection-retry]')!);
  expect(wake).toHaveBeenCalledTimes(1);
  expect(kind(view.container)).toBe('reconnecting');
  expect(store.get().startFailures).toBe(0);
});

it('U21 恢复后短暂显示「已重新连接」再撤掉', () => {
  vi.useFakeTimers();
  const store = createHostConnectionStore();
  store.report({ type: 'up' });
  store.report({ type: 'down' });
  const view = render(<HostConnectionBanner store={store} />);
  act(() => store.report({ type: 'up' }));
  expect(kind(view.container)).toBe('recovered');
  expect(view.container.querySelector('[role="status"] [data-host-connection]')).not.toBeNull();
  act(() => vi.advanceTimersByTime(RECOVERED_VISIBLE_MS));
  expect(kind(view.container)).toBeNull();
});

it('U21 连上状态下的落空与失败通报不改变处境', () => {
  const up = reduceHostConnection(INITIAL_CONNECTION, { type: 'up' });
  expect(reduceHostConnection(up, { type: 'start-failed' })).toBe(up);
  expect(reduceHostConnection(up, { type: 'attempt-failed' })).toBe(up);
  expect(reduceHostConnection(up, { type: 'retry' })).toBe(up);
});
