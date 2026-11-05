import { expect, it, vi } from 'vitest';

import { surfaceRootOptions } from '@/surface-root.js';

it('独立加载的界面模块仍为每个保留根生成不同的可访问ID命名空间', async () => {
  const first = surfaceRootOptions();
  vi.resetModules();
  const secondModule = await import('@/surface-root.js');
  const second = secondModule.surfaceRootOptions();
  const third = secondModule.surfaceRootOptions();
  expect(first.identifierPrefix.length).toBeGreaterThan(0);
  expect(
    new Set([first.identifierPrefix, second.identifierPrefix, third.identifierPrefix]).size,
  ).toBe(3);
});
