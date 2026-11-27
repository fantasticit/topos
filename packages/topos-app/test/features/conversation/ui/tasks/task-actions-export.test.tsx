import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskActions } from '@/features/conversation/ui/tasks/TaskActions.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import { saveTextFile } from '@/platform/desktop/desktop-system.js';
vi.mock('@/platform/desktop/desktop-system.js', () => ({ saveTextFile: vi.fn(async () => true) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
async function exportTask(call: ReturnType<typeof vi.fn>) {
  render(
    <TaskRuntimeProvider
      bridge={{ call } as unknown as HostBridge}
      workspaceId="workspace"
      workspaces={[]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      <TaskActions sessionId="session" title="季度计划" />
    </TaskRuntimeProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '任务操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '导出任务文件' }));
  fireEvent.click(screen.getByRole('button', { name: '导出文件' }));
}
it('默认导出成功后不再下载第二份文件', async () => {
  const call = vi.fn(async () => ({ state: 'exported', path: '/tmp/task.json' }));
  await exportTask(call);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('task.export.save-default', {
      workspaceId: 'workspace',
      sessionId: 'session',
      includeAttachments: true,
    }),
  );
  expect(saveTextFile).not.toHaveBeenCalled();
  expect(call).toHaveBeenCalledTimes(1);
});
it('没有默认目录时交还保存窗口，导出失败则不降级重复发布', async () => {
  const call = vi.fn(async (method: string) =>
    method === 'task.export.save-default' ? { state: 'destination-required' } : '{"version":1}',
  );
  await exportTask(call);
  await waitFor(() =>
    expect(saveTextFile).toHaveBeenCalledWith(window, 'topos-task.json', '{"version":1}'),
  );
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'task.export.save-default',
    'task.export',
  ]);
});
it('默认目录发布失败时保留错误，不另行下载或重复导出', async () => {
  const call = vi.fn(async () => {
    throw new Error('EXPORT_UNAVAILABLE');
  });
  await exportTask(call);
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  expect(saveTextFile).not.toHaveBeenCalled();
  expect(call).toHaveBeenCalledWith('task.export.save-default', expect.any(Object));
});
