// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWikiService } from '@/surface/data/wiki-service.js';
import { useWiki } from '@/surface/application/use-wiki.js';
afterEach(cleanup);
it('服务将图片、删除与改名请求绑定工作区并保留失败', async () => {
  expect(createWikiService(undefined)).toBeUndefined();
  const call = vi.fn().mockResolvedValue('image');
  const service = createWikiService({ call })!;
  await service.image?.('one', 'raw/a.png');
  await service.remove?.('one', 'gen/a.md');
  call.mockResolvedValueOnce({ path: 'gen/b.md' });
  expect(await service.rename?.('one', 'gen/a.md', 'b.md')).toBe('gen/b.md');
  expect(call.mock.calls).toEqual([
    ['wiki.image', { workspaceId: 'one', path: 'raw/a.png' }],
    ['wiki.delete', { workspaceId: 'one', path: 'gen/a.md', confirmed: true }],
    ['wiki.rename', { workspaceId: 'one', path: 'gen/a.md', name: 'b.md' }],
  ]);
  call.mockRejectedValueOnce(new Error('offline'));
  await expect(service.snapshot('one')).rejects.toThrow('offline');
});
it('未连接时明确失败，恢复服务后支持图片、焦点刷新与删除改名刷新', async () => {
  const view = renderHook(({ service }) => useWiki(service, 'one'), {
    initialProps: { service: undefined as ReturnType<typeof createWikiService> },
  });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  await expect(view.result.current.image?.('x')).rejects.toThrow();
  const call = vi.fn().mockResolvedValue({ initialized: false, pages: [], links: [] });
  view.rerender({ service: createWikiService({ call }) });
  await waitFor(() => expect(view.result.current.snapshot).toBeDefined());
  await act(async () => {
    await view.result.current.image?.('raw/x');
    await view.result.current.remove?.('gen/x');
  });
  call.mockResolvedValueOnce({ path: 'gen/y.md' });
  await act(async () => {
    expect(await view.result.current.rename?.('gen/x.md', 'y.md')).toBe('gen/y.md');
  });
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  expect(call.mock.calls.filter((c) => c[0] === 'wiki.snapshot').length).toBeGreaterThan(1);
});
