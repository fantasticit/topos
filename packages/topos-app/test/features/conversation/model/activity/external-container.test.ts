import { expect, it } from 'vitest';
import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock.js';
import type { WorkItemView } from '@topos/plugin-work/wire';
it('外部容器不重复计数，实际执行项和普通父任务仍保留', () => {
  const tree = [
    { id: 'external-agents-task', assignee: 'self', status: 'pending', title: 'container' },
    {
      id: 'execution',
      parentId: 'external-agents-task',
      assignee: 'topos.external-agent',
      status: 'in_progress',
      title: 'leaf',
    },
    { id: 'ordinary', assignee: 'self', status: 'done', title: 'ordinary' },
  ] as WorkItemView[];
  const view = activeDockViewOf([], tree);
  expect(view.progress).toEqual({ done: 1, total: 2 });
  expect(view.items.map((item) => item.rowId)).toEqual(['task-execution']);
});
