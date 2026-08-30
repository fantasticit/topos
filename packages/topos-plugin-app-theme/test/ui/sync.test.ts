import { expect, it, vi } from 'vitest';
import type { UiAppearance, UiAppearanceSnapshot } from '@topos/ui-extension';
import { connectAppearance } from '@/ui/sync.js';

it('无需打开设置就同步主题，配置通知重读；用户变更只走插件控制面并可释放', async () => {
  const theme = {
    schemaVersion: 1 as const,
    id: 'native',
    name: 'native',
    origin: 'native' as const,
    appearance: 'light' as const,
    hero: null,
    colors: { accent: '', secondary: '', surface: '', text: '' },
  };
  let snapshot: UiAppearanceSnapshot = {
    scheme: 'light',
    font: 'serif',
    typeSize: 14,
    theme,
    themes: [],
    nativeThemes: [theme],
  };
  let listener: (() => void) | undefined;
  let changed: (() => void) | undefined;
  const off = vi.fn();
  const appearance: UiAppearance = {
    snapshot: () => snapshot,
    subscribe: (next) => {
      listener = next;
      return off;
    },
    apply: vi.fn((change) => {
      snapshot = { ...snapshot, ...change };
      listener?.();
    }),
    importImage: async () => undefined,
  };
  const call = vi.fn(async (method: string) =>
    method.endsWith('skin-list')
      ? []
      : { scheme: 'dark', font: 'serif', typeSize: 14, skinId: 'native' },
  );
  const dispose = await connectAppearance({
    appearance,
    control: { call },
    configuration: {
      subscribe(_namespace, next) {
        changed = next;
        return off;
      },
    },
  });
  expect(snapshot.scheme).toBe('dark');
  expect(call.mock.calls.filter(([method]) => method.endsWith('appearance-write'))).toHaveLength(0);
  snapshot = { ...snapshot, font: 'monospace' };
  listener?.();
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      '@topos/plugin-app-theme.appearance-write',
      expect.objectContaining({ font: 'monospace' }),
    ),
  );
  changed?.();
  await vi.waitFor(() =>
    expect(call.mock.calls.filter(([method]) => method.endsWith('skin-list'))).toHaveLength(2),
  );
  dispose?.();
  expect(off).toHaveBeenCalledTimes(2);
});
