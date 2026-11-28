import { afterEach, expect, it, vi } from 'vitest';

import { pushSurfaceAppearance } from '@/app/routing/plugin-surface-appearance-push.js';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('仅控件风格或动效改变也推送新序号，切回后显式发送默认值', async () => {
  const root = document.createElement('div');
  const postMessage = vi.fn();
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  root.dataset.controlStyle = 'illustrated';
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({
    controlStyle: 'illustrated',
    motion: 'system',
    revision: 2,
  });
  root.dataset.motion = 'reduce';
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({
    controlStyle: 'illustrated',
    motion: 'reduce',
    revision: 3,
  });
  delete root.dataset.controlStyle;
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(4));
  expect(postMessage.mock.lastCall?.[0]).toMatchObject({ controlStyle: 'default', revision: 4 });
  stop();
  root.dataset.motion = 'system';
  await Promise.resolve();
  expect(postMessage).toHaveBeenCalledTimes(4);
});

it('表面闭集随根样式变化推送，停用后撤销观察', async () => {
  const root = document.createElement('div');
  const postMessage = vi.fn();
  document.body.append(root);
  root.style.setProperty('--surface-card', 'inherit');
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  expect(postMessage.mock.lastCall?.[0].surfaces?.['--surface-card']).toBe('inherit');
  root.style.setProperty('--surface-card', 'initial');
  await vi.waitFor(() =>
    expect(postMessage.mock.lastCall?.[0].surfaces?.['--surface-card']).toBe('initial'),
  );
  stop();
  root.remove();
});

it('仅系统材质偏好变化时也更新表面，关闭端口撤销媒体监听', () => {
  let snapshot = 'inherit';
  const listeners = new Set<() => void>();
  const remove = vi.fn((_: string, listener: () => void) => listeners.delete(listener));
  vi.spyOn(window, 'matchMedia').mockImplementation(
    () =>
      ({
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: remove,
      }) as unknown as MediaQueryList,
  );
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (name: string) => (name === '--surface-card' ? snapshot : ''),
  }));
  const postMessage = vi.fn();
  const root = document.createElement('div');
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  snapshot = 'initial';
  listeners.forEach((listener) => listener());
  expect(postMessage.mock.lastCall?.[0].surfaces['--surface-card']).toBe(snapshot);
  stop();
  expect(remove).toHaveBeenCalledTimes(3);
  expect(listeners.size).toBe(0);
});
