import { describe, expect, it } from 'vitest';
import type { UiOwnedRow } from '@topos/ui-extension';
import { projectMember, owner } from '@/ui/projection.js';

function next(event: Record<string, unknown>, ownedRows: readonly UiOwnedRow[] = []): UiOwnedRow {
  const change = projectMember(event, { seq: 1, ownedRows })[0]!;
  if (change.op === 'remove') {
    throw new Error('不是更新');
  }
  return { ...change.row, seq: 1 };
}

describe('团队成员插件投影', () => {
  it('成员与工作项复合键不互相覆盖，同身份优先于任务占位', () => {
    const a = next({
      type: 'member.started',
      member: 'review',
      workItemId: 'a',
      expert: 'reviewer',
      task: 'task',
    });
    const b = next(
      {
        type: 'member.started',
        member: 'review',
        workItemId: 'b',
        expert: 'reviewer',
        task: 'next',
      },
      [a],
    );
    expect(a.id.startsWith(`${owner}:`)).toBe(true);
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({
      group: 'members',
      displayIdentity: { namespace: 'work-item', key: 'a', priority: 10 },
      payload: { name: 'review', expert: 'reviewer', workId: 'a', preview: 'task' },
    });
  });
  it('乱序开始帧补齐专家和任务标题但不抹掉既有结论与终态', () => {
    const report = next({
      type: 'member.report',
      member: 'review',
      workItemId: 'a',
      status: 'completed',
      summary: 'result',
    });
    const started = next(
      {
        type: 'member.started',
        member: 'review',
        workItemId: 'a',
        expert: 'reviewer',
        task: 'task',
      },
      [report],
    );
    expect(started).toMatchObject({
      frozen: true,
      payload: { preview: 'result', workTitle: 'task', status: 'completed', expert: 'reviewer' },
    });
  });
  it('空报告不抹去任务，显式空原因更新，缺标识不造共享行', () => {
    const started = next({
      type: 'member.started',
      member: 'review',
      workItemId: 'a',
      task: 'task',
    });
    const failed = next(
      { type: 'member.status', member: 'review', workItemId: 'a', status: 'failed', reason: '' },
      [started],
    );
    const report = next(
      { type: 'member.report', member: 'review', workItemId: 'a', status: 'failed', summary: '' },
      [failed],
    );
    expect(report.payload).toMatchObject({ preview: 'task', reason: '' });
    expect(projectMember({ type: 'member.started' }, { seq: 1, ownedRows: [] })).toEqual([]);
  });
});
