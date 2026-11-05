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

it('关闭错误后持续轮询不反复弹出，新的事项到达后重新显示', async () => {
  vi.useFakeTimers();
  try {
    const { act, fireEvent } = await import('@testing-library/react');
    let recovered = false;
    let revision = 1;
    const call = vi.fn(async (method: string, _params?: Record<string, unknown>) => {
      if (method !== 'calendar.reminders') {
        return {};
      }
      if (!recovered) {
        throw new Error('offline');
      }
      return { items: [reminder(revision)] };
    });
    await act(async () => {
      render(
        <CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭提醒' }));
    expect(screen.queryByRole('region')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.queryByRole('region')).toBeNull();
    recovered = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.getByRole('region')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭提醒' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.queryByRole('region')).toBeNull();
    revision = 2;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.getByRole('region')).toBeTruthy();
    expect(
      call.mock.calls.some(
        ([method, ...rest]) =>
          method === 'calendar.receipt' &&
          (rest[0] as { kind?: string } | undefined)?.kind === 'acknowledged',
      ),
    ).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('已读确认失败后保留事项，再次确认成功立即清除错误与事项', async () => {
  const { fireEvent } = await import('@testing-library/react');
  let attempts = 0;
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'calendar.reminders') {
      return { items: [{ ...reminder(), notifiedAt: 100 }] };
    }
    if (params?.kind === 'acknowledged' && ++attempts === 1) {
      throw new Error('offline');
    }
    return {};
  });
  render(<CalendarReminders notifications={notifications} bridge={{ call }} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '标记已读' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: '标记已读' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(attempts).toBe(2);
});

it('通知关闭时保留事项且不记投递回执，恢复后清除旧失败提示并仅发送一次', async () => {
  vi.useFakeTimers();
  try {
    const { act } = await import('@testing-library/react');
    let result: boolean | 'disabled' = false;
    const deliver = vi.fn(async () => result);
    const call = vi.fn(async (method: string) =>
      method === 'calendar.reminders' ? { items: [reminder()] } : {},
    );
    await act(async () => {
      render(
        <CalendarReminders
          notifications={{ deliver, requestPermission: async () => true }}
          bridge={{ call }}
          onOpen={vi.fn()}
        />,
      );
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    result = 'disabled';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('region')).toBeTruthy();
    expect(call.mock.calls.filter(([method]) => method === 'calendar.receipt')).toHaveLength(0);
    result = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(call.mock.calls.filter(([method]) => method === 'calendar.receipt')).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(deliver).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
