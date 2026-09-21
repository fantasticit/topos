import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceMonitor } from '@/features/external-agent/ui/WorkspaceMonitor.js';
import type { ExternalAgentPort } from '@/features/external-agent/model/types.js';

afterEach(cleanup);
const row = {
  id: 'one',
  workspaceId: 'w',
  ownerSessionId: 's',
  title: 'TASK',
  profile: { id: 'codex', name: 'Codex', provider: 'codex' },
  status: 'completed',
  revision: 1,
  updatedAt: 1,
  queued: 0,
  needsAttention: false,
};
const snapshot = { epoch: 'e', version: 1, reset: true, items: [row], total: 1 };
function view(monitor: ReturnType<typeof vi.fn>) {
  const port = {
    monitor,
    list: async () => ({ profiles: [], checks: [] }),
  } as unknown as ExternalAgentPort;
  return render(<WorkspaceMonitor port={port} onClose={vi.fn()} onOpen={vi.fn()} />);
}
it('筛选无结果可恢复全部状态，不引导创建重复任务', async () => {
  view(vi.fn().mockResolvedValue(snapshot));
  await waitFor(() => expect(document.querySelector('[data-external-task]')).not.toBeNull());
  await userEvent.click(screen.getByRole('combobox'));
  await userEvent.click(screen.getByText('运行中'));
  await userEvent.click(await screen.findByRole('button', { name: '查看全部状态' }));
  await waitFor(() => expect(document.querySelector('[data-external-task="one"]')).not.toBeNull());
});
it('失败显示重试入口，重试成功后恢复实际列表', async () => {
  const monitor = vi
    .fn()
    .mockRejectedValueOnce(new Error('RPC_FAILED'))
    .mockResolvedValue(snapshot);
  view(monitor);
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  await waitFor(() => expect(document.querySelector('[data-external-task="one"]')).not.toBeNull());
  expect(monitor).toHaveBeenCalledTimes(2);
});
it('未读完分页时先提供继续加载，后续页结果能进入列表', async () => {
  const monitor = vi
    .fn()
    .mockResolvedValueOnce({ ...snapshot, items: [], total: 2, nextCursor: 'next' })
    .mockResolvedValue({ ...snapshot, reset: false });
  view(monitor);
  await userEvent.click(await screen.findByRole('button', { name: '继续加载' }));
  await waitFor(() => expect(document.querySelector('[data-external-task="one"]')).not.toBeNull());
  expect(monitor.mock.calls[1]?.[0]).toEqual({ epoch: 'e', cursor: 'next' });
});

it('重试读取期间禁止重复请求，完成后恢复列表', async () => {
  let resolve!: (value: typeof snapshot) => void;
  const pending = new Promise<typeof snapshot>((done) => {
    resolve = done;
  });
  const monitor = vi.fn().mockRejectedValueOnce(new Error('RPC_FAILED')).mockReturnValue(pending);
  view(monitor);
  await userEvent.click(await screen.findByRole('button', { name: '重新加载' }));
  const button = screen.getByRole('button', { name: /重新加载/u });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(button);
  expect(monitor).toHaveBeenCalledTimes(2);
  resolve(snapshot);
  await waitFor(() => expect(document.querySelector('[data-external-task="one"]')).not.toBeNull());
});
