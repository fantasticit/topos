import { afterEach, expect, it, vi } from 'vitest';
import { SURFACE_PROPERTIES } from '@topos/plugin-contract';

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

it('表面闭集随根样式变化重新解析，停用后撤销观察', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let snapshot = 'rgb(10, 20, 30)';
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: () => 'var(--base)',
    backgroundColor: snapshot,
  }));
  const postMessage = vi.fn();
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  const before = postMessage.mock.lastCall?.[0].surfaces;
  snapshot = 'rgb(30, 20, 10)';
  root.style.setProperty('--base', snapshot);
  await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
  expect(postMessage.mock.lastCall?.[0].surfaces).not.toEqual(before);
  stop();
  root.style.setProperty('--base', 'initial');
  await Promise.resolve();
  expect(postMessage).toHaveBeenCalledTimes(2);
  root.remove();
});

it('仅系统材质偏好变化时也更新表面，关闭端口撤销媒体监听', () => {
  let snapshot = 'rgb(10, 20, 30)';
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
    getPropertyValue: (name: string) => (name === '--surface-card' ? 'var(--base)' : ''),
    backgroundColor: snapshot,
  }));
  const postMessage = vi.fn();
  const root = document.createElement('div');
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  snapshot = 'rgb(30, 20, 10)';
  listeners.forEach((listener) => listener());
  expect(postMessage.mock.lastCall?.[0].surfaces['--surface-card']).toBe(snapshot);
  stop();
  expect(remove).toHaveBeenCalledTimes(3);
  expect(listeners.size).toBe(0);
});

it('跨文档表面先通过实际颜色属性解析，消息不携带变量依赖', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const postMessage = vi.fn();
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    getPropertyValue: () => 'hsl(var(--background) / 0.98)',
    backgroundColor: element === root ? '' : 'rgba(240, 240, 235, 0.98)',
  }));
  const stop = pushSurfaceAppearance({ postMessage } as unknown as MessagePort, root, vi.fn());
  const values = Object.values(postMessage.mock.lastCall?.[0].surfaces ?? {});
  expect(values.length).toBe(SURFACE_PROPERTIES.length);
  expect(values.every((value) => typeof value === 'string' && !value.includes('var('))).toBe(true);
  expect(root.childElementCount).toBe(0);
  stop();
  root.remove();
});

it('表面颜色在承载节点上解析：承载层改写的页面底色进入隔离文档，缺省仍按根节点', () => {
  const root = document.createElement('div');
  const host = document.createElement('div');
  root.append(host);
  document.body.append(root);
  // 承载节点把页面底色改写为透明，根节点是整窗底色；探针按所在父节点取值。
  const pageColor = (element: Element) =>
    element === host ? 'rgba(0, 0, 0, 0)' : 'rgb(242, 242, 237)';
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    getPropertyValue: (name: string) => (name === '--surface-page' ? 'var(--page)' : ''),
    backgroundColor: element.parentElement ? pageColor(element.parentElement) : '',
  }));
  const hosted = vi.fn();
  const stopHosted = pushSurfaceAppearance(
    { postMessage: hosted } as unknown as MessagePort,
    root,
    vi.fn(),
    () => host,
  );
  expect(hosted.mock.lastCall?.[0].surfaces['--surface-page']).toBe('rgba(0, 0, 0, 0)');
  const plain = vi.fn();
  const stopPlain = pushSurfaceAppearance(
    { postMessage: plain } as unknown as MessagePort,
    root,
    vi.fn(),
  );
  expect(plain.mock.lastCall?.[0].surfaces['--surface-page']).toBe('rgb(242, 242, 237)');
  stopHosted();
  stopPlain();
  root.remove();
});
