// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { useWiki } from '@/surface/application/use-wiki.js';

it('同一范围刷新失败保留快照；换范围不展示旧数据', async () => {
  const snapshot = buildWikiSnapshot([{ path: 'gen/index.md', text: '# 目录' }]);
  let failRead: (error: Error) => void = () => {};
  const pending = new Promise<typeof snapshot>((_resolve, reject) => {
    failRead = reject;
  });
  const read = vi
    .fn()
    .mockResolvedValueOnce(snapshot)
    .mockReturnValueOnce(pending)
    .mockReturnValueOnce(new Promise(() => undefined));
  const service = { snapshot: read };
  const { result, rerender } = renderHook(({ id }) => useWiki(service, id), {
    initialProps: { id: 'first' },
  });
  await act(async () => {});
  expect(result.current.snapshot).toBe(snapshot);
  act(() => result.current.refresh());
  expect(result.current.loading).toBe(true);
  expect(result.current.snapshot).toBe(snapshot);
  await act(async () => failRead(new Error('读取未完成')));
  expect(result.current.loading).toBe(false);
  expect(result.current.error).toBeDefined();
  expect(result.current.snapshot).toBe(snapshot);
  rerender({ id: 'second' });
  expect(result.current.snapshot).toBeUndefined();
});
