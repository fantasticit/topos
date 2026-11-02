import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarItems } from '@/surface/ui/CalendarItems.js';
import type { CalendarItem } from '@/types.js';
afterEach(cleanup);
it.each([
  { disabled: false, monthView: true },
  { disabled: true, monthView: false },
])(
  '同步会议作为只读标题呈现，不提供本地编辑或焦点入口（禁用=$disabled，当天=$monthView）',
  ({ disabled, monthView }) => {
    const item = {
      id: 'meeting',
      revision: 1,
      title: '同步会议',
      date: '2026-11-02',
      status: 'open',
      priority: 'normal',
      notes: '',
      dueAt: null,
      completedAt: null,
      source: {
        provider: 'outlook',
        account: 'local',
        externalId: 'meeting',
        startAt: 0,
        endAt: 3600000,
        allDay: false,
        cancelled: false,
      },
    } as CalendarItem;
    const edit = vi.fn();
    const change = vi.fn();
    render(
      <CalendarItems
        items={[item]}
        monthView={monthView}
        disabled={disabled}
        onEdit={edit}
        onChange={change}
      />,
    );
    const title = screen.getByRole('heading', { name: item.title, level: monthView ? 3 : 4 });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    title.focus();
    expect(document.activeElement).not.toBe(title);
    fireEvent.click(title);
    fireEvent.keyDown(title, { key: 'Enter' });
    fireEvent.keyDown(title, { key: ' ' });
    expect(edit).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  },
);

it('本地事项标题可进入焦点并编辑，禁用时不触发编辑', () => {
  const item = {
    id: 'local',
    revision: 1,
    title: '本地事项',
    date: '2026-11-02',
    status: 'open',
    priority: 'normal',
    notes: '',
    dueAt: null,
    completedAt: null,
  } as CalendarItem;
  const edit = vi.fn();
  const view = render(
    <CalendarItems items={[item]} monthView disabled={false} onEdit={edit} onChange={vi.fn()} />,
  );
  const title = screen.getByRole('button', { name: item.title });
  title.focus();
  expect(document.activeElement).toBe(title);
  fireEvent.click(title);
  expect(edit).toHaveBeenCalledWith(item);
  view.rerender(
    <CalendarItems items={[item]} monthView disabled onEdit={edit} onChange={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: item.title }));
  expect(edit).toHaveBeenCalledTimes(1);
});
