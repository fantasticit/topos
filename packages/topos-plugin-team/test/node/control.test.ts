import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext, openWorkspaceContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';
import { runTeamControl } from '@/node/control';
import { openBlackboard } from '@/blackboard';

describe('团队控制面归插件持有', () => {
  it('工作区目录读写、团队选择、黑板隔离都走同一来源', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-team-control-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'main',
      createIfMissing: true,
    });
    const notifyConfiguration = vi.fn();
    const context = {
      process,
      adapters: {
        host: {
          selectedWorkspaceId: 'main',
          openWorkspace: async () => workspace,
          assets: async () => ({ packages: [] }),
          environment: { TOPOS_TEAM: 'initial' },
          notifyConfiguration,
        },
      },
    };
    const body =
      '---\nname: review\ndescription: Review\nleader: lead\n---\n## 团章\nReview carefully.\n## 成员\n- member: worker\n';
    try {
      expect(await runTeamControl(context, 'resolve-selection', { raw: null })).toEqual({
        kind: 'team',
        id: 'initial',
      });
      await runTeamControl(context, 'team-write', { name: 'review', body });
      expect(await runTeamControl(context, 'team-list', {})).toMatchObject({ names: ['review'] });
      expect(await runTeamControl(context, 'list', {})).toMatchObject({
        experts: [],
        teams: [expect.objectContaining({ id: 'review', source: 'team-md' })],
      });
      expect(await runTeamControl(context, 'team-read', { name: 'review' })).toMatchObject({
        body,
      });
      await runTeamControl(context, 'select', { sessionId: 'one', kind: 'team', id: 'review' });
      expect(notifyConfiguration).toHaveBeenCalledWith('session.assets');
      const store = process.storage.createEventStore(workspace.scope.paths.work);
      await openBlackboard({ team: 'review', store }).write({
        by: 'member',
        topic: 'result',
        content: 'visible',
      });
      await openBlackboard({ team: 'other', store }).write({
        by: 'member',
        topic: 'result',
        content: 'hidden',
      });
      expect(await runTeamControl(context, 'board-read', { sessionId: 'one' })).toMatchObject({
        entries: [expect.objectContaining({ content: 'visible' })],
      });
      await runTeamControl(context, 'clear', { sessionId: 'one' });
      expect(await runTeamControl(context, 'current', { sessionId: 'one' })).toEqual({
        summoned: null,
      });
      await expect(
        runTeamControl(context, 'team-write', { name: '../escape', body }),
      ).rejects.toThrow();
    } finally {
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
