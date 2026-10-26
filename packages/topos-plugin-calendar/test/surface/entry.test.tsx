import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SurfaceContext } from '@topos/ui/surface.js';
import { calendarSurface } from '@/surface/entry.js';
import { localDay, moveMonth } from '@/surface/model/calendar.js';
import { calendarNavigation } from '@/surface/model/navigation.js';
afterEach(() => {
  cleanup();
  calendarNavigation.clear();
  sessionStorage.clear();
});
it('提醒从其他页面进入当天，已在日历时也响应新的定位请求', async () => {
  const context = {
    bridge: { call: async () => ({ items: [] }) },
    capabilities: [{ id: 'personal-calendar', enabled: true }],
    workspaces: [],
    onCompose: vi.fn(),
  } as unknown as SurfaceContext;
  const Page = calendarSurface.Component;
  const view = render(<Page active={false} context={context} />);
  act(() => calendarNavigation.open('2026-10-05'));
  view.rerender(<Page active context={context} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建事项' }));
  expect((screen.getByLabelText('计划日期') as HTMLInputElement).value).toBe('2026-10-05');
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
  act(() => calendarNavigation.open('2026-10-08'));
  fireEvent.click(screen.getByRole('button', { name: '返回月历' }));
  await waitFor(() => expect(document.activeElement?.getAttribute('data-day')).toBe('2026-10-08'));
});
it('离开日历再返回时恢复月份、视图和筛选', async () => {
  const day = moveMonth(localDay(new Date()), 1);
  const item = {
    revision: 1,
    date: day,
    notes: '',
    priority: 'normal',
    workspaceId: null,
    dueAt: null,
    remindAt: null,
    completedAt: null,
    acknowledgedAt: null,
    notifiedAt: null,
    createdAt: 0,
    updatedAt: 0,
  };
  const call = vi.fn(async () => ({
    items: [
      { ...item, id: 'open', title: '待处理记录', status: 'open' },
      { ...item, id: 'done', title: '完成记录', status: 'done' },
    ],
  }));
  const context = {
    bridge: { call },
    capabilities: [{ id: 'personal-calendar', enabled: true }],
    workspaces: [],
    onCompose: vi.fn(),
  } as unknown as SurfaceContext;
  const Page = calendarSurface.Component;
  const view = render(<Page active context={context} />);
  await waitFor(() => expect(call).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: '下一月' }));
  fireEvent.click(screen.getByRole('tab', { name: '事项列表' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '完成状态' }));
  fireEvent.click(
    await screen.findByText('已完成', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: '待处理记录' })).toBeNull());
  view.rerender(<Page active={false} context={context} />);
  view.rerender(<Page active context={context} />);
  expect(screen.getByRole('tab', { name: '事项列表' }).getAttribute('aria-selected')).toBe('true');
  await screen.findByRole('button', { name: '完成记录' });
  expect(screen.queryByRole('button', { name: '待处理记录' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '月历' }));
  expect(
    view.container.querySelector('[data-day][aria-pressed="true"]')?.getAttribute('data-day'),
  ).toBe(day);
});
it('停用状态不读取事项，启用后打开页面才读取，关闭后卸载', async () => {
  const call = vi.fn(async () => ({ items: [] }));
  const context = {
    bridge: { call },
    capabilities: [],
    workspaces: [],
    onCompose: vi.fn(),
    onManageSkills: vi.fn(),
  } as unknown as SurfaceContext;
  const Page = calendarSurface.Component;
  const view = render(<Page active={true} context={context} />);
  expect(call).not.toHaveBeenCalled();
  view.rerender(
    <Page
      active={true}
      context={{ ...context, capabilities: [{ id: 'personal-calendar', enabled: true }] }}
    />,
  );
  await waitFor(() => expect(call).toHaveBeenCalledWith('calendar.list'));
  view.rerender(<Page active={false} context={context} />);
  expect(view.container.childElementCount).toBe(0);
});

it('界面实际卸载重挂载后仍保留用户选择的月份与列表模式', async () => {
  const context = {
    bridge: { call: async () => ({ items: [] }) },
    capabilities: [{ id: 'personal-calendar', enabled: true }],
    workspaces: [],
    onCompose: vi.fn(),
  } as unknown as SurfaceContext;
  const Page = calendarSurface.Component;
  const first = render(<Page active context={context} />);
  fireEvent.click(await screen.findByRole('button', { name: '下一月' }));
  const selected = first.container
    .querySelector('[data-day][aria-pressed="true"]')
    ?.getAttribute('data-day');
  fireEvent.click(screen.getByRole('tab', { name: '事项列表' }));
  first.unmount();
  const second = render(<Page active context={context} />);
  expect(screen.getByRole('tab', { name: '事项列表' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '月历' }));
  expect(
    second.container.querySelector('[data-day][aria-pressed="true"]')?.getAttribute('data-day'),
  ).toBe(selected);
});
