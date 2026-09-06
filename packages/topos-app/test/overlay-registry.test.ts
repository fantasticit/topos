import { expect, it } from 'vitest';
import { openOverlayCount, registerOpenOverlay } from '@/overlay-registry.js';

it('浮层开合计数，叠开叠关都对得上', () => {
  expect(openOverlayCount()).toBe(0);
  const first = registerOpenOverlay();
  const second = registerOpenOverlay();
  expect(openOverlayCount()).toBe(2);
  first();
  expect(openOverlayCount()).toBe(1);
  second();
  expect(openOverlayCount()).toBe(0);
});

it('同一个释放函数调第二次不会把计数拖到负数', () => {
  const release = registerOpenOverlay();
  release();
  release();
  expect(openOverlayCount()).toBe(0);
});
