import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useLatched } from '@/shared/lib/use-latched.js';

it('曾经为真即一直为真；从未为真时保持为假', () => {
  const view = renderHook(({ value }) => useLatched(value), { initialProps: { value: false } });
  expect(view.result.current).toBe(false);
  view.rerender({ value: true });
  expect(view.result.current).toBe(true);
  view.rerender({ value: false });
  expect(view.result.current).toBe(true);
});
