/**
 * **勾一行，就得真选中那一行。**
 *
 * 这张表的 `rowKey` 是折树时现造的 `treeKey`（`file:<空间>:<任务>:<id>`），而选中态
 * 此前记的是 `row.id`。两个键空间完全不相交：`onChange` 收到 `treeKey`、回头拿
 * `row.id` 去比，`selectedRowKeys` 恒为空数组——勾选框当场弹回未选，「已选」一直是 0。
 *
 * 既有的 `library-task.test.tsx` 抓不到它：那一条只点「全选筛选结果」，
 * 而那个按钮当时正好也按 `row.id` 写键，自己跟自己对得上。
 * 所以这一条走的是**用户真正在做的那个动作**——点某一行左边那个勾选框。
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';

afterEach(cleanup);

const items = ['第一份.md', 'reports/第二份.md', '第三份.md'].map((name, index) => ({
  id: String(index),
  name,
  workspaceId: 'w',
  sessionId: 's',
  kind: 'document',
  status: 'available',
  bytes: 10,
  createdAt: 1,
  mediaType: 'text/markdown',
}));

/** 「已选 N 项」那一格的数，从 `data-*` 钩子上读，不读文案。 */
function selectedCount(): string | null {
  return (
    document
      .querySelector('[data-library-selection-count]')
      ?.getAttribute('data-library-selection-count') ?? null
  );
}

/** 第 N 个可勾的文件行（分组行与目录行的勾选框是 disabled 的，跳过）。 */
function fileCheckboxes(): HTMLInputElement[] {
  return screen
    .getAllByRole('checkbox')
    .filter((box): box is HTMLInputElement => !(box as HTMLInputElement).disabled)
    .slice(1); // 首个是表头的全选
}

it('点一行的勾选框即选中该行，已选数跟着走，提交给下游的是那一行原始记录', async () => {
  const add = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<LibraryPane items={items} onAddToTask={add} />);
  expect(selectedCount()).toBeNull();

  // 按文件身份定位，不假设不同系统中文排序后的最后一行都是这份文件。
  const row = screen.getByRole('row', { name: /第三份\.md/u });
  const third = within(row).getByRole('checkbox') as HTMLInputElement;
  await user.click(third);
  expect(third.checked).toBe(true);
  expect(selectedCount()).toBe('1');

  await user.click(screen.getByRole('button', { name: '添加到任务' }));
  expect(add).toHaveBeenCalledTimes(1);
  expect(add.mock.calls[0]?.[0]).toEqual([items[2]]);
});

it('再点一下即取消，已选数退回 0', async () => {
  const user = userEvent.setup();
  render(<LibraryPane items={items} onAddToTask={vi.fn()} />);
  const box = fileCheckboxes()[0]!;
  await user.click(box);
  expect(selectedCount()).toBe('1');
  await user.click(box);
  expect(box.checked).toBe(false);
  expect(selectedCount()).toBeNull();
});

it('「全选筛选结果」写进去的键，表格认得——每一行的勾选框都是选中的', async () => {
  const user = userEvent.setup();
  render(<LibraryPane items={items} onAddToTask={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  expect(selectedCount()).toBe(String(items.length));
  // 此前这里全是未选：写回去的是 `row.id`，表格按 `treeKey` 找，一个都对不上。
  expect(fileCheckboxes().every((box) => box.checked)).toBe(true);
});

it('同一份 id 落在两个任务下时，勾其中一行不会连带勾上另一行', async () => {
  const shared = [
    { ...items[0]!, sessionId: 's1' },
    { ...items[0]!, sessionId: 's2' },
  ];
  const add = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<LibraryPane items={shared} onAddToTask={add} />);
  const boxes = fileCheckboxes();
  expect(boxes).toHaveLength(2);
  await user.click(boxes[1]!);
  expect(selectedCount()).toBe('1');
  expect(boxes[0]!.checked).toBe(false);
  await user.click(screen.getByRole('button', { name: '添加到任务' }));
  expect(add.mock.calls[0]?.[0]).toEqual([shared[1]]);
});

it('删掉一行之后，剩下那几行的选中态不受影响', async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  const view = render(<LibraryPane items={items} onDelete={remove} />);
  const boxes = fileCheckboxes();
  await user.click(boxes[0]!);
  await user.click(boxes[boxes.length - 1]!);
  expect(selectedCount()).toBe('2');
  view.rerender(<LibraryPane items={[items[0]!, items[2]!]} onDelete={remove} />);
  expect(selectedCount()).toBe('2');
});

it('分组行与目录行不可勾选', () => {
  render(<LibraryPane items={items} onAddToTask={vi.fn()} />);
  const table = screen.getByRole('table');
  // 目录收起时只有两份可见文件，以及表头的全选入口。
  expect(within(table).getAllByRole('checkbox')).toHaveLength(3);
  expect(
    within(table)
      .getAllByRole('checkbox')
      .every((box) => !(box as HTMLInputElement).disabled),
  ).toBe(true);
});

it('键盘清除批量选择后，焦点回到全选入口', async () => {
  const user = userEvent.setup();
  render(<LibraryPane items={items} onAddToTask={vi.fn()} />);
  const selectAll = screen.getByRole('button', { name: '全选筛选结果' });
  selectAll.focus();
  await user.keyboard('{Enter}');
  screen.getByRole('button', { name: '清除选择' }).focus();
  await user.keyboard('{Enter}');
  expect(selectedCount()).toBeNull();
  expect(document.activeElement).toBe(selectAll);
});
