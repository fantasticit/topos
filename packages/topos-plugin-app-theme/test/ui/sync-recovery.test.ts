import { expect, it, vi } from 'vitest';
import type { UiAppearance, UiAppearanceSnapshot, UiTheme } from '@topos/ui-extension';
import { connectAppearance } from '@/ui/sync.js';

function fixture() {
  const native: UiTheme = {
    schemaVersion: 1,
    id: 'native',
    name: '原生',
    origin: 'native',
    appearance: 'light',
    hero: null,
    colors: { accent: '#000000', secondary: '#000000', surface: '#ffffff', text: '#000000' },
  };
  const theme: UiTheme = { ...native, id: 'user-fixture', origin: 'user', name: '用户主题' };
  let snapshot: UiAppearanceSnapshot = {
    scheme: 'light',
    font: 'system-ui',
    typeSize: 14,
    theme: native,
    themes: [],
    nativeThemes: [native],
  };
  const listeners = new Set<() => void>();
  const appearance: UiAppearance = {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    apply(change) {
      snapshot = {
        ...snapshot,
        ...change,
        scheme: change.scheme ?? snapshot.scheme,
        font: change.font ?? snapshot.font,
        typeSize: change.typeSize ?? snapshot.typeSize,
        theme: change.theme ?? snapshot.theme,
        themes: change.themes ?? snapshot.themes,
      };
      for (const listener of listeners) {
        listener();
      }
    },
    importImage: async () => undefined,
  };
  return { appearance, theme, listeners };
}
it('已完成启动之后保存失败，重连仍重试本地尚未持久化的主题', async () => {
  const { appearance, theme } = fixture();
  const feedback = vi.fn();
  const first = vi.fn(async (method: string) => {
    if (method.endsWith('skin-list')) {
      return [];
    }
    if (method.endsWith('skin-save')) {
      throw new Error('断开');
    }
    return {};
  });
  const stop = await connectAppearance({
    appearance,
    control: { call: first },
    feedback: { error: feedback },
  });
  appearance.apply({ theme, themes: [theme] });
  await vi.waitFor(() => expect(feedback).toHaveBeenCalledOnce());
  expect(first.mock.calls.some(([method]) => method.endsWith('appearance-write'))).toBe(false);
  stop();
  const second = vi.fn(async (method: string) => (method.endsWith('skin-list') ? [] : {}));
  const stopSecond = await connectAppearance({ appearance, control: { call: second } });
  await vi.waitFor(() =>
    expect(second).toHaveBeenCalledWith(
      '@topos/plugin-app-theme.skin-save',
      expect.objectContaining({ id: theme.id }),
    ),
  );
  expect(appearance.snapshot().theme.id).toBe(theme.id);
  stopSecond();
});
it('同id主题正文更新也需要保存，不能只比较主题标识', async () => {
  const { appearance, theme } = fixture();
  appearance.apply({ theme, themes: [theme] });
  const call = vi.fn(async (method: string) =>
    method.endsWith('skin-list') ? [theme] : { skinId: theme.id },
  );
  const stop = await connectAppearance({ appearance, control: { call } });
  const updated = { ...theme, name: '更新后的名称' };
  appearance.apply({ theme: updated, themes: [updated] });
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      '@topos/plugin-app-theme.skin-save',
      expect.objectContaining({ name: updated.name }),
    ),
  );
  stop();
});
it('配置列表读取失败保留已显示的主题，并报告失败', async () => {
  const { appearance, theme } = fixture();
  appearance.apply({ theme, themes: [theme] });
  const error = vi.fn();
  const stop = await connectAppearance({
    appearance,
    feedback: { error },
    control: {
      async call() {
        throw new Error('读取失败');
      },
    },
  });
  expect(appearance.snapshot().themes).toEqual([theme]);
  expect(error).toHaveBeenCalledOnce();
  stop();
});

