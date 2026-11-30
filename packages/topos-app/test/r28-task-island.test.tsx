import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  TaskIslandProvider,
  TaskIslandWindowContents,
} from '@/features/conversation/ui/tasks/TaskIsland.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
afterEach(cleanup);
const runtime = {
  workspaceId: 'w',
  workspaces: [],
  refresh: async () => {},
  open: vi.fn(),
  create: async () => {},
  select: async () => {},
  prefill: () => {},
  configureModel: () => {},
  modelReady: true,
};
it('健康空快照没有无效重试，读取失败才提供重新读取', async () => {
  let unavailable = true;
  const call = vi.fn(async (method: string) => {
    if (method === 'task-status.snapshot') {
      if (unavailable) {
        throw new Error('unavailable');
      }
      return { epoch: 'a', revision: 1, connected: true, incompleteWorkspaceIds: [], items: [] };
    }
    return { enabled: false, position: 'top', display: 'main' };
  });
  const view = render(
    <TaskRuntimeProvider {...runtime} bridge={{ call } as never}>
      <TaskIslandProvider>
        <TaskIslandWindowContents />
      </TaskIslandProvider>
    </TaskRuntimeProvider>,
  );
  await view.findByRole('alert');
  unavailable = false;
  fireEvent.click(view.getByRole('button'));
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  expect(view.queryByRole('button')).toBeNull();
});
it('未连接时点击恢复入口调用组合根的真实重连动作', async () => {
  const reconnect = vi.fn();
  const view = render(
    <TaskRuntimeProvider {...runtime} bridge={undefined}>
      <TaskIslandProvider onReconnect={reconnect}>
        <TaskIslandWindowContents />
      </TaskIslandProvider>
    </TaskRuntimeProvider>,
  );
  fireEvent.click(await view.findByRole('button'));
  expect(reconnect).toHaveBeenCalledTimes(1);
});
