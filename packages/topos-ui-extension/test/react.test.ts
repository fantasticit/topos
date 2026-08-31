// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createUiReactRoot } from '@/react.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  vi.restoreAllMocks();
});
it('外层React卸载时延迟释放插件根，不在提交过程中递归卸载另一棵根', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const inner = document.createElement('div');
  const outer = document.createElement('div');
  const cleanup = vi.fn();
  function Child() {
    useEffect(() => cleanup, []);
    return createElement('span');
  }
  function Parent() {
    useEffect(() => {
      const root = createUiReactRoot(inner);
      root.render(createElement(Child));
      return () => root.unmount();
    }, []);
    return null;
  }
  const root = createRoot(outer);
  await act(async () => root.render(createElement(Parent)));
  await act(async () => root.unmount());
  expect(cleanup).toHaveBeenCalledOnce();
  expect(
    error.mock.calls.filter(([message]) => String(message).includes('synchronously unmount')),
  ).toEqual([]);
});
it('同容器在延迟卸载前再次挂载，不复用旧组件状态且旧释放不影响新根', async () => {
  const container = document.createElement('div');
  const effect = vi.fn();
  const cleanup = vi.fn();
  function Child() {
    useEffect(() => {
      effect();
      return cleanup;
    }, []);
    return createElement('span');
  }
  const first = createUiReactRoot(container);
  await act(async () => first.render(createElement(Child)));
  first.unmount();
  const second = createUiReactRoot(container);
  await act(async () => second.render(createElement(Child)));
  expect(effect).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledOnce();
  expect(() => first.render(null)).toThrow();
  await act(async () => second.unmount());
  expect(cleanup).toHaveBeenCalledTimes(2);
});
it('活动容器不能被两个插件根同时占用，重复释放幂等', async () => {
  const container = document.createElement('div');
  const root = createUiReactRoot(container);
  expect(() => createUiReactRoot(container)).toThrow();
  await act(async () => {
    root.unmount();
    root.unmount();
  });
  const next = createUiReactRoot(container);
  await act(async () => next.unmount());
});
