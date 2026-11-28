import { afterEach, expect, it, vi } from 'vitest';

import { SURFACE_PROPERTIES } from '@topos/plugin-contract';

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

it('全部公开表面值同步到隔离文档，旧消息撤销上次表面覆盖', () => {
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const values = new Map<string, string>();
  const root = {
    dataset: {},
    style: {
      getPropertyValue: (name: string) => values.get(name) ?? '',
      setProperty: (name: string, value: string) => values.set(name, value),
      removeProperty: (name: string) => values.delete(name),
    },
  } as unknown as HTMLElement;
  const sync = createAppearanceSync(root, false);
  sync.apply({
    kind: 'topos.surface.appearance',
    scheme: 'dark',
    backgroundImage: 'on',
    surfaces: Object.fromEntries(SURFACE_PROPERTIES.map((name) => [name, 'inherit'])),
  });
  expect([...values.keys()]).toEqual([...SURFACE_PROPERTIES]);
  expect(values.has('--surface-control')).toBe(true);
  expect(values.has('--surface-row-hover')).toBe(true);
  expect(values.has('--surface-row-selected')).toBe(true);
  expect(values.has('--surface-border')).toBe(true);
  sync.apply({ kind: 'topos.surface.appearance', scheme: 'light', backgroundImage: 'off' });
  expect(values.size).toBe(0);
  sync.stop();
});
