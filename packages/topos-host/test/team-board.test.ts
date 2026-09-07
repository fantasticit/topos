import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';

import type { WorkspaceContext } from '@topos/core';
import {
  blackboardReaderOf,
  openBlackboard,
  openBlackboardCursors,
  unreadCountOf,
} from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

describe('控制面团队与黑板', () => {
  it('控制面自动恢复旧版共享日志重号并保留所有结论', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeBoard(workspace, 'review', [
        { by: 'lead', topic: 'first', content: 'alpha' },
        { by: 'lead', topic: 'second', content: 'beta' },
        { by: 'lead', topic: 'third', content: 'gamma' },
      ]);
      const cursors = openBlackboardCursors({
        docs: workspace.process.docs,
        root: workspace.scope.paths.work,
        team: 'review',
      });
      await cursors.advance(
        blackboardReaderOf({ team: 'review', role: 'leader' }),
        [
          { topic: 'first', seq: 1 },
          { topic: 'second', seq: 2 },
        ],
        {},
      );
      const file = path.join(workspace.scope.paths.work, 'blackboard', 'events-00000.jsonl');
      await writeFile(file, (await readFile(file, 'utf8')).replace('"seq":3', '"seq":2'));
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.blackboard.read',
        params: { workspaceId: workspace.workspaceId, team: 'review' },
      });
      expect(entriesOf(response).map(({ topic, seq }) => ({ topic, seq }))).toEqual([
        { topic: 'first', seq: 1 },
        { topic: 'second', seq: 2 },
        { topic: 'third', seq: 3 },
      ]);
      expect(unreadOf(response)).toBe(1);
    });
  });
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
        method: 'team.list',
        params: { workspaceId: workspace.workspaceId },
      });
      expect(namesOf(listed)).toEqual(expect.arrayContaining(['broken', 'review']));
      // 扫目录，不叠内置团队——`workspace.teams.list()` 会把包自带的也掺进来。
      expect(namesOf(listed)).not.toContain('review-board');
      expect(namesOf(listed)).not.toContain('research-brief');
      const scoped = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'team.blackboard.read',
        params: { workspaceId: workspace.workspaceId, team: 'review', topic: 'scope' },
      });
      expect(entriesOf(scoped).map((item) => item.topic)).toEqual(['scope']);
      expect(topicsOf(scoped)).toEqual(['scope', 'risk']);
      const write = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'team.blackboard.write',
        params: { team: 'review', topic: 'x', content: 'nope' },
      });
      expect('error' in write).toBe(true);
    });
  });

  /**
   * **未读要送到界面那一侧去**（`topos-team-orchestration` D3）。
   *
   * 界面手里已经有全部记录（含 `seq`），缺的只有「团长读到哪儿」这一份游标。
   * 少了这一步，游标在运行时那边推得再准，屏幕上那一格仍然只能数累计写入数——
   * 也就是这一格从前那个只增不减的坏计数器。
   *
   * 判据落在**控制面回的那一帧**上，不落在游标模块自己身上：后者已经有自己的用例，
   * 而这里要证的恰恰是"那份成果被送上来了"。
   */
  it('blackboard.read 把团长的已读位置一并送上来', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeBoard(workspace, 'review', [
        { by: 'lead', topic: 'scope', content: '先读' },
        { by: 'lead', topic: 'risk', content: '后写' },
      ]);
      const read = async (): Promise<unknown> =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id: 9,
          method: 'team.blackboard.read',
          params: { workspaceId: workspace.workspaceId, team: 'review' },
        });

      // 一条都没读过：游标是空的，于是按同一套判据数出两条未读。
      const before = await read();
      expect(unreadOf(before)).toBe(2);

      const cursors = openBlackboardCursors({
        docs: workspace.process.docs,
        root: workspace.scope.paths.work,
        team: 'review',
      });
      const scope = entriesOf(before).find((one) => one.topic === 'scope');
      /*
       * 第三个参数是**这次是怎么读的**。这里模拟的是一次「只看 scope」的整读——
       * 按主题过滤不会漏掉那个主题上的任何一条，所以传 `{}`。带 `by` 或 `limit` 的
       * 窄读会被游标那一层拒掉（`coversUnread`），那是另一回事，用例在本包之外。
       */
      await cursors.advance(
        blackboardReaderOf({ team: 'review', role: 'leader' }),
        [{ topic: 'scope', seq: scope?.seq ?? 0 }],
        {},
      );

      expect(unreadOf(await read())).toBe(1);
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

function entriesOf(listed: unknown): { topic: string; seq: number }[] {
  return (
    (listed as { result?: { entries?: { topic: string; seq: number }[] } }).result?.entries ?? []
  );
}

/**
 * 界面那一侧会怎么数。**用的是运行时导出的那个纯函数**，不在这里另写一遍：
 * 另写一份的话，两边的判据可以各自漂移，而漂移的那天这条用例照样绿。
 */
function unreadOf(listed: unknown): number {
  const cursor = (listed as { result?: { cursor?: Record<string, number> } }).result?.cursor ?? {};
  return unreadCountOf(entriesOf(listed), cursor);
}

function topicsOf(listed: unknown): string[] {
  return (listed as { result?: { topics?: string[] } }).result?.topics ?? [];
}
