import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HistoryMaintenanceSection } from '@/features/storage/ui/HistoryMaintenanceSection';
import type { StoragePort } from '@/features/storage/model/types';
afterEach(cleanup);
it('关闭备份后必须确认风险，成功安排只发送所选快照身份', async () => {
  const schedule = vi.fn<StoragePort['schedule']>(async () => ({
    id: 'plan',
    phase: 'queued' as const,
    count: 1,
    createdAt: 1,
  }));
  const port = {
    restartReadiness: async () => ({ ready: false, blockers: ['client-state-unknown'] }),
    plan: async () => null,
    receipts: async () => [],
    scan: async () => ({ id: 'scan' }),
    scanStatus: async () => ({
      id: 'scan',
      phase: 'ready',
      examined: 1,
      issues: [],
      candidates: [
        {
          id: 'candidate',
          workspaceId: 'w',
          sessionId: 's',
          title: '历史任务',
          lastActivity: 1,
          bytes: 123,
          archived: true,
        },
      ],
    }),
    schedule,
  } as unknown as StoragePort;
  const view = render(<HistoryMaintenanceSection port={port} visible />);
  fireEvent.click(view.getByRole('button', { name: '扫描任务历史' }));
  const candidate = await view.findByRole('checkbox', { name: '选择历史任务' });
  fireEvent.click(candidate);
  fireEvent.click(view.getByRole('switch', { name: '清理前备份' }));
  fireEvent.click(view.getByRole('button', { name: '清理所选历史' }));
  const confirm = await view.findByRole('button', { name: '安排清理' });
  fireEvent.click(confirm);
  expect(schedule).not.toHaveBeenCalled();
  const checkboxes = view.getAllByRole('checkbox');
  fireEvent.click(checkboxes[checkboxes.length - 1]!);
  fireEvent.click(confirm);
  await waitFor(() => expect(schedule).toHaveBeenCalledTimes(1));
  expect(schedule.mock.calls[0]?.[0]).toMatchObject({
    scanId: 'scan',
    ids: ['candidate'],
    backup: false,
    acknowledgeNoBackup: true,
  });
});
