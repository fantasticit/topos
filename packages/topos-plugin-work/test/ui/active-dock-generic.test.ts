import { expect, it } from 'vitest';
import { activeDockViewOf } from '@/ui/active-dock.js';

it('任意插件通过公开活动元数据参与面板，同一工作项按声明优先级去重', () => {
  const rows = [
    {
      id: 'base',
      activity: { kind: 'task', title: '基础行', label: '工作项' },
      displayIdentity: { namespace: 'work-item', key: 'one', priority: 0 },
    },
    {
      id: 'external',
      activity: {
        kind: 'custom',
        title: '外部执行者',
        label: '自定义能力',
        tone: 'cyan',
        icon: 'telescope',
      },
      displayIdentity: { namespace: 'work-item', key: 'one', priority: 20 },
    },
  ];
  const view = activeDockViewOf(rows, [
    {
      id: 'one',
      title: '工作项',
      scope: 'session',
      status: 'blocked',
      assignee: 'custom.execute',
      dependsOn: ['missing'],
    },
  ]);
  expect(view.items).toHaveLength(1);
  expect(view.items[0]).toMatchObject({
    rowId: 'external',
    title: '外部执行者',
    kind: 'custom',
    status: 'blocked',
    depends: { count: 1, pending: 1 },
  });
});

it('工作项全集决定进度，未出现转录行的工作区项也保留', () => {
  const view = activeDockViewOf(
    [],
    [
      { id: 'done', title: '已完成', scope: 'workspace', status: 'done', assignee: 'self' },
      { id: 'failed', title: '失败', scope: 'workspace', status: 'failed', assignee: 'self' },
      { id: 'pending', title: '待办', scope: 'workspace', status: 'pending', assignee: 'self' },
    ],
  );
  expect(view.progress).toEqual({ done: 1, total: 3 });
  expect(view.items.map((item) => item.workId)).toEqual(['pending']);
});
