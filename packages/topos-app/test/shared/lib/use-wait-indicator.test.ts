import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('快速操作不显示等待，慢操作的反馈至少保留 500ms', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ active }) => useWaitIndicator(active), {
    initialProps: { active: true },
  });
  act(() => vi.advanceTimersByTime(299));
  expect(result.current).toBe(false);
  rerender({ active: false });
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe(false);
  rerender({ active: true });
  act(() => vi.advanceTimersByTime(300));
  expect(result.current).toBe(true);
  rerender({ active: false });
  act(() => vi.advanceTimersByTime(499));
  expect(result.current).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe(false);
});
