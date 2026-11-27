import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWindowLifecycle } from '@/platform/desktop/use-window-lifecycle.js';
import { windowEdits } from '@/platform/desktop/window-edit-state.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';

const attach = vi.hoisted(() => vi.fn());
vi.mock('@/platform/desktop/window-lifecycle.js', () => ({ attachWindowLifecycle: attach }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('登记在连接退场期间失败后按轮询恢复；卸载停止重试并解除冻结', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn(async () => null) });
  const stop = vi.fn();
  const refresh = vi.fn(async () => {});
  attach.mockRejectedValueOnce(new Error('旧连接尚未退场')).mockResolvedValue({ stop, refresh });
  const bridge: HostBridge = {
    call: vi.fn(),
    subscribe: () => () => {},
    attach() {},
    close() {},
    closed: new Promise(() => {}),
  };
  const fail = vi.fn();
  const view = renderHook(() => useWindowLifecycle(bridge, 'main', fail));
  await act(async () => {
    await Promise.resolve();
  });
  expect(fail).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(attach).toHaveBeenCalledTimes(2);
  act(() => document.dispatchEvent(new CompositionEvent('compositionstart')));
  expect(windowEdits.read().composing).toBe(true);
  act(() => document.dispatchEvent(new CompositionEvent('compositionend')));
  expect(windowEdits.read().composing).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(attach).toHaveBeenCalledTimes(2);
});
