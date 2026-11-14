import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CalendarSync } from '@/surface/ui/CalendarSync.js';
afterEach(cleanup);
it('本地连接无需凭据，通过连接操作切换为可手动同步的状态', async () => {
  let connected = false;
  const call = vi.fn(async (method: string) => {
    if (method === 'calendar.sync.connect') {
      connected = true;
    }
    return {
      provider: 'outlook',
      connected,
      busy: false,
      lastSync: connected ? Date.now() : null,
      error: '',
    };
  });
  render(<CalendarSync bridge={{ call }} onClose={vi.fn()} />);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '连接并同步' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: '连接并同步' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.sync.connect', { provider: 'outlook' }),
  );
  fireEvent.click(await screen.findByRole('button', { name: '立即同步' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.sync.now', { provider: 'outlook' }),
  );
});

it('读取失败后仍可重试连接，并保持未连接状态', async () => {
  let attempts = 0;
  const call = vi.fn(async (method: string) => {
    if (method === 'calendar.sync.connect') {
      attempts++;
      throw new Error('unavailable');
    }
    return {
      provider: 'outlook',
      connected: false,
      busy: false,
      lastSync: null,
      error: attempts ? 'unavailable' : '',
    };
  });
  render(<CalendarSync bridge={{ call }} onClose={vi.fn()} />);
  const connect = screen.getByRole('button', { name: '连接并同步' });
  await waitFor(() => expect((connect as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(connect);
  await screen.findByRole('alert');
  await waitFor(() => expect((connect as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(connect);
  await waitFor(() => expect(attempts).toBe(2));
});

it('手动同步在途时不再发状态轮询，也允许关闭弹窗', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const status = { provider: 'outlook', connected: true, busy: false, lastSync: null, error: '' };
    let finish!: (value: typeof status) => void;
    const task = new Promise<typeof status>((resolve) => {
      finish = resolve;
    });
    const call = vi.fn(async (method: string) => (method === 'calendar.sync.now' ? task : status));
    const onClose = vi.fn();
    await act(async () => {
      render(<CalendarSync bridge={{ call }} onClose={onClose} />);
    });
    const sync = screen.getByRole('button', { name: '立即同步' });
    fireEvent.click(sync);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(call.mock.calls.filter(([method]) => method === 'calendar.sync.status')).toHaveLength(1);
    expect((sync as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => finish(status));
  } finally {
    vi.useRealTimers();
  }
});
