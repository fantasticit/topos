import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPane } from '@/features/library/ui/AppLibrary';
import { asLibrary } from '@/features/library/data/library-parse.js';
import { WikiPane } from '@topos/plugin-wiki/surface/ui/WikiPane.js';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';

afterEach(cleanup);

it('外部源文件的删除限制经过资料库解析到达界面，保留打开位置', () => {
  const remove = vi.fn();
  const items = asLibrary([
    { id: 'external', name: 'index.html', workspaceId: 'workspace', canDeleteFile: false },
  ]);
  render(<LibraryPane items={items} onDelete={remove} onReveal={vi.fn()} />);
  expect(screen.queryByRole('button', { name: '文件操作：index.html' })).toBeNull();
  expect(items[0]?.canDeleteFile).toBe(false);
});

async function openDelete(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: `文件操作：${name}` }));
  await user.click(await screen.findByRole('menuitem', { name: '删除文件' }));
}

it('资料库删除需确认，传递行所属工作区，不触发行预览，失败允许重试', async () => {
  const user = userEvent.setup();
  const remove = vi
    .fn()
    .mockRejectedValueOnce(new Error('无法写入目录'))
    .mockResolvedValue(undefined);
  const retrieve = vi.fn();
  const refresh = vi.fn();
  const item = {
    id: 'file',
    name: 'report.md',
    kind: 'document',
    status: 'available',
    bytes: 10,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 'session',
    workspaceId: 'other',
  } as const;
  render(
    <LibraryPane items={[item]} onDelete={remove} onRetrieve={retrieve} onKindChange={refresh} />,
  );
  await openDelete(user, item.name);
  await user.click(screen.getByRole('button', { name: /取\s*消/ }));
  expect(remove).not.toHaveBeenCalled();
  await openDelete(user, item.name);
  await user.click(screen.getByRole('button', { name: /^删\s*除$/ }));
  expect(await screen.findByRole('alert')).not.toBeNull();
  expect(remove).toHaveBeenCalledWith('file', 'other');
  expect(retrieve).not.toHaveBeenCalled();
  expect(document.querySelector('[data-library-id="file"]')).not.toBeNull();
  await user.click(screen.getByRole('button', { name: /^删\s*除$/ }));
  await waitFor(() => expect(document.querySelector('[data-library-id="file"]')).toBeNull());
});

it('知识库文件操作提交相对路径，取消不改变当前选择', async () => {
  const user = userEvent.setup();
  const remove = vi.fn().mockResolvedValue(undefined);
  const snapshot = buildWikiSnapshot([
    { path: 'gen/index.md', text: '# Index' },
    { path: 'raw/source.txt', text: 'source' },
  ]);
  render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{ snapshot, loading: false, error: undefined, refresh: vi.fn(), remove }}
    />,
  );
  await openDelete(user, 'raw/source.txt');
  await user.click(screen.getByRole('button', { name: /取\s*消/ }));
  expect(remove).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
    'gen/index.md',
  );
  await openDelete(user, 'raw/source.txt');
  await user.click(screen.getByRole('button', { name: /^删\s*除$/ }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('raw/source.txt'));
});

it('删除目录内文件后移除完整路径对应行', async () => {
  const user = userEvent.setup();
  const remove = vi.fn().mockResolvedValue(undefined);
  const item = {
    id: 'nested',
    name: 'folder/report.md',
    kind: 'document',
    status: 'available',
    bytes: 10,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's',
    workspaceId: 'one',
  } as const;
  const view = render(<LibraryPane items={[item]} onDelete={remove} />);
  await user.click(view.container.querySelector('.ant-table-row-expand-icon-collapsed')!);
  await openDelete(user, 'report.md');
  await user.click(screen.getByRole('button', { name: /^删\s*除$/ }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('nested', 'one'));
  await waitFor(() => expect(document.querySelector('[data-library-id="nested"]')).toBeNull());
});
