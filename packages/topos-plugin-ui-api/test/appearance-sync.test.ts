import { afterEach, expect, it, vi } from 'vitest';

import { createAppearanceSync } from '@/appearance-sync.js';

afterEach(() => vi.unstubAllGlobals());

it('外观扩展字段进入文档根；旧消息清除先前风格与动效', () => {
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {
        /* 此例仅检查跨消息状态，不模拟浏览器调度。 */
      }
      disconnect() {
        /* 无已订阅资源。 */
      }
    },
  );
  const root = { dataset: {}, style: {} } as HTMLElement;
  const sync = createAppearanceSync(root, false);
  sync.apply({
    kind: 'topos.surface.appearance',
    scheme: 'dark',
    backgroundImage: 'off',
    controlStyle: 'illustrated',
    motion: 'reduce',
  } as Parameters<typeof sync.apply>[0]);
  expect(root.dataset['controlStyle']).toBe('illustrated');
  expect(root.dataset['motion']).toBe('reduce');
  sync.apply({ kind: 'topos.surface.appearance', scheme: 'light', backgroundImage: 'off' });
  expect(root.dataset['controlStyle']).toBeUndefined();
  expect(root.dataset['motion']).toBe('system');
  sync.stop();
});
