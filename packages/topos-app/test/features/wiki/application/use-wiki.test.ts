import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWiki } from '@/features/wiki/application/use-wiki';
import type { WikiService } from '@/features/wiki/model/ports';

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
