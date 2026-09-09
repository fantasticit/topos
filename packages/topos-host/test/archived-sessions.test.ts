/**
 * **归档标记要答得出「什么时候归的档」。**
 *
 * 标记从前写的是字面量 `'1'`——够回答"归没归档"，答不出归档页那一列时间。改成
 * 一份带时刻的记录之后，**旧值必须照旧算数**：盘上已经有的那些 `'1'` 是用户真的
 * 归过档的会话，读不动就等于把它们放回任务列表，而用户按下去正是要把它们拿走。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  archivedAtOf,
  archivedSessionKey,
  clearSessionArchived,
  isSessionArchived,
  markSessionArchived,
} from '@/archived-sessions.js';
import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openWorkspace() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-archived-mark-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  return { host, workspace: await host.workspaceOf('w1') };
}

describe('归档标记', () => {
  it('记下归档时刻，并且读得回来', async () => {
    const { host, workspace } = await openWorkspace();
    try {
      await markSessionArchived(workspace, 's1', 1_757_000_000_000);

      expect(await isSessionArchived(workspace, 's1')).toBe(true);
      expect(await archivedAtOf(workspace, 's1')).toBe(1_757_000_000_000);
    } finally {
      host.dispose();
    }
  });

  it('盘上的旧标记仍然算归档，只是答不出时刻', async () => {
    const { host, workspace } = await openWorkspace();
    try {
      await workspace.process.docs.write(archivedSessionKey(workspace, 's2'), '1');

      expect(await isSessionArchived(workspace, 's2')).toBe(true);
      expect(await archivedAtOf(workspace, 's2')).toBeUndefined();
    } finally {
      host.dispose();
    }
  });

  it('内容坏掉时按"归过档但答不出时刻"处理，不当成没归档', async () => {
    const { host, workspace } = await openWorkspace();
    try {
      await workspace.process.docs.write(archivedSessionKey(workspace, 's3'), '{ 半份 json');

      expect(await isSessionArchived(workspace, 's3')).toBe(true);
      expect(await archivedAtOf(workspace, 's3')).toBeUndefined();
    } finally {
      host.dispose();
    }
  });

  it('清掉标记之后不再算归档；清一个本来就没有的不报错', async () => {
    const { host, workspace } = await openWorkspace();
    try {
      await markSessionArchived(workspace, 's4');

      expect(await clearSessionArchived(workspace, 's4')).toBe(true);
      expect(await isSessionArchived(workspace, 's4')).toBe(false);
      expect(await clearSessionArchived(workspace, 's4')).toBe(false);
    } finally {
      host.dispose();
    }
  });
});
