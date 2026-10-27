let notify = vi.fn();
const notifications = {
  deliver: async (payload: unknown) => {
    notify(payload);
    return true;
  },
  requestPermission: async () => true,
};
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarReminders } from '@/surface/ui/CalendarReminders.js';
afterEach(() => {
  cleanup();
});
it('应用挂载即补提醒并写投递回执，不依赖日历页；确认后写已读回执', async () => {
  notify = vi.fn();

  const one = reminder();
  const call = vi.fn(async (method: string) =>
    method === 'calendar.reminders' ? { items: [one] } : {},
  );
  render(<CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />);
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.receipt', {
      id: 'one',
      remindAt: 100,
      kind: 'notified',
      revision: 1,
    }),
  );
  screen.getByRole('button', { name: '标记已读' }).click();
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.receipt', {
      id: 'one',
      remindAt: 100,
      kind: 'acknowledged',
      revision: 1,
    }),
  );
});

it('事项重新打开时即使提醒时间不变，也重新发送系统通知', async () => {
  vi.useFakeTimers();
  try {
    notify = vi.fn();

    let revision = 1;
    const call = vi.fn(async (method: string) =>
      method === 'calendar.reminders' ? { items: [reminder(revision)] } : {},
    );
    const { act } = await import('@testing-library/react');
    await act(async () => {
      render(
        <CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />,
      );
    });
    expect(notify).toHaveBeenCalledTimes(1);
    revision = 3;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(notify).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('接口响应无效时展示同步失败，不使应用崩溃', async () => {
  const call = vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ items: [] });
  render(<CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />);
  await screen.findByRole('alert');
  screen.getByRole('button', { name: /重\s*试/ }).click();
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(call).toHaveBeenCalledTimes(2);
});

it('系统通知成功但回执失败时重试持久化，不重复通知', async () => {
  vi.useFakeTimers();
  try {
    notify = vi.fn();

    let receipts = 0;
    const call = vi.fn(async (method: string) => {
      if (method === 'calendar.reminders') {
        return {
          items: [reminder()],
        };
      }
      receipts += 1;
      if (receipts === 1) {
        throw new Error('磁盘繁忙');
      }
      return {};
    });
    const { act } = await import('@testing-library/react');
    await act(async () => {
      render(
        <CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(receipts).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

function reminder(revision = 1) {
  return {
    id: 'one',
    revision,
    title: '事项',
    date: '2026-09-25',
    priority: 'normal',
    status: 'open',
    notes: '',
    workspaceId: null,
    dueAt: null,
    remindAt: 100,
    notifiedAt: null,
    acknowledgedAt: null,
    completedAt: null,
    createdAt: 0,
    updatedAt: 0,
  };
}
