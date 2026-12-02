import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAutomaticUpdate } from '@/features/diagnostics/application/use-automatic-update.js';
import { desktopUpdateAdapter } from '@/platform/desktop/desktop-system.js';

/** 与常驻调度组件一致：适配器取一次后注入，重渲染不换引用。 */
function renderScheduler() {
  const adapter = desktopUpdateAdapter();
  return renderHook(() => useAutomaticUpdate(adapter));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function native(automatic: boolean, automaticSupported = true) {
  let state = { phase: 'current', automatic, automaticSupported };
  const invoke = vi.fn(async (_: string, args: { action: string; enabled?: boolean }) => {
    if (args.action === 'automatic') {
      state = { ...state, automatic: args.enabled === true };
    }
    return state;
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  return invoke;
}
it('默认开启并调度；关闭开关后停止，重新开启可检查', async () => {
  vi.useFakeTimers();
  const invoke = native(true);
  const view = renderScheduler();
  await act(async () => undefined);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(invoke.mock.calls.filter(([, args]) => args.action === 'auto')).toHaveLength(1);
  await act(() => view.result.current.execute('automatic', false));
  await act(() => vi.advanceTimersByTimeAsync(6 * 3600_000));
  expect(invoke.mock.calls.filter(([, args]) => args.action === 'auto')).toHaveLength(1);
  await act(() => view.result.current.execute('automatic', true));
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(invoke.mock.calls.filter(([, args]) => args.action === 'auto')).toHaveLength(2);
});
it.each([
  [false, true],
  [true, false],
])('关闭或无签名源不调度：%s/%s', async (enabled, supported) => {
  vi.useFakeTimers();
  const invoke = native(enabled, supported);
  renderScheduler();
  await act(async () => undefined);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(invoke.mock.calls.filter(([, args]) => args.action === 'auto')).toHaveLength(0);
});
