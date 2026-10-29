import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useRouteSurfaceCache } from '@/app/composition/use-route-surface-cache.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('插件路由页面保留', () => {
  it('只保留访问过的页面，路由从目录消失时立即释放', () => {
    const view = renderHook(
      ({ active, available }: { active: string | undefined; available: string }) =>
        useRouteSurfaceCache(active, available),
      { initialProps: { active: 'one', available: 'one\ntwo' } },
    );
    expect([...view.result.current.keys()]).toEqual(['one']);
    view.rerender({ active: 'two', available: 'one\ntwo' });
    expect([...view.result.current.keys()]).toEqual(['one', 'two']);
    view.rerender({ active: 'two', available: 'two' });
    expect([...view.result.current.keys()]).toEqual(['two']);
  });

  it('隐藏页面在会话令牌到期前失效，重新访问会创建新一代页面', () => {
    vi.useFakeTimers();
    const view = renderHook(
      ({ active }: { active: string }) => useRouteSurfaceCache(active, 'one\ntwo'),
      { initialProps: { active: 'one' } },
    );
    view.rerender({ active: 'two' });
    expect(view.result.current.has('one')).toBe(true);
    act(() => vi.advanceTimersByTime(4 * 60 * 1_000));
    expect(view.result.current.has('one')).toBe(false);
    view.rerender({ active: 'one' });
    expect(view.result.current.has('one')).toBe(true);
  });

  it('只保留最近四个页面', () => {
    const keys = ['one', 'two', 'three', 'four', 'five'];
    const view = renderHook(
      ({ active }: { active: string }) => useRouteSurfaceCache(active, keys.join('\n')),
      {
        initialProps: { active: keys[0] ?? '' },
      },
    );
    for (const active of keys.slice(1)) {
      view.rerender({ active });
    }
    expect([...view.result.current.keys()]).toEqual(keys.slice(1));
  });

  it('当前正在使用的页面不会因缓存期限届满而突然重建', () => {
    vi.useFakeTimers();
    const view = renderHook(
      ({ active, available }: { active: string; available: string }) =>
        useRouteSurfaceCache(active, available),
      { initialProps: { active: 'one', available: 'one\ntwo' } },
    );
    const generation = view.result.current.get('one');
    act(() => vi.advanceTimersByTime(4 * 60 * 1_000));
    view.rerender({ active: 'one', available: 'one\ntwo\nthree' });
    expect(view.result.current.get('one')).toBe(generation);
    view.rerender({ active: 'two', available: 'one\ntwo\nthree' });
    expect(view.result.current.get('one')).toBe(generation);
    view.rerender({ active: 'one', available: 'one\ntwo\nthree' });
    expect(view.result.current.get('one')).toBe(generation);
  });
});
