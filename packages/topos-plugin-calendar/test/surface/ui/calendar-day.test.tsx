import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarPage } from '@/surface/ui/CalendarPage.js';

afterEach(cleanup);
it('日期进入当天详情，返回恢复日期焦点；方向键不进入详情', async () => {
  const call = vi.fn().mockResolvedValue({ items: [] });
  render(
    <CalendarPage
      bridge={{ call }}
      workspaces={[]}
      onCompose={vi.fn()}
      initialView={{ day: '2026-10-05', mode: 'month', filter: 'all' }}
    />,
  );
  const date = await screen.findByRole('button', { name: '2026-10-05，0 项事项' });
  fireEvent.keyDown(date, { key: 'ArrowRight' });
  expect(screen.queryByRole('button', { name: '返回月历' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2026-10-06，0 项事项' }));
  expect(screen.queryByRole('button', { name: '2026-10-06，0 项事项' })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  expect(screen.getByRole('tab', { name: '月历' }).getAttribute('aria-selected')).toBe('false');
  const next = screen.getByRole('button', { name: '后一天' });
  next.focus();
  fireEvent.click(next);
  expect(document.activeElement).toBe(next);
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  expect((screen.getByLabelText('计划日期') as HTMLInputElement).value).toBe('2026-10-07');
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
  fireEvent.click(screen.getByRole('button', { name: '返回月历' }));
  await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe('2026-10-07'));
  expect(call.mock.calls.every(([method]) => method === 'calendar.list')).toBe(true);
});

it('当日页签独立选中，点击月历页签返回所选日期', async () => {
  render(
    <CalendarPage
      bridge={{ call: async () => ({ items: [] }) }}
      workspaces={[]}
      onCompose={vi.fn()}
      initialView={{ day: '2026-10-07', mode: 'day', filter: 'all' }}
    />,
  );
  expect(screen.getByRole('tab', { name: '当日' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '月历' }));
  await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe('2026-10-07'));
});
