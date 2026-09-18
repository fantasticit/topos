import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOverlayPresence } from '@/shared/ui/use-overlay-presence.js';
afterEach(() => vi.useRealTimers());
it('退场结束才移除视觉层', () => {
  const { result, rerender } = renderHook(({ open }) => useOverlayPresence(open), {
    initialProps: { open: true },
  });
  rerender({ open: false });
  expect(result.current.present).toBe(true);
  act(() => result.current.completeExit());
  expect(result.current.present).toBe(false);
});
it('重新打开取消旧卸载期限，缺少动画事件仍能回收', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ open }) => useOverlayPresence(open), {
    initialProps: { open: true },
  });
  rerender({ open: false });
  rerender({ open: true });
  act(() => vi.advanceTimersByTime(300));
  expect(result.current.present).toBe(true);
  act(() => result.current.completeExit());
  expect(result.current.present).toBe(true);
  rerender({ open: false });
  act(() => vi.advanceTimersByTime(300));
  expect(result.current.present).toBe(false);
});
