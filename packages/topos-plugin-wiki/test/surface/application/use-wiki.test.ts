// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWiki } from '@/surface/application/use-wiki.js';
import type { WikiService } from '@/surface/model/ports.js';

afterEach(cleanup);
it('工作区切换丢弃旧请求，读取失败明确呈现并支持重试', async () => {
  let finishOld: (value: unknown) => void = () => undefined;
  const old = new Promise((resolve) => {
    finishOld = resolve;
  });
  const call = vi
    .fn()
    .mockReturnValueOnce(old)
    .mockRejectedValueOnce(new Error('读取失败'))
    .mockResolvedValue({ initialized: true, pages: [], links: [] });
  const service = { snapshot: call } as WikiService;
  const { result, rerender } = renderHook(({ workspaceId }) => useWiki(service, workspaceId), {
    initialProps: { workspaceId: 'one' },
  });
  rerender({ workspaceId: 'two' });
  await waitFor(() => expect(result.current.error).toBeDefined());
  await act(async () => {
    finishOld({ initialized: false, pages: [], links: [] });
    await old;
  });
  expect(result.current.snapshot).toBeUndefined();
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.snapshot?.initialized).toBe(true));
  expect(call).toHaveBeenLastCalledWith('two');
});

it('删除按发起工作区执行，迟到结果不刷新另一个工作区', async () => {
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const service = {
    snapshot: vi.fn().mockResolvedValue({ initialized: true, pages: [], links: [] }),
    remove: vi.fn().mockReturnValue(pending),
  };
  const view = renderHook(({ id }) => useWiki(service, id), { initialProps: { id: 'one' } });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  let deletion: Promise<void> | undefined;
  act(() => {
    deletion = view.result.current.remove?.('raw/source.txt');
  });
  view.rerender({ id: 'two' });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  const reads = service.snapshot.mock.calls.length;
  await act(async () => {
    finish();
    await deletion;
  });
  expect(service.remove).toHaveBeenCalledWith('one', 'raw/source.txt');
  expect(service.snapshot).toHaveBeenCalledTimes(reads);
});
