import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useStableArray } from '@/shared/lib/use-stable-array.js';

const A = { id: 'a' };
const B = { id: 'b' };

it('元素都没变时交回上一份数组', () => {
  const { result, rerender } = renderHook(({ items }) => useStableArray(items), {
    initialProps: { items: [A, B] },
  });
  const first = result.current;
  rerender({ items: [A, B] });
  expect(result.current).toBe(first);
});

it('有一个元素换了，就交出新的那份', () => {
  const { result, rerender } = renderHook(({ items }) => useStableArray(items), {
    initialProps: { items: [A, B] },
  });
  const next = [A, { id: 'b' }];
  rerender({ items: next });
  expect(result.current).toBe(next);
});

it('长度变了也交出新的那份', () => {
  const { result, rerender } = renderHook(({ items }) => useStableArray(items), {
    initialProps: { items: [A] as readonly { id: string }[] },
  });
  const next = [A, B];
  rerender({ items: next });
  expect(result.current).toBe(next);
});
