import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CalendarSync } from '@/surface/ui/CalendarSync.js';
afterEach(cleanup);
it('连接 Outlook 显示设备授权，取消调用断开且不传递私有设备码', async () => {
  const call = vi.fn(async (method: string) => ({
    provider: 'outlook',
    connected: false,
    busy: false,
    lastSync: null,
    error: '',
    ...(method === 'calendar.sync.connect'
      ? { userCode: 'ABCD', expiresAt: Date.now() + 900000 }
      : {}),
  }));
  render(<CalendarSync bridge={{ call }} onClose={vi.fn()} />);
  await waitFor(() =>
    expect((screen.getByLabelText('应用客户端 ID') as HTMLInputElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('应用客户端 ID'), {
    target: { value: '11111111-1111-1111-1111-111111111111' },
  });
  fireEvent.click(screen.getByRole('button', { name: '连接并同步' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.sync.connect', {
      provider: 'outlook',
      clientId: '11111111-1111-1111-1111-111111111111',
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: '取消授权' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.sync.disconnect', { provider: 'outlook' }),
  );
});
it('QQ 凭据只通过连接动作提交，切换页签独立读取状态', async () => {
  const call = vi.fn(async (_method: string, params: Record<string, unknown> | undefined) => ({
    provider: params?.provider,
    connected: false,
    busy: false,
    lastSync: null,
    error: '',
  }));
  render(<CalendarSync bridge={{ call }} onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'QQ 邮箱' }));
  await waitFor(() =>
    expect((screen.getByLabelText('QQ 邮箱地址') as HTMLInputElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('QQ 邮箱地址'), {
    target: { value: 'calendar@mail.test' },
  });
  fireEvent.change(screen.getByLabelText('客户端授权码'), {
    target: { value: 'abcdefghijklmnop' },
  });
  fireEvent.click(screen.getByRole('button', { name: '连接并同步' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('calendar.sync.connect', {
      provider: 'qq',
      email: 'calendar@mail.test',
      authorizationCode: 'abcdefghijklmnop',
    }),
  );
  await waitFor(() =>
    expect((screen.getByLabelText('客户端授权码') as HTMLInputElement).value).toBe(''),
  );
});
