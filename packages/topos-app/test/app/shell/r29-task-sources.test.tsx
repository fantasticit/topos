import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import {
  TaskManagementContext,
  type Management,
} from '@/features/conversation/ui/tasks/task-management-context.js';
afterEach(cleanup);
it.each(['attention', 'archived'])(
  '任务快照自身的执行者来源在普通清单之外仍显示：%s',
  async (section) => {
    const icon = 'data:image/png;base64,AA==';
    const item = {
      ref: { workspaceId: 'w1', sessionId: 's1' },
      title: '测试任务',
      section,
      tagIds: [],
      activityRevision: 1,
      running: false,
      error: false,
      needsResponse: false,
      snooze: null,
      sourcePresentation: { executorIcon: icon },
    };
    const bridge = {
      call: vi.fn(async (method: string) =>
        method === 'task.attention.snapshot' ? { items: [item], incompleteWorkspaceIds: [] } : [],
      ),
      subscribe: () => () => {},
    };
    const management = {
      mode: 'inbox',
      setMode: vi.fn(),
      setFacts: vi.fn(),
      view: {},
      facts: [],
    } as unknown as Management;
    const view = render(
      <TaskRuntimeProvider
        bridge={bridge as never}
        workspaceId="w1"
        workspaces={[{ id: 'w1', name: '测试工作区' }]}
        refresh={async () => {}}
        open={() => {}}
        create={async () => {}}
        select={async () => {}}
        prefill={() => {}}
        configureModel={() => {}}
        modelReady
      >
        <TaskManagementContext.Provider value={management}>
          <TaskSidebar />
        </TaskManagementContext.Provider>
      </TaskRuntimeProvider>,
    );
    await waitFor(() =>
      expect(view.container.querySelector('[data-session="s1"] img')?.getAttribute('src')).toBe(
        icon,
      ),
    );
  },
);
