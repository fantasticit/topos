import { describe, expect, it } from 'vitest';

import { activateUi, owner, projectPressure } from '@/ui/index.js';

describe('上下文插件 UI 投影', () => {
  it('声明自己的事件座位，压力用量来自事件', () => {
    const contributions: unknown[] = [];
    activateUi({ register: (slot, row) => contributions.push({ slot, row }) });
    expect(contributions).toHaveLength(2);
    const result = projectPressure(
      { estimatedTokens: 84_000, limitTokens: 100_000 },
      { seq: 4, runId: 'r1', ownedRows: [] },
    );
    expect(result[0]).toMatchObject({
      op: 'insert',
      row: { id: `${owner}:pressure:r1:4`, kind: 'notice', status: 'warn' },
    });
    expect(projectPressure({}, { seq: 1, ownedRows: [] })).toEqual([]);
  });
});