it('缺少可选端口可安全释放，损坏目录不会替换已显示主题', async () => {
  const { appearance, theme, listeners } = fixture();
  (await connectAppearance({}))();
  (await connectAppearance({ appearance }))();
  appearance.apply({ themes: [theme] });
  const error = vi.fn();
  const call = vi.fn(async () => null);
  const stop = await connectAppearance({ appearance, feedback: { error }, control: { call } });
  expect(error).toHaveBeenCalledOnce();
  expect(appearance.snapshot().themes).toEqual([theme]);
  const captured = [...listeners];
  stop();
  appearance.apply({ font: 'serif' });
  captured.forEach((listener) => listener());
  expect(call).toHaveBeenCalledTimes(2);
});

it('删除用户主题先删除持久条目再写外观，无变化通知不重复写入', async () => {
  const { appearance, theme, listeners } = fixture();
  const call = vi.fn(async (method: string) =>
    method.endsWith('skin-list') ? [theme] : { skinId: theme.id },
  );
  const stop = await connectAppearance({ appearance, control: { call } });
  listeners.forEach((listener) => listener());
  expect(call).toHaveBeenCalledTimes(2);
  appearance.apply({ themes: [], theme: appearance.snapshot().nativeThemes[0]! });
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      '@topos/plugin-app-theme.appearance-write',
      expect.any(Object),
    ),
  );
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    '@topos/plugin-app-theme.appearance-read',
    '@topos/plugin-app-theme.skin-list',
    '@topos/plugin-app-theme.skin-remove',
    '@topos/plugin-app-theme.appearance-write',
  ]);
  stop();
});

it('并发配置重读只应用最新结果，关闭后迟到响应不能覆盖状态', async () => {
  const { appearance } = fixture();
  let changed: (() => void) | undefined;
  let initial = true;
  const reads: ((value: unknown) => void)[] = [];
  const stop = await connectAppearance({
    appearance,
    control: {
      call: async (method) => {
        if (method.endsWith('skin-list')) {
          return [];
        }
        if (initial) {
          return null;
        }
        return new Promise((resolve) => {
          reads.push(resolve);
        });
      },
    },
    configuration: {
      subscribe(_namespace, listener) {
        changed = listener;
        return () => undefined;
      },
    },
  });
  initial = false;
  changed?.();
  changed?.();
  await vi.waitFor(() => expect(reads).toHaveLength(2));
  reads[1]!({ font: 'new-font' });
  await vi.waitFor(() => expect(appearance.snapshot().font).toBe('new-font'));
  reads[0]!({ font: 'old-font' });
  changed?.();
  await vi.waitFor(() => expect(reads).toHaveLength(3));
  expect(appearance.snapshot().font).toBe('new-font');
  stop();
  reads[2]!({ font: 'after-close' });
  await Promise.resolve();
  expect(appearance.snapshot().font).toBe('new-font');
});

it('初次读取期间用户修改优先保存，不被旧配置覆盖；关闭丢弃尚未发出的写入', async () => {
  const { appearance } = fixture();
  let resolveRead!: (value: unknown) => void;
  const read = new Promise((resolve) => {
    resolveRead = resolve;
  });
  const call = vi.fn(async (method: string) => {
    if (method.endsWith('skin-list')) {
      return [];
    }
    if (method.endsWith('appearance-read')) {
      return read;
    }
    return undefined;
  });
  const connecting = connectAppearance({ appearance, control: { call } });
  appearance.apply({ font: 'local-font' });
  resolveRead({ font: 'old-font' });
  const stop = await connecting;
  await vi.waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      '@topos/plugin-app-theme.appearance-write',
      expect.objectContaining({ font: 'local-font' }),
    ),
  );
  appearance.apply({ font: 'not-sent' });
  stop();
  await Promise.resolve();
  expect(call.mock.calls.filter(([method]) => method.endsWith('appearance-write'))).toHaveLength(1);
  expect(appearance.snapshot().font).toBe('not-sent');
});
