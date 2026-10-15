import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarMonth } from '@/surface/ui/CalendarMonth.js';
import type { CalendarItem } from '@/types.js';
afterEach(cleanup);
it('可通过完整事项标题定位日期并选择当日详情', () => {
  const select = vi.fn();
  const item = {
    id: 'meeting',
    date: '2026-09-29',
    title: '完成项目方案评审并确认交付时间',
    priority: 'high',
    status: 'open',
    dueAt: null,
  } as CalendarItem;
  render(<CalendarMonth day="2026-09-28" items={[item]} onSelect={select} />);
  fireEvent.click(screen.getByRole('button', { name: /完成项目方案评审并确认交付时间/ }));
  expect(select).toHaveBeenCalledWith('2026-09-29');
});
it('方向键跨月后更新日期并保留键盘焦点', async () => {
  function View() {
    const [day, setDay] = useState('2026-09-30');
    return <CalendarMonth day={day} items={[]} onSelect={setDay} />;
  }
  render(<View />);
  const before = screen.getByRole('button', { name: '2026-09-30，0 项事项' });
  before.focus();
  fireEvent.keyDown(before, { key: 'ArrowRight' });
  await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe('2026-10-01'));
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
  await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe('2026-09-30'));
});
