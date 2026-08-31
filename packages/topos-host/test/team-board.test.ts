import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import { openBlackboard } from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

describe('控制面团队与黑板', () => {
  it('team.list 列出坏模板；blackboard.read 只读且按主题过滤', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeBrokenTeam(workspace);
      await writeBoard(workspace, 'review', [
        { by: 'lead', topic: 'scope', content: '先读' },
        { by: 'lead', topic: 'risk', content: '后写' },
      ]);
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-team.team-list',
        params: { workspaceId: workspace.workspaceId },
      });
      expect(namesOf(listed)).toEqual(expect.arrayContaining(['broken', 'review']));
      // 扫目录，不叠内置团队——`workspace.teams.list()` 会把包自带的也掺进来。
      expect(namesOf(listed)).not.toContain('review-board');
      expect(namesOf(listed)).not.toContain('research-brief');
      const scoped = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-team.board-read',
        params: { workspaceId: workspace.workspaceId, team: 'review', topic: 'scope' },
      });
      expect(entriesOf(scoped).map((item) => item.topic)).toEqual(['scope']);
      expect(topicsOf(scoped)).toEqual(['scope', 'risk']);
      const write = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: '@topos/plugin-team.board-write',
        params: { team: 'review', topic: 'x', content: 'nope' },
      });
      expect('error' in write).toBe(true);
    });
  });
});

/** 一份会让 `parseTeamConfig` 炸掉的 TEAM.md：缺 frontmatter。 */
async function writeBrokenTeam(workspace: WorkspaceContext): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.teams, 'broken', 'TEAM.md'),
    'this is not a team config\n',
  );
}

async function writeBoard(
  workspace: WorkspaceContext,
  team: string,
  posts: readonly { by: string; topic: string; content: string }[],
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.teams, team, 'TEAM.md'),
    `# ${team}\n`,
  );
  const store = workspace.process.storage.createEventStore(workspace.scope.paths.work);
  const board = openBlackboard({ team, store });
  for (const post of posts) {
    await board.write(post);
  }
}

function namesOf(listed: unknown): string[] {
  return (listed as { result?: { names?: string[] } }).result?.names ?? [];
}

function entriesOf(listed: unknown): { topic: string }[] {
  return (listed as { result?: { entries?: { topic: string }[] } }).result?.entries ?? [];
}

function topicsOf(listed: unknown): string[] {
  return (listed as { result?: { topics?: string[] } }).result?.topics ?? [];
}
