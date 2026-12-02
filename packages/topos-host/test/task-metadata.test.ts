import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openSessionLog } from '@topos/core';
import { ToposHost } from '@/host.js';
import { renameTask, readTaskMetadata } from '@/task-metadata.js';
import { markSessionArchived } from '@/archived-sessions.js';
import { listArchivedTasks } from '@/archived-tasks.js';

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

it('标题独立保存，拒绝冲突且不改变用户消息', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-task-title-'));
  homes.push(home);
  const host = new ToposHost({ home, homedir: path.join(home, 'home') });
  try {
    await host.createWorkspace('one', '甲');
    await host.createSession('task', 'one');
    const workspace = await host.workspaceOf('one');
    const log = openSessionLog({ store: workspace.events, sessionId: 'task' });
    await log.append([{ type: 'user.message', text: '原始内容' }]);
    const before = await log.records();
    await renameTask(host, { workspaceId: 'one', sessionId: 'task' }, '修改名称', 0);
    expect(await readTaskMetadata(workspace, 'task')).toMatchObject({
      title: '修改名称',
      revision: 1,
    });
    expect(await log.records()).toEqual(before);
    await expect(
      renameTask(host, { workspaceId: 'one', sessionId: 'task' }, '冲突名称', 0),
    ).rejects.toMatchObject({ code: 'TITLE_CONFLICT' });
    await expect(
      renameTask(host, { workspaceId: 'missing', sessionId: 'task' }, '错误工作区', 0),
    ).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' });
    const concurrent = await Promise.allSettled([
      renameTask(host, { workspaceId: 'one', sessionId: 'task' }, '并发甲', 1),
      renameTask(host, { workspaceId: 'one', sessionId: 'task' }, '并发乙', 1),
    ]);
    expect(concurrent.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(await readTaskMetadata(workspace, 'task')).toMatchObject({ revision: 2 });
    await markSessionArchived(workspace, 'task');
    expect((await listArchivedTasks(host, 'one')).tasks[0]?.title).toBe(
      (await readTaskMetadata(workspace, 'task'))?.title,
    );
  } finally {
    await host.dispose();
  }
});
