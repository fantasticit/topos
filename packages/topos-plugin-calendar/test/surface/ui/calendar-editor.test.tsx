import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarEditor } from '@/surface/ui/CalendarEditor.js';
afterEach(cleanup);
it('事项保存失败保留输入和日期，成功才关闭', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const close = vi.fn();
  render(
    <CalendarEditor
      item={null}
      day="2026-11-26"
      workspaces={[]}
      busy={false}
      error=""
      onSave={save}
      onCancel={close}
      onReload={vi.fn()}
    />,
  );
  const title = screen.getByRole('textbox', { name: '事项名称' });
  fireEvent.change(title, { target: { value: '资料核对' } });
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await screen.findByRole('alert');
  expect(title).toHaveProperty('value', '资料核对');
  expect(close).not.toHaveBeenCalled();
  await waitFor(() => {
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    expect(save).toHaveBeenCalledTimes(2);
  });
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: '资料核对',
      date: '2026-11-26',
      priority: 'normal',
      workspaceId: null,
    }),
  );
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});
