import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(cleanup);
it('无删除权限也可多选添加，失败保留选择，成功只提交所选原始记录', async () => {
  const items = ['a.md', 'folder/b.md'].map((name, i) => ({
    id: String(i),
    name,
    workspaceId: `w${i}`,
    sessionId: 's',
    kind: 'document',
    status: 'available',
    bytes: 10,
    createdAt: 1,
    mediaType: 'text/markdown',
  }));
  const add = vi.fn().mockRejectedValueOnce(new Error('连接已断开')).mockResolvedValue(undefined);
  const retrieve = vi.fn();
  const user = userEvent.setup();
  render(<LibraryPane items={items} onAddToTask={add} onRetrieve={retrieve} />);
  expect(screen.queryByRole('button', { name: '添加到任务' })).toBeNull();
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  const button = screen.getByRole('button', { name: '添加到任务' });
  await user.click(button);
  await screen.findByRole('alert');
  expect(add).toHaveBeenCalledWith(items, expect.any(AbortSignal), expect.any(Function));
  await user.click(button);
  await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
  expect(add.mock.calls[1]).toEqual([items, expect.any(AbortSignal), expect.any(Function)]);
  expect(retrieve).not.toHaveBeenCalled();
});

it('离开文件页中止仍在准备的引用请求', async () => {
  const item = {
    id: 'a',
    name: 'a.md',
    workspaceId: 'w',
    sessionId: 's',
    kind: 'document',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'text/markdown',
  };
  let complete!: () => void;
  const add = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  const user = userEvent.setup();
  const view = render(<LibraryPane items={[item]} onAddToTask={add} />);
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  await user.click(screen.getByRole('button', { name: '添加到任务' }));
  const signal = (add.mock.calls[0] as unknown as [unknown, AbortSignal])[1];
  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
  complete();
});
