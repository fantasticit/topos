/**
 * **归档标记就是任务列表的判据本身。**
 *
 * 这个文件从前叫「归档的退化路径」：那时 `archiveSession` 首选把会话目录整段删掉
 * （`events.drop`），标记只是存储给不出 `drop` 时的备胎，而两条路要给出同一个可见结果。
 *
 * `topos-archived-tasks` 那个 change 把方向反过来了——**归档只打标记，一个字节都不删**
 * （拿走字节的只剩归档页里的永久删除）。于是这里守的不再是备胎，而是主路径上唯一那条
 * 判据：**标记在，任务列表里就不许有它；标记不在，它就得照常列出来。**
 *
 * 与 `archived-tasks.test.ts` 的分工是两个面：那边验归档页读得出、恢复得了、删得掉，
 * 这边验**任务列表**这一侧认这份标记——同一份标记的两个消费者，各自会因为不同的改动而坏。
 * 这里仍然直接调 `markSessionArchived`（而不是 `archiveSession`），因为要验的是标记与
 * 列表的关系，不该把中断、释放锁那一串副作用一起拖进来。
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { isSessionArchived, markSessionArchived } from '@/archived-sessions.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-tomb-'));
  dirs.push(home);
  return new ToposHost({ home, homedir: home, env: {} });
}

/** 让盘上真有一份日志——没有日志的会话本来就不会被列表捞回来，那样测不到东西。 */
async function plant(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text: '发过一句' },
  ] as never);
}

describe('归档标记是任务列表的判据', () => {
  it('带标记的会话不进列表，哪怕它的日志还整整齐齐躺在盘上', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s1', 'w1');
      await plant(host, 's1');
      const workspace = await host.workspaceOf('w1');

      await markSessionArchived(workspace, 's1');
      // 从内存表里拿掉，逼 `listSessions` 走"从盘上捞回历史会话"那条路。
      host.dispose();
      const reopened = new ToposHost({ home: workspace.process.home, homedir: '', env: {} });
      try {
        const listed = await reopened.listSessions('w1');

        expect(listed.map((one) => one.sessionId)).not.toContain('s1');
        // 日志没被删——这条路留的是墓碑，不是删除。两者混同会让"归档"变成"销毁"。
        expect(await readdir(path.join(workspace.scope.paths.sessions, 's1'))).not.toEqual([]);
      } finally {
        reopened.dispose();
      }
    } finally {
      host.dispose();
    }
  });

  it('没打过标记的会话照旧列得出来——标记是判据本身，不是摆设', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w1', 'w1');
      host.selectWorkspace('w1');
      await host.createSession('s2', 'w1');
      await plant(host, 's2');
      const workspace = await host.workspaceOf('w1');

      expect(await isSessionArchived(workspace, 's2')).toBe(false);
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).toContain('s2');
    } finally {
      host.dispose();
    }
  });
});
