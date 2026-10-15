import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(cleanup);
const items = ['a.md', 'folder/b.md', 'c.md'].map((name, i) => ({
  id: String(i),
  name,
  workspaceId: `w${i}`,
  sessionId: 's',
  kind: 'document',
  status: 'available' as const,
  bytes: 10,
  createdAt: 1,
  mediaType: 'text/markdown',
}));
it('多选删除需确认，不打开预览，部分失败保留文件并可重试', async () => {
  const user = userEvent.setup();
  const retrieve = vi.fn();
  const remove = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('文件被占用'))
    .mockResolvedValue(undefined);
  render(<LibraryPane items={items} onDelete={remove} onRetrieve={retrieve} />);
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  await user.click(screen.getByRole('button', { name: '删除所选' }));
  await user.click(screen.getByRole('button', { name: /取\s*消/ }));
  expect(remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '删除所选' }));
  await user.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(3));
  expect(retrieve).not.toHaveBeenCalled();
  expect(remove.mock.calls).toEqual([
    ['0', 'w0'],
    ['1', 'w1'],
    ['2', 'w2'],
  ]);
  expect(await screen.findByRole('alert')).not.toBeNull();
  await user.click(screen.getByRole('button', { name: '重试失败项' }));
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(4));
  expect(remove.mock.calls[3]).toEqual(['1', 'w1']);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
it('筛选收敛选中项，全选包含折叠目录里的文件，清除不触发删除', async () => {
  const user = userEvent.setup();
  const remove = vi.fn();
  render(<LibraryPane items={items} onDelete={remove} />);
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  await user.type(screen.getByRole('textbox', { name: '搜索我的文件' }), 'a.md');
  await user.click(screen.getByRole('button', { name: '删除所选' }));
  await user.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  expect(remove).toHaveBeenCalledWith('0', 'w0');
});

it('同一物理文件的多个历史版本只删除一次，全部对应记录离开列表', async () => {
  const user = userEvent.setup();
  const versions = [
    { ...items[0]!, id: 'old', digest: 'old-digest' },
    { ...items[0]!, id: 'new', digest: 'new-digest' },
  ];
  const remove = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('ENOENT'));
  render(<LibraryPane items={versions} onDelete={remove} />);
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  await user.click(screen.getByRole('button', { name: '删除所选' }));
  await user.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(remove).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[data-library-id="old"]')).toBeNull();
  expect(document.querySelector('[data-library-id="new"]')).toBeNull();
});
