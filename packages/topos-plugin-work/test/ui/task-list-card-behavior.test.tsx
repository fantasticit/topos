import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TaskListCard } from '@/ui/TaskListCard';
import type { TaskView } from '@/ui/projection';
afterEach(cleanup);
const taskRows: readonly TaskView[] = [
  {
    id: 'task-t1',
    workId: 't1',

    frozen: false,
    preview: '注册插件',
    status: 'in_progress',
  },
  { id: 'task-t2', workId: 't2', frozen: true, preview: '写测试', status: 'done' },
];

describe('任务列表卡片', () => {
  it('多条任务归到同一张卡，每项一行', () => {
    render(<TaskListCard rows={taskRows} />);
    expect(document.querySelectorAll('[data-task-list]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-task-list] [data-row="task"]')).toHaveLength(2);
  });
  it('还有在跑的就展开，全干完了默认收起', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { unmount } = render(<TaskListCard rows={taskRows} />);
    expect(document.querySelector('[data-process-content]')).not.toBeNull();
    unmount();
    render(<TaskListCard rows={[taskRows[1] as TaskView]} />);
    expect(document.querySelector('[data-process-content]')).toBeNull();
    await user.click(document.querySelector('[data-process-toggle]') as HTMLElement);
    expect(document.querySelectorAll('[data-task-list] [data-row="task"]')).toHaveLength(1);
  });
  it('每一项保留焦点标记与状态', () => {
    render(<TaskListCard rows={[{ ...(taskRows[0] as TaskView), focused: true }]} />);
    const item = document.querySelector('[data-row="task"]');
    expect(item?.getAttribute('data-work-focus')).toBe('true');
    expect(item?.getAttribute('data-status')).toBe('in_progress');
  });
});
