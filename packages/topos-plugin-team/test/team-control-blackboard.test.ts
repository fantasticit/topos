import { describe, expect, it } from 'vitest';
import { workRootOf } from '@topos/plugin-work';

import { openBlackboard } from '@/blackboard.js';
import { blackboardReaderOf, openBlackboardCursors } from '@/blackboard-cursor.js';
import { handleTeamControl } from '@/node/team-control.js';

import { makeAgentFixture } from './support/agent-fixture.js';

describe('团队插件的黑板控制面', () => {
  it('读取主题、条目与主理人游标，并支持按主题增量过滤', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const host = {
      process: fixture.runtime,
      env: {},
      selectedWorkspaceId: 'w1',
      workspaceOf: async () => fixture.workspace,
    };
    try {
      const workRoot = workRootOf(fixture.workspace.scope.dir);
      const board = openBlackboard({
        team: 'quality-team',
        store: fixture.workspace.process.storage.createEventStore(workRoot),
      });
      await board.write({ by: 'lead', topic: 'scope', content: '先读' });
      await board.write({ by: 'reviewer', topic: 'risk', content: '后写' });
      const cursors = openBlackboardCursors({
        docs: fixture.workspace.process.docs,
        root: workRoot,
        team: 'quality-team',
      });
      await cursors.advance(
        blackboardReaderOf({ team: 'quality-team', role: 'leader' }),
        [{ topic: 'scope', seq: 1 }],
        {},
      );

      await expect(
        handleTeamControl(host, 'team.blackboard.read', {
          team: 'quality-team',
          topic: 'risk',
          sinceSeq: 1,
        }),
      ).resolves.toMatchObject({
        topics: ['scope', 'risk'],
        entries: [{ seq: 2, by: 'reviewer', topic: 'risk', content: '后写' }],
        cursor: { scope: 1 },
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it('非数字游标在插件边界按参数错误拒绝', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const host = {
      process: fixture.runtime,
      env: {},
      selectedWorkspaceId: 'w1',
      workspaceOf: async () => fixture.workspace,
    };
    try {
      await expect(
        handleTeamControl(host, 'team.blackboard.read', {
          team: 'quality-team',
          sinceSeq: '1',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
    } finally {
      await fixture.cleanup();
    }
  });
});
