import { describe, expect, it } from 'vitest';
import type { WorkItemView } from '@topos/plugin-work/wire';
import { conversationWorkTreeOf } from '@/features/conversation/model/activity/conversation-work-tree';
import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types';

function item(id: string, rest: Partial<WorkItemView> = {}): WorkItemView {
  return { id, title: id, status: 'pending', scope: 'workspace', assignee: 'self', ...rest };
}
const rows: GuiRow[] = [{ id: 'task-child', kind: 'task', seq: 1, frozen: false }];
describe('对话活动范围', () => {
  it('保留完整父子树及前置依赖，排除其他任务与反向依赖者', () => {
    const tree = [
      item('other'),
      item('parent'),
      item('child', { parentId: 'parent', dependsOn: ['dependency'] }),
      item('sibling', { parentId: 'parent', status: 'done' }),
      item('dependency'),
      item('dependent', { dependsOn: ['child'] }),
    ];
    const scoped = conversationWorkTreeOf(rows, tree);
    expect(scoped.map(({ id }) => id)).toEqual(['parent', 'child', 'sibling', 'dependency']);
    expect(activeDockViewOf(rows, scoped).progress).toEqual({ done: 1, total: 4 });
    expect(tree).toHaveLength(6);
  });
  it('仅工作区基线不代表当前会话参与；审批引用不作为任务依赖', () => {
    const tree = [
      item('child', { blocked: { kind: 'awaiting-approval', ref: 'other' } }),
      item('other'),
    ];
    expect(conversationWorkTreeOf([], tree)).toEqual([]);
    expect(conversationWorkTreeOf(rows, tree).map(({ id }) => id)).toEqual(['child']);
  });
});

it('宿主隔离后的会话级基线保留，只有无关联的工作区级基线被排除', () => {
  const tree = [item('session-task', { scope: 'session' }), item('workspace-task')];
  expect(conversationWorkTreeOf([], tree).map(({ id }) => id)).toEqual(['session-task']);
});
