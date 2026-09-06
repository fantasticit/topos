import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  COMPACT_VIEWPORT_MAX,
  isCompactViewport,
  useCompactViewport,
} from '@/shared/lib/use-compact-viewport.js';

function setWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

afterEach(() => {
  setWidth(1024);
});

describe('应用壳窄屏判定', () => {
  it('断点及以下进入紧凑布局，断点以上保持桌面布局', () => {
    expect(isCompactViewport(COMPACT_VIEWPORT_MAX - 1)).toBe(true);
    expect(isCompactViewport(COMPACT_VIEWPORT_MAX)).toBe(true);
    expect(isCompactViewport(COMPACT_VIEWPORT_MAX + 1)).toBe(false);
  });

  it('窗口挂载后缩窄或放宽会实时更新', () => {
    setWidth(1200);
    const { result } = renderHook(() => useCompactViewport());
    expect(result.current).toBe(false);

    act(() => {
      setWidth(375);
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(true);

    act(() => {
      setWidth(1024);
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(false);
  });
});
