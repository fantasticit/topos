import { describe, expect, it } from 'vitest';
import type { UiOwnedRow } from '@topos/ui-extension';
import { projectSubagent, owner } from '@/ui/projection.js';

function next(event: Record<string, unknown>, ownedRows: readonly UiOwnedRow[] = []): UiOwnedRow {
  const change = projectSubagent(event, { seq: 2, ownedRows })[0]!;
  if (change.op === 'remove') {
    throw new Error('不是更新');
  }
  return { ...change.row, seq: 2 };
}

describe('专家执行插件投影', () => {
  it('开始、失败原因、空报告保留任务与稳定身份', () => {
    const started = next({ type: 'subagent.started', id: 'a', expert: 'researcher', task: 'task' });
    const failed = next({ type: 'subagent.status', id: 'a', status: 'failed', reason: 'failure' }, [
      started,
    ]);
    const report = next(
      { type: 'subagent.report', id: 'a', status: 'failed', summary: '', locator: 'artifact:a' },
      [failed],
    );
    expect(report).toMatchObject({
      id: `${owner}:execution:a`,
      frozen: true,
      displayIdentity: { namespace: 'work-item', key: 'a', priority: 10 },
      payload: {
        preview: 'task',
        workTitle: 'task',
        name: 'researcher',
        reason: 'failure',
        locator: 'artifact:a',
      },
    });
  });
  it('续传先报告后开始不抹掉结论或把已完成执行重置为运行', () => {
    const report = next({
      type: 'subagent.report',
      id: 'a',
      status: 'completed',
      summary: 'result',
    });
    const started = next(
      { type: 'subagent.started', id: 'a', expert: 'researcher', task: 'task' },
      [report],
    );
    expect(started).toMatchObject({
      frozen: true,
      payload: { status: 'completed', preview: 'result', workTitle: 'task' },
    });
  });
  it('同名专家不同执行不合并，显式空原因与缺席可区分', () => {
    const started = next({ type: 'subagent.status', id: 'a', status: 'failed', reason: 'failure' });
    const cleared = next({ type: 'subagent.status', id: 'a', status: 'failed', reason: '' }, [
      started,
    ]);
    const other = next({ type: 'subagent.started', id: 'b', expert: 'researcher' }, [cleared]);
    expect(cleared.payload).toMatchObject({ reason: '' });
    expect(other.id).not.toBe(cleared.id);
    expect(projectSubagent({ type: 'subagent.started' }, { seq: 1, ownedRows: [] })).toEqual([]);
  });
});
