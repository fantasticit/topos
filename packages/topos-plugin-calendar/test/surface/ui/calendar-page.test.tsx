import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { HostBridge } from '@topos/ui/rpc.js';
import { CalendarPage } from '@/surface/ui/CalendarPage.js';
// 本组验证页面控制面与提交恢复，日期网格的渲染不属于这些用例的判据。
vi.mock('@/surface/ui/CalendarMonth.js', () => ({ CalendarMonth: () => null }));
afterEach(cleanup);
it('从真实页面入口切换事项列表并通过控制面保存', async () => {
  const call = vi.fn().mockResolvedValue({ items: [] });
  render(
    <CalendarPage bridge={{ call } as unknown as HostBridge} workspaces={[]} onCompose={vi.fn()} />,
  );
  await waitFor(() => expect(call).toHaveBeenCalledWith('calendar.list'));
  fireEvent.click(screen.getByRole('button', { name: '事项列表' }));
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  fireEvent.change(screen.getByRole('textbox', { name: '事项名称' }), {
    target: { value: '核对资料' },
  });
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'calendar.save',
      expect.objectContaining({ title: '核对资料', priority: 'normal' }),
    ),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('编辑期间连接缺席，提交必须失败并保留表单', async () => {
  const call = vi.fn().mockResolvedValue({ items: [] });
  const bridge = { call } as unknown as HostBridge;
  const compose = vi.fn();
  const { rerender } = render(<CalendarPage bridge={bridge} workspaces={[]} onCompose={compose} />);
  await waitFor(() => expect(call).toHaveBeenCalledWith('calendar.list'));
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  fireEvent.change(screen.getByRole('textbox', { name: '事项名称' }), {
    target: { value: '保留输入' },
  });
  rerender(<CalendarPage bridge={undefined} workspaces={[]} onCompose={compose} />);
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
  expect(screen.getByRole('dialog')).not.toBeNull();
  expect(screen.getByRole('textbox', { name: '事项名称' })).toHaveProperty('value', '保留输入');
  expect(call).not.toHaveBeenCalledWith('calendar.save', expect.anything());
});
