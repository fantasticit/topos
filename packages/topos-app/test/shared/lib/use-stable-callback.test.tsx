/**
 * **身份不变，行为跟着最新一次渲染走。**
 *
 * 往 `memo` 过的子组件传回调，身份一变 memo 就白做；而冻住身份又不能冻住闭包——
 * 否则子组件点下去调的是好几帧之前的那份逻辑，屏幕上看起来一切正常。
 */
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useStableCallback } from '@/shared/lib/use-stable-callback.js';

it('重渲之间返回同一个函数', () => {
  const { result, rerender } = renderHook(({ tag }) => useStableCallback(() => tag), {
    initialProps: { tag: 'a' },
  });
  const first = result.current;
  rerender({ tag: 'b' });
  expect(result.current).toBe(first);
});

it('调用的是最近一次渲染交进来的那份实现', () => {
  const { result, rerender } = renderHook(
    ({ tag }) => useStableCallback((suffix: string) => `${tag}${suffix}`),
    { initialProps: { tag: 'a' } },
  );
  rerender({ tag: 'b' });
  expect(result.current('!')).toBe('b!');
});
