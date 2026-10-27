import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarItems } from '@/surface/ui/CalendarItems.js';
import type { CalendarItem } from '@/types.js';
afterEach(cleanup);
it('删除先显示应用确认框，确认后才提交对应版本', async () => {
  const item: CalendarItem = {
    id: 'item',
    revision: 7,
    title: '方案',
    date: '2026-09-29',
    status: 'open',
    priority: 'normal',
    notes: '',
    dueAt: null,
    remindAt: null,
    workspaceId: null,
    completedAt: null,
    notifiedAt: null,
    acknowledgedAt: null,
    createdAt: 0,
    updatedAt: 0,
  };
  const change = vi.fn(async () => undefined);
  render(
    <CalendarItems
      items={[item]}
      monthView={true}
      disabled={false}
      onEdit={vi.fn()}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '更多操作：方案' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除事项' }));
  await screen.findByRole('dialog');
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /删\s*除/ }));
  await waitFor(() => expect(change).toHaveBeenCalledWith('remove', { id: 'item', revision: 7 }));
});

it('勾选完成与恢复均提交当前版本，禁用时不允许变更', () => {
  const item = {
    id: 'toggle',
    revision: 3,
    title: '交付',
    date: '2026-10-05',
    status: 'open',
    priority: 'normal',
    notes: '',
    dueAt: null,
    completedAt: null,
  } as CalendarItem;
  const change = vi.fn(async () => undefined);
  const edit = vi.fn();
  const view = render(
    <CalendarItems items={[item]} monthView disabled={false} onEdit={edit} onChange={change} />,
  );
  fireEvent.click(screen.getByRole('checkbox'));
  expect(change).toHaveBeenLastCalledWith('save', { id: 'toggle', revision: 3, status: 'done' });
  view.rerender(
    <CalendarItems
      items={[{ ...item, status: 'done', revision: 4 }]}
      monthView
      disabled={false}
      onEdit={edit}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole('checkbox'));
  expect(change).toHaveBeenLastCalledWith('save', { id: 'toggle', revision: 4, status: 'open' });
  view.rerender(
    <CalendarItems items={[item]} monthView disabled onEdit={edit} onChange={change} />,
  );
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  expect(change).toHaveBeenCalledTimes(2);
});
