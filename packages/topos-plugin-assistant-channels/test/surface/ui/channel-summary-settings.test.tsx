import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChannelSummarySettings } from '@/surface/ui/ChannelSummarySettings.js';
import type { SummaryPort } from '@/surface/model/summary-port.js';

afterEach(cleanup);
const data = {
  catalog: [],
  connections: [{ id: 'c', name: '通知', workspaceId: 'w', health: 'ready', send: true }],
  bindings: [{ id: 'b', connectionId: 'c', workspaceId: 'w', conversation: '接收会话' }],
  deliveries: [],
  workspaces: [{ id: 'w', name: '资料' }],
};
it('提交精确的工作区与目标，失败保留输入且可重试', async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValue({});
  const port = {
    load: vi.fn().mockResolvedValue({ available: true, policies: [] }),
    save,
    remove: vi.fn(),
  } as SummaryPort;
  render(<ChannelSummarySettings port={port} data={data as never} />);
  fireEvent.click(await screen.findByTestId('summary-create'));
  fireEvent.change(screen.getByTestId('summary-workspace'), { target: { value: 'w' } });
  fireEvent.change(screen.getByTestId('summary-target'), { target: { value: 'b' } });
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  await screen.findByRole('alert');
  expect(screen.getByTestId('summary-target')).toHaveProperty('value', 'b');
  await waitFor(() => {
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    expect(save).toHaveBeenCalledTimes(2);
  });
  expect(save.mock.calls[1]?.[0]).toMatchObject({
    workspaceId: 'w',
    bindingId: 'b',
    expectedRevision: 0,
    events: ['completed', 'failed'],
    enabled: true,
  });
});
it('终态能力缺席时不能创建通知策略', async () => {
  const port = {
    load: vi.fn().mockResolvedValue({ available: false, policies: [] }),
    save: vi.fn(),
    remove: vi.fn(),
  } as SummaryPort;
  render(<ChannelSummarySettings port={port} data={data as never} />);
  await waitFor(() =>
    expect(screen.getByTestId('summary-create')).toHaveProperty('disabled', true),
  );
});
