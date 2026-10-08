import { describe, expect, it } from 'vitest';
import type { WorkItemView } from '@topos/plugin-work/wire';
import { conversationWorkTreeOf } from '@/features/conversation/model/activity/conversation-work-tree';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types';

function item(id: string, rest: Partial<WorkItemView> = {}): WorkItemView {
  return { id, title: id, status: 'pending', scope: 'workspace', assignee: 'self', ...rest };
}
// 过渡期只有成员 / 子代理行的标识里嵌着工作项标识（`workIdOfRow`）。
const rows: GuiRow[] = [{ id: 'member::侦查手::child', kind: 'member', seq: 1, frozen: false }];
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
