/**
 * 「持续超过阈值才亮」这条规则本身。
 *
 * 判据全部落在**时间轴上的那一刻**：阈值前一毫秒必须还是暗的，到点必须亮。
 * 用假时钟推进，不睡墙钟——后者既慢又会在忙碌的机器上随机翻车。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDelayedFlag, useStartupCurtain } from '@/shared/lib/use-delayed-flag.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useDelayedFlag', () => {
  it('阈值之内一直是暗的——短的等待当作没发生过', () => {
    const { result } = renderHook(() => useDelayedFlag(true, 200));

    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(result.current).toBe(false);
  });

  it('跨过阈值才亮', () => {
    const { result } = renderHook(() => useDelayedFlag(true, 200));

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(result.current).toBe(true);
  });

  it('阈值之前就结束的等待，一次都不亮——这正是它要挡的那次闪烁', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayedFlag(active, 200), {
      initialProps: { active: true },
    });

    act(() => {
      vi.advanceTimersByTime(150);
    });
    rerender({ active: false });
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current).toBe(false);
  });

  it('亮着的时候结束，立刻熄——不为动画再压一次延迟', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayedFlag(active, 200), {
      initialProps: { active: true },
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe(true);

    rerender({ active: false });

    expect(result.current).toBe(false);
  });

  it('重新进入等待时重新计时，不沿用上一次已经走过的那一段', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayedFlag(active, 200), {
      initialProps: { active: true },
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    rerender({ active: false });
    rerender({ active: true });

    act(() => {
      vi.advanceTimersByTime(150);
    });

    // 沿用上一段的话这里已经过了 300ms，会错误地亮起来。
    expect(result.current).toBe(false);
  });
});

/**
 * 启动过渡页的判定。**这一层是它唯一测得到的地方**。
 *
 * 判定原本散在 `App` 的渲染函数里，而"连上过一次之后就不再盖"这条语义在那里杀不死：
 * 把判据换成「此刻没连上」，`App` 那几条用例照样全绿——因为从组件外部注入的桥永远
 * 不会经历断线（`useHostRuntime` 在 `injected` 有值时压根不走监听那条路）。
 * 合成一个 hook 之后，判定有了自己的名字，也才有了这一组用例。
 */
describe('useStartupCurtain', () => {
  it('没连上且等够久：盖', () => {
    const { result } = renderHook(() => useStartupCurtain(false, 200));

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(result.current).toBe(true);
  });

  it('一上来就连着：一次都不盖', () => {
    const { result } = renderHook(() => useStartupCurtain(true, 200));

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(result.current).toBe(false);
  });

  it('**连上过之后再断，不盖**——那时屏幕上已经有东西，盖住等于把它抢走', () => {
    const { result, rerender } = renderHook(({ connected }) => useStartupCurtain(connected, 200), {
      initialProps: { connected: true },
    });

    rerender({ connected: false });
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(result.current).toBe(false);
  });

  it('连上之前的抖动照旧盖：断—连—断而从没成功过时，判据仍是"没连上过"', () => {
    const { result, rerender } = renderHook(({ connected }) => useStartupCurtain(connected, 200), {
      initialProps: { connected: false },
    });

    rerender({ connected: false });
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(result.current).toBe(true);
  });
});
