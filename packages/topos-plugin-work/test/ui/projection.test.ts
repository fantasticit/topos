import { describe, expect, it } from 'vitest';
import type { UiOwnedRow, UiRowMutation } from '@topos/ui-extension';

import { owner, projectWork } from '@/ui/projection.js';

function rowsOf(changes: readonly UiRowMutation[]): UiOwnedRow[] {
  return changes.flatMap((change) => (change.op === 'remove' ? [] : [{ ...change.row, seq: 1 }]));
}

describe('工作项插件的自有转录投影', () => {
  it('增量保留受阻、指派与归属数据，外部执行者只通过通用身份让位', () => {
    const rows = rowsOf(
      projectWork(
        {
          type: 'work.delta',
          added: [
            {
              id: 'a',
              title: 'A',
              status: 'blocked',
              assignee: 'topos.team.member',
              blocked: { kind: 'awaiting-dependency', ref: 'b' },
            },
          ],
        },
        { seq: 1, ownedRows: [] },
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: `${owner}:task:a`,
      kind: 'extension',
      group: 'tasks',
      frozen: false,
      displayIdentity: { namespace: 'work-item', key: 'a', priority: 0 },
      payload: {
        workId: 'a',
        preview: 'A',
        status: 'blocked',
        assignee: 'topos.team.member',
        blockedRef: 'b',
      },
    });
  });

  it('基线只对齐已经出现的工作项，移除消失项但不引入其他会话任务', () => {
    const ownedRows = rowsOf(
      projectWork(
        {
          type: 'work.delta',
          added: [
            { id: 'a', title: 'A' },
            { id: 'b', title: 'B' },
          ],
        },
        { seq: 1, ownedRows: [] },
      ),
    );
    const changes = projectWork(
      {
        type: 'work.delta',
        reset: true,
        added: [
          { id: 'a', title: 'updated', status: 'done' },
          { id: 'foreign', title: 'outside' },
        ],
      },
      { seq: 2, ownedRows },
    );
    expect(changes).toHaveLength(2);
    expect(changes).toContainEqual({ op: 'remove', id: `${owner}:task:b` });
    expect(rowsOf(changes)[0]).toMatchObject({ frozen: true, payload: { preview: 'updated' } });
    expect(rowsOf(changes).some((row) => row.id.endsWith(':foreign'))).toBe(false);
  });

  it('焦点从自己的快照更新，删除和无效帧不越过所有权边界', () => {
    const ownedRows = rowsOf(
      projectWork(
        {
          type: 'work.delta',
          added: [
            { id: 'a', title: 'A' },
            { id: 'b', title: 'B' },
          ],
        },
        { seq: 1, ownedRows: [] },
      ),
    );
    const focus = rowsOf(projectWork({ type: 'work.focus', id: 'b' }, { seq: 2, ownedRows }));
    expect(focus.map((row) => (row.payload as { focused: boolean }).focused)).toEqual([
      false,
      true,
    ]);
    expect(
      projectWork(
        { type: 'work.delta', removed: ['a'], changed: [{ id: false }] },
        { seq: 3, ownedRows },
      ),
    ).toEqual([{ op: 'remove', id: `${owner}:task:a` }]);
    expect(projectWork({ type: 'unrecognized' }, { seq: 4, ownedRows })).toEqual([]);
  });
});
