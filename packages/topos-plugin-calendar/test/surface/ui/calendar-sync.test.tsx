import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
