import { expect, it } from 'vitest';
import { advanceIsland } from '@/features/conversation/model/task-island-state.js';

const item = (state: string) => ({
  workspaceId: 'one',
  sessionId: 'task',
  state,
  statusRevision: 1,
});
it('初连不展示历史失败，完成和停止五秒后消退，失败保留', () => {
  expect(advanceIsland(undefined, [item('failed')], [], 0)).toEqual([]);
  const running = advanceIsland(undefined, [item('running')], [], 0);
  expect(running).toHaveLength(1);
  for (const state of ['completed', 'stopped']) {
    const end = advanceIsland([item('running')], [item(state)], running, 100);
    expect(advanceIsland([item(state)], [item(state)], end, 5099)).toHaveLength(1);
    expect(advanceIsland([item(state)], [item(state)], end, 5100)).toHaveLength(0);
  }
  const failure = advanceIsland([item('running')], [item('failed')], running, 100);
  expect(advanceIsland([item('failed')], [item('failed')], failure, 999999)).toHaveLength(1);
});
