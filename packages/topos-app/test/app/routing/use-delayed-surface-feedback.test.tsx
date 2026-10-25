import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useDelayedSurfaceFeedback } from '@/app/routing/use-delayed-surface-feedback.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('上一轮加载完成后，新一轮快速加载重新等待反馈阈值', () => {
  vi.useFakeTimers();
  const view = renderHook(
    ({ ready }: { ready: boolean }) => useDelayedSurfaceFeedback(ready, 'page'),
    { initialProps: { ready: false } },
  );
  act(() => vi.advanceTimersByTime(150));
  expect(view.result.current).toBe(true);
  view.rerender({ ready: true });
  expect(view.result.current).toBe(false);
  view.rerender({ ready: false });
  expect(view.result.current).toBe(false);
});
