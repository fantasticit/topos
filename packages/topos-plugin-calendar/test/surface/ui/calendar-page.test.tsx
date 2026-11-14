import { localDay, moveMonth } from '@/surface/model/calendar.js';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarPage } from '@/surface/ui/CalendarPage.js';
afterEach(cleanup);
it('页签由统一页面容器呈现', () => {
  render(
    <CalendarPage
      bridge={{ call: async () => ({ items: [] }) }}
      workspaces={[]}
      onCompose={vi.fn()}
    />,
  );
  expect(screen.getByRole('tablist').closest('[data-pane-tabs]')).not.toBeNull();
  expect(screen.queryByRole('separator')).toBeNull();
});
it('切换月份后可通过独立返回操作重新选中系统当天', async () => {
  const today = localDay(new Date());
  const next = moveMonth(today, 1);
  render(
    <CalendarPage
      bridge={{ call: async () => ({ items: [] }) }}
      workspaces={[]}
      onCompose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '下一月' }));
  expect(
    (await screen.findByRole('button', { name: `${next}，0 项事项` })).getAttribute('aria-pressed'),
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '回到今天' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: `${today}，0 项事项` }).getAttribute('aria-pressed'),
    ).toBe('true'),
  );
});
it('用户填写日期与截止时间后保存，修改失败保留输入供重试', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'calendar.list') {
      return { items: [] };
    }
    throw new Error('写入失败');
  });
  render(<CalendarPage bridge={{ call }} workspaces={[]} onCompose={vi.fn()} />);
  await waitFor(() => expect(call).toHaveBeenCalledWith('calendar.list'));
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  fireEvent.change(screen.getByLabelText('事项名称'), { target: { value: '整理材料' } });
  fireEvent.change(screen.getByLabelText('计划日期'), { target: { value: '2026-10-01' } });
  fireEvent.keyDown(screen.getByLabelText('计划日期'), { key: 'Enter', code: 'Enter' });
  fireEvent.blur(screen.getByLabelText('计划日期'));
  fireEvent.change(screen.getByLabelText('截止时间'), { target: { value: '2026-10-01 17:00' } });
  fireEvent.keyDown(screen.getByLabelText('截止时间'), { key: 'Enter', code: 'Enter' });
  fireEvent.blur(screen.getByLabelText('截止时间'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(
      'calendar.save',
      expect.objectContaining({
        title: '整理材料',
        date: '2026-10-01',
        dueAt: new Date('2026-10-01T17:00').getTime(),
      }),
    ),
  );
  await screen.findByRole('alert');
  expect((screen.getByLabelText('事项名称') as HTMLInputElement).value).toBe('整理材料');
});

it('编辑冲突后主动重新加载，使用最新版本再保存', async () => {
  const item = {
    id: 'one',
    revision: 1,
    title: '评审',
    date: localDay(new Date()),
    priority: 'high',
    status: 'open',
    notes: '',
    dueAt: null,
    remindAt: null,
    workspaceId: null,
    completedAt: null,
    acknowledgedAt: null,
    notifiedAt: null,
    createdAt: 0,
    updatedAt: 0,
  };
  let version = 1;
  const call = vi.fn(async (method: string) => {
    if (method === 'calendar.list') {
      return {
        items: [{ ...item, revision: version, notes: version === 1 ? '' : '新的远端备注' }],
      };
    }
    version = 2;
    throw new Error('冲突');
  });
  render(<CalendarPage bridge={{ call }} workspaces={[]} onCompose={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '事项列表' }));
  fireEvent.click(await screen.findByRole('button', { name: '评审' }));
  const editor = () => within(screen.getByRole('dialog'));
  fireEvent.click(editor().getByRole('button', { name: /保\s*存/ }));
  await editor().findByRole('alert');
  fireEvent.click(editor().getByRole('button', { name: '重新加载' }));
  await waitFor(() =>
    expect(call.mock.calls.filter(([method]) => method === 'calendar.list')).toHaveLength(2),
  );
  // 等到新表单实际呈现远端内容，而不只等到读取请求发出。
  await waitFor(() =>
    expect((editor().getByLabelText('备注') as HTMLTextAreaElement).value).toBe('新的远端备注'),
  );
  fireEvent.click(editor().getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(call).toHaveBeenLastCalledWith(
      'calendar.save',
      expect.objectContaining({ revision: 2, notes: '新的远端备注' }),
    ),
  );
});

it('使用弹窗编辑，取消后保留原视图且不写入事项', async () => {
  const call = vi.fn(async (_method: string) => ({ items: [] }));
  render(<CalendarPage bridge={{ call }} workspaces={[]} onCompose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(screen.getByLabelText('事项名称'), { target: { value: '尚未保存' } });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /取\s*消/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(dialog.isConnected).toBe(false);
  expect(call.mock.calls.every(([method]) => method !== 'calendar.save')).toBe(true);
});

it('日期输入中的 Enter 不触发表单的隐式保存', async () => {
  const call = vi.fn(async (_method: string) => ({ items: [] }));
  render(<CalendarPage bridge={{ call }} workspaces={[]} onCompose={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
  await screen.findByRole('dialog');
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  fireEvent(screen.getByLabelText('计划日期'), enter);
  expect(enter.defaultPrevented).toBe(true);
  expect(call.mock.calls.some(([method]) => method === 'calendar.save')).toBe(false);
});

it('失效工作区关联保留原值，但不作为界面标签展示', async () => {
  const { CalendarEditor } = await import('@/surface/ui/CalendarEditor.js');
  const item = {
    id: 'orphan',
    revision: 1,
    title: '保留关联',
    date: localDay(new Date()),
    priority: 'normal',
    status: 'open',
    notes: '',
    workspaceId: 'removed-workspace',
    dueAt: null,
    remindAt: null,
    completedAt: null,
    notifiedAt: null,
    acknowledgedAt: null,
    createdAt: 0,
    updatedAt: 0,
  } as const;
  const save = vi.fn();
  render(
    <CalendarEditor
      item={item}
      day={item.date}
      workspaces={[]}
      busy={false}
      error=""
      onSave={save}
      onCancel={vi.fn()}
      onReload={vi.fn()}
    />,
  );
  expect(document.querySelector(`[title="${item.workspaceId}"]`)).toBeNull();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: item.workspaceId })),
  );
});
